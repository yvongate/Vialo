"""Étape 3 : position de chaque caméra, échelle en mètres et nuage de points de départ.

Si le capteur a lu les images ligne par ligne pendant que la vue glissait, elles sont aussi redressées
ici : il faut connaître les positions pour savoir de combien.
"""

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np

from . import depth as depth_guide
from .alignment import AlignmentSettings, refine
from .contracts import Rejected
from .geometry import (
    consistent_mask,
    cropped_rows,
    floor_distance,
    grid_to_image_intrinsics,
    level_rotation,
    surface_normals,
    transform,
    unproject,
)
from .readout import SPEED_FILE, straighten_images, straighten_maps

NAME = "poses"
VERSION = 5
Predictor = Callable[[list[Path]], dict[str, np.ndarray]]


@dataclass(frozen=True)
class PoseSettings:
    points: int = 300_000
    min_confidence_percentile: float = 20
    # Déplacement minimal, en part de la profondeur médiane. En dessous, pas de relief possible.
    min_travel_ratio: float = 0.1
    alignment: AlignmentSettings = field(default_factory=AlignmentSettings)


def estimate(
    frames: Path, out: Path, settings: PoseSettings, camera_height_m: float, predict: Predictor
) -> dict:
    """Écrit scene.npz : repère OpenCV d'aplomb, en mètres, sol à Y = 0.

    Écrit aussi les images et frames.json, comme l'étape précédente, s'il a fallu les redresser.
    """
    index = json.loads((frames / "frames.json").read_text(encoding="utf-8"))
    images = [frames / f["file"] for f in index]
    raw = predict(images)
    count = len(images)
    c2w = np.tile(np.eye(4), (count, 1, 1))
    c2w[:, :3, :4] = raw["c2w"]
    depth, confidence = raw["depth"].astype(np.float32), raw["confidence"]
    if len(raw["c2w"]) != count or len(depth) != count:
        raise RuntimeError("Le modèle n'a pas rendu une pose par image.")
    if not (np.isfinite(c2w).all() and np.isfinite(depth).all()):
        raise RuntimeError("Le modèle a rendu des valeurs non finies.")

    # Un téléphone garde la même focale : la médiane est plus stable que l'image par image.
    k_grid = np.median(raw["k"], axis=0)
    grid_h, grid_w = depth.shape[1:]
    size = (index[0]["width"], index[0]["height"])
    k_image = grid_to_image_intrinsics(k_grid, size, (grid_w, grid_h))

    # Déplacement d'un bout à l'autre du trajet : insensible au tremblement de la main.
    centers = c2w[:, :3, 3]
    typical_depth = float(np.median(depth[depth > 0]))
    travel = float(np.linalg.norm(centers - centers[0], axis=1).max())
    if travel < settings.min_travel_ratio * typical_depth:
        raise Rejected(
            "no_motion", "La caméra ne se déplace presque pas. Marchez au lieu de pivoter."
        )

    speed = np.load(frames / SPEED_FILE)["speed"] if (frames / SPEED_FILE).exists() else None
    c2w, k_image, depth, k_grid, readout, fixes = refine(
        images, c2w, k_image, depth, k_grid, settings.alignment, speed
    )
    if readout:
        fixes["images_straightened"] = straighten_images(frames, out, index, speed, readout)
        images = [out / f["file"] for f in index]
        depth, confidence = (
            straighten_maps(maps, k_grid, k_image, size, speed, readout)
            for maps in (depth, confidence)
        )

    world = np.eye(4)
    world[:3, :3] = level_rotation(c2w)
    c2w = world @ c2w

    rng = np.random.default_rng(0)
    per_frame = settings.points // count + 1
    minimum = np.percentile(confidence[:, ::4, ::4], settings.min_confidence_percentile)
    points, colors, below, flat, kept = [], [], [], [], []
    trusted = np.zeros_like(depth)
    for i, path in enumerate(images):
        mask = consistent_mask(i, depth, c2w, k_grid) & (confidence[i] >= minimum)
        kept.append(float(mask.mean()))
        trusted[i] = np.where(mask, depth[i], 0)
        grid_points = transform(c2w[i], unproject(depth[i], k_grid))
        normals = surface_normals(grid_points)
        choice = np.flatnonzero(mask)
        if len(choice) == 0:
            continue
        choice = rng.choice(choice, min(per_frame, len(choice)), replace=False)
        selected = grid_points.reshape(-1, 3)[choice]
        points.append(selected)
        below.append(selected[:, 1] - c2w[i, 1, 3])
        flat.append(np.abs(normals.reshape(-1, 3)[choice, 1]) > 0.95)
        colors.append(_grid_colors(path, (grid_w, grid_h)).reshape(-1, 3)[choice])
    if sum(map(len, points)) < 1000:
        raise Rejected(
            "inconsistent_geometry", "Les images ne se recoupent pas assez pour créer du relief."
        )

    points_all, below_all = np.concatenate(points), np.concatenate(below)
    distance, floor_found = floor_distance(below_all, np.concatenate(flat))
    if distance <= 0:
        distance = typical_depth / 2  # rien sous la caméra : échelle de repli
    scale = camera_height_m / distance
    origin = np.array([c2w[0, 0, 3], np.median(c2w[:, 1, 3]) + distance, c2w[0, 2, 3]])
    c2w[:, :3, 3] = (c2w[:, :3, 3] - origin) * scale
    np.savez(
        out / "scene.npz",
        c2w=c2w,
        k=k_image,
        points=((points_all - origin) * scale).astype(np.float32),
        colors=np.concatenate(colors),
    )
    depth_guide.save(out / depth_guide.FILE, trusted * scale, k_grid)
    # Une image en hauteur est coupée par le modèle : ses bords n'ont pas de distance.
    seen_height = grid_h / k_grid[1, 1] * k_image[1, 1] / size[1]
    path_m = float(np.linalg.norm(np.diff(c2w[:, :3, 3], axis=0), axis=1).sum())
    return {
        "points": len(points_all),
        **fixes,
        "consistent_share": round(float(np.mean(kept)), 3),
        "guided_image_share": round(float(np.mean(kept) * seen_height), 3),
        "path_length_m": round(path_m, 2),
        "floor_found": floor_found,
        "vertical_fov_deg": round(float(np.degrees(2 * np.arctan(size[1] / 2 / k_image[1, 1]))), 1),
        "precision": str(raw.get("precision", "unknown")),
        "window": int(raw.get("window", 0)),
    }


def _grid_colors(path: Path, grid: tuple[int, int]) -> np.ndarray:
    """Couleurs de l'image vues par le modèle : même réduction et même coupe."""
    image = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
    image = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
    resized_h, top = cropped_rows((image.shape[1], image.shape[0]), grid)
    resized = cv2.resize(image, (grid[0], resized_h), interpolation=cv2.INTER_AREA)
    return resized[top : top + grid[1]]
