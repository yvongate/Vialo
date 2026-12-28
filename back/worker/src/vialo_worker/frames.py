"""Étape 1 : garder l'image la plus nette de chaque intervalle de temps."""

import json
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from .contracts import Rejected
from .video import is_hdr, read_frames, sharpness, to_upright_rgb

NAME = "frames"
VERSION = 1


@dataclass(frozen=True)
class FrameSettings:
    frames_per_second: float = 4.0
    long_side: int = 1600
    max_duration_s: float = 60.0
    min_frames: int = 20
    # Une image nettement plus floue que ses voisines est retirée. À calibrer sur de vraies vidéos.
    min_relative_sharpness: float = 0.25


def _keep_mask(scores: list[float], minimum: float, radius: int = 4) -> list[bool]:
    """Compare chaque image à la médiane locale : un mur lisse n'est pas un flou."""
    return [
        score >= minimum * float(np.median(scores[max(0, i - radius) : i + radius + 1]))
        for i, score in enumerate(scores)
    ]


def extract(video: Path, out: Path, settings: FrameSettings) -> dict:
    images = out / "images"
    images.mkdir()
    chosen: list[dict] = []
    best = None
    window = 0
    decoded = 0
    duration = 0.0
    hdr = False

    def save(candidate) -> None:
        time_s, score, frame = candidate
        rgb = to_upright_rgb(frame, settings.long_side)
        name = f"{len(chosen):05d}.jpg"
        # 4:4:4 : ne pas dégrader une seconde fois les couleurs avant l'entraînement.
        quality = [cv2.IMWRITE_JPEG_QUALITY, 95]
        quality += [cv2.IMWRITE_JPEG_SAMPLING_FACTOR, cv2.IMWRITE_JPEG_SAMPLING_FACTOR_444]
        ok, data = cv2.imencode(".jpg", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR), quality)
        if not ok:
            raise RuntimeError(f"Écriture impossible : {name}")
        (images / name).write_bytes(data.tobytes())
        height, width = rgb.shape[:2]
        chosen.append(
            {
                "file": f"images/{name}",
                "time_s": round(time_s, 4),
                "sharpness": round(score, 2),
                "width": width,
                "height": height,
            }
        )

    for time_s, frame in read_frames(video):
        # Petite tolérance : un téléphone arrêté à 60 s enregistre quelques images de plus.
        if time_s > settings.max_duration_s + 0.5:
            raise Rejected(
                "video_too_long", f"La vidéo dépasse {settings.max_duration_s:g} secondes."
            )
        decoded += 1
        duration = time_s
        hdr = hdr or is_hdr(frame)
        current = int(time_s * settings.frames_per_second)
        if best and current != window:
            save(best)
            best = None
        window = current
        score = sharpness(frame)
        if best is None or score > best[1]:
            best = (time_s, score, frame)
    if best:
        save(best)

    mask = _keep_mask([f["sharpness"] for f in chosen], settings.min_relative_sharpness)
    kept = [f for f, keep in zip(chosen, mask, strict=True) if keep]
    for f, keep in zip(chosen, mask, strict=True):
        if not keep:
            (out / f["file"]).unlink()
    if len(kept) < settings.min_frames:
        raise Rejected(
            "not_enough_frames",
            f"Seulement {len(kept)} images utilisables, il en faut {settings.min_frames}. "
            "Filmez plus longtemps et plus lentement.",
        )
    if len({(f["width"], f["height"]) for f in kept}) > 1:
        raise Rejected("size_changed", "La taille de l'image change pendant la vidéo.")

    (out / "frames.json").write_text(json.dumps(kept, indent=2), encoding="utf-8")
    return {
        "duration_s": round(duration, 3),
        "frames_decoded": decoded,
        "frames_kept": len(kept),
        "frames_too_blurry": len(chosen) - len(kept),
        "median_sharpness": round(float(np.median([f["sharpness"] for f in kept])), 2),
        "hdr": hdr,
        "width": kept[0]["width"],
        "height": kept[0]["height"],
    }
