"""Petits fichiers d'essai fabriqués par les tests (aussi utilisés par ceux du lanceur)."""

import json
import struct
from pathlib import Path

from PIL import Image


def box(kind: bytes, *parts: bytes) -> bytes:
    body = b"".join(parts)
    return struct.pack(">I4s", 8 + len(body), kind) + body


def full_box(kind: bytes, *parts: bytes, version: int = 0, flags: int = 0) -> bytes:
    return box(kind, bytes([version]) + flags.to_bytes(3, "big"), *parts)


def _u32(*values: int) -> bytes:
    return struct.pack(f">{len(values)}I", *values)


def movie_box(
    seconds: float,
    handler: bytes = b"vide",
    scale: int = 1000,
    version: int = 0,
    images: int = 300,
    extends: bytes = b"",
) -> bytes:
    """L'index d'une vidéo d'une piste : `moov`."""
    duration = round(seconds * scale)
    if version == 1:
        header = struct.pack(">QQIQ", 0, 0, scale, duration)
        track = struct.pack(">QQI", 0, 0, 1)
    else:
        header = _u32(0, 0, scale, duration)
        track = _u32(0, 0, 1)
    table = box(b"stbl", full_box(b"stsz", _u32(100, images)))
    media = box(
        b"mdia",
        full_box(b"mdhd", header, version=version),
        full_box(b"hdlr", _u32(0), handler, bytes(13)),
        box(b"minf", table),
    )
    trak = box(b"trak", full_box(b"tkhd", track, bytes(60), version=version), media)
    return box(b"moov", trak, extends)


def brand_box(brand: bytes = b"isom") -> bytes:
    return box(b"ftyp", brand, _u32(512), b"isomiso2mp41")


def mp4(seconds: float = 46.0, brand: bytes = b"isom", **movie) -> bytes:
    return brand_box(brand) + box(b"mdat", bytes(2000)) + movie_box(seconds, **movie)


def fragmented_mp4(seconds: float, per_sample: bool = True) -> bytes:
    """MP4 en fragments : l'index de départ n'annonce aucune durée."""
    scale, images_per_fragment = 1000, 100
    fragments, step = 10, round(seconds * scale / 1000)
    trex = full_box(b"trex", _u32(1, 1, step, 0, 0))
    data = brand_box() + movie_box(0, images=0, extends=box(b"mvex", trex))
    for n in range(fragments):
        if per_sample:  # une durée par image
            run = full_box(
                b"trun",
                _u32(images_per_fragment, 0, *[step] * images_per_fragment),
                flags=0x101,
            )
        else:  # la durée par défaut de la piste
            run = full_box(b"trun", _u32(images_per_fragment), flags=0)
        traf = box(
            b"traf",
            full_box(b"tfhd", _u32(1), flags=0x020000),
            full_box(b"tfdt", _u32(n * images_per_fragment * step)),
            run,
        )
        data += box(b"moof", traf) + box(b"mdat", bytes(100))
    return data


def write_video(path: Path, seconds: float = 46.0, **options) -> Path:
    path.write_bytes(mp4(seconds, **options))
    return path


def write_preview_image(path: Path, width: int = 120, height: int = 80) -> None:
    """Trois vues de même largeur : rouge (filmée), verte (rendu), bleue (de côté)."""
    image = Image.new("RGB", (width * 3, height))
    for n, color in enumerate([(220, 20, 20), (20, 220, 20), (20, 20, 220)]):
        image.paste(color, (n * width, 0, (n + 1) * width, height))
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, "JPEG", quality=95)


def write_scene(folder: Path, capture_id: str, previews: bool = True) -> Path:
    """Ce que le worker laisse dans `output/` après une reconstruction réussie."""
    folder.mkdir(parents=True, exist_ok=True)
    pose = {"time_s": 0, "position": [0, 1.5, 0], "quaternion_xyzw": [0, 0, 0, 1]}
    manifest = {
        "schema_version": 1,
        "capture_id": capture_id,
        "scene_file": "scene.spz",
        "path": [pose, pose | {"time_s": 1, "position": [0, 1.5, -1]}],
        "horizontal_fov_deg": 40,
        "vertical_fov_deg": 65,
        "scale_source": "estimated",
        "location": None,
        "anonymized": False,
    }
    (folder / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    (folder / "scene.spz").write_bytes(b"gaussiennes" * 100)
    if previews:
        write_preview_image(folder / "previews" / "00004.jpg")
    return folder


def write_report(folder: Path, capture_id: str | None, status: str = "succeeded", **fields) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    report = {
        "schema_version": 1,
        "capture_id": capture_id,
        "status": status,
        "code": None,
        "message": None,
        "finished_at": "2026-12-30T12:00:00Z",
        "stages": [],
    } | fields
    (folder / "report.json").write_text(json.dumps(report), encoding="utf-8")
