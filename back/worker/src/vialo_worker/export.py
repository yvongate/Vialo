"""Étape 4 : passage au repère publié, scene.spz, trajet et vidéo de contrôle."""

import gzip
import itertools
import json
import struct
from fractions import Fraction
from pathlib import Path

import av
import numpy as np
import torch

from .contracts import PathPoint
from .coords import camera_to_published, points_to_published
from .splats import Rasterizer, gpu_rasterizer

NAME = "export"
VERSION = 3
SCENE_FILE = "scene.spz"


def published_splats(params: dict[str, torch.Tensor], min_opacity: float = 0.005) -> np.ndarray:
    """Tableau N x 23 (degré 1), colonnes : position, couleur, harmoniques, opacité, taille, rotation."""
    p = {key: value.float().numpy() for key, value in params.items()}
    if p["shN"].shape[1] != 3:
        raise ValueError("L'export gère les harmoniques de degré 1 seulement.")
    visible = 1 / (1 + np.exp(-p["opacities"])) > min_opacity
    finite = np.all([np.isfinite(v).reshape(len(v), -1).all(1) for v in p.values()], axis=0)
    p = {key: value[visible & finite] for key, value in p.items()}

    means = points_to_published(p["means"])
    # Demi-tour autour de X, soit le quaternion (0, 1, 0, 0) multiplié à gauche.
    w, x, y, z = p["quats"].T
    quats = np.stack([-x, w, -z, y], axis=1)
    quats /= np.linalg.norm(quats, axis=1, keepdims=True)
    # Harmoniques de degré 1 dans l'ordre (y, z, x) : y et z changent de signe.
    rest = p["shN"] * np.array([-1, -1, 1], dtype=np.float32)[None, :, None]
    rest = rest.transpose(0, 2, 1).reshape(len(means), 9)
    columns = [means, p["sh0"][:, 0], rest, p["opacities"][:, None], p["scales"], quats]
    return np.concatenate(columns, axis=1).astype("<f4")


def write_spz(path: Path, table: np.ndarray) -> None:
    """Format SPZ version 3 : environ cinq fois plus léger qu'un PLY, lu par la visionneuse."""
    n = len(table)
    xyz, colour, rest = table[:, :3], table[:, 3:6], table[:, 6:15].reshape(n, 3, 3)
    opacity, scales, wxyz = table[:, 15], table[:, 16:19], table[:, 19:23]

    def byte(values: np.ndarray) -> bytes:
        return np.clip(np.round(values), 0, 255).astype(np.uint8).tobytes()

    # Positions : entiers de 24 bits, au 1/4096 de mètre.
    fixed = np.round(np.clip(xyz, -2047, 2047) * 4096).astype("<i4")
    positions = fixed.view(np.uint8).reshape(n, 3, 4)[:, :, :3].tobytes()

    # Rotations : rang de la plus grande composante sur 2 bits, puis les trois autres sur 10.
    quats = wxyz[:, [1, 2, 3, 0]]
    largest = np.abs(quats).argmax(1)
    quats = quats * np.where(quats[np.arange(n), largest] < 0, -1, 1)[:, None]
    packed = largest.astype(np.uint32)
    for i in range(4):
        size = np.round(np.abs(quats[:, i]) * np.sqrt(2) * 511).clip(0, 511).astype(np.uint32)
        value = (quats[:, i] < 0).astype(np.uint32) << 9 | size
        packed = np.where(largest == i, packed, packed << 10 | value)

    # Harmoniques : 5 bits utiles, rangées par coefficient puis par couleur.
    waves = np.round(rest.transpose(0, 2, 1).reshape(n, 9) * 128) + 128
    header = struct.pack("<IIIBBBB", 0x5053474E, 3, n, 1, 12, 0, 0)
    body = [
        positions,
        byte(255 / (1 + np.exp(-opacity))),
        byte((colour * 0.15 + 0.5) * 255),
        byte((scales + 10) * 16),
        packed.astype("<u4").tobytes(),
        byte((waves + 4) // 8 * 8),
    ]
    path.write_bytes(gzip.compress(header + b"".join(body), 6))


def smooth_views(w2c: torch.Tensor, steps: int = 6) -> list[torch.Tensor]:
    """Vues intermédiaires entre caméras successives, pour une vidéo fluide."""
    c2w = torch.linalg.inv(w2c)
    views = []
    for a, b in itertools.pairwise(c2w):
        for t in torch.arange(steps) / steps:
            pose = torch.lerp(a, b, float(t))
            u, _, v = torch.linalg.svd(pose[:3, :3])
            pose[:3, :3] = u @ v
            views.append(torch.linalg.inv(pose))
    return views


def write_flythrough(path: Path, data: dict, rasterize: Rasterizer, device: str) -> None:
    width, height = (value // 2 * 2 for value in data["size"])
    params = {key: value.to(device) for key, value in data["params"].items()}
    k = data["k"].to(device)
    views = smooth_views(data["w2c"][data["training"]].to(device))
    with av.open(str(path), "w") as out:
        stream = out.add_stream("libx264", rate=24)
        codec = stream.codec_context
        codec.width, codec.height, codec.pix_fmt = width, height, "yuv420p"
        codec.time_base = Fraction(1, 24)
        for n, view in enumerate(views):
            with torch.no_grad():
                image = rasterize(params, view, k, width, height, data["sh_degree"])[0]
            pixels = (image.clamp(0, 1) * 255).byte().cpu().numpy()
            frame = av.VideoFrame.from_ndarray(pixels, format="rgb24")
            frame.pts, frame.time_base = n, Fraction(1, 24)
            out.mux(stream.encode(frame))
        out.mux(stream.encode())


def export(
    frames: Path,
    splats: Path,
    out: Path,
    rasterize: Rasterizer = gpu_rasterizer,
    device: str = "cuda",
) -> dict:
    data = torch.load(splats / "splats.pt", weights_only=True)
    index = json.loads((frames / "frames.json").read_text(encoding="utf-8"))
    table = published_splats(data["params"])
    if len(table) == 0:
        raise RuntimeError("La scène ne contient aucun splat visible.")
    write_spz(out / SCENE_FILE, table)

    c2w = np.linalg.inv(data["w2c"].double().numpy())
    path = []
    # Seules les images d'entraînement ont une pose affinée.
    for i in data["training"]:
        position, quaternion = camera_to_published(c2w[i])
        path.append(
            PathPoint(
                time_s=index[i]["time_s"],
                position=tuple(position.tolist()),
                quaternion_xyzw=tuple(quaternion.tolist()),
            ).model_dump()
        )
    half = np.array(data["size"]) / 2 / data["k"].diagonal()[:2].double().cpu().numpy()
    horizontal, vertical = np.degrees(2 * np.arctan(half)).round(3).tolist()
    view = {"path": path, "horizontal_fov_deg": horizontal, "vertical_fov_deg": vertical}
    (out / "path.json").write_text(json.dumps(view), encoding="utf-8")
    write_flythrough(out / "flythrough.mp4", data, rasterize, device)
    return {
        "splats": len(table),
        "scene_mb": round((out / SCENE_FILE).stat().st_size / 1e6, 1),
        "path_points": len(path),
    }
