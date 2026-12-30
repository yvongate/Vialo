"""Étape 1 : garder l'image la plus nette de chaque intervalle de temps, et plus dans les virages."""

import json
from dataclasses import dataclass
from pathlib import Path

import av
import numpy as np

from .contracts import Rejected
from .video import (
    is_hdr,
    read_frames,
    sharpness,
    slide,
    thumbnail,
    to_upright_rgb,
    write_jpeg,
)

NAME = "frames"
VERSION = 4
MOTION_FILE = "motion.npz"  # glissement de la vue et netteté de toutes les images de la vidéo


@dataclass(frozen=True)
class FrameSettings:
    frames_per_second: float = 4.0
    long_side: int = 1600
    max_duration_s: float = 60.0
    min_frames: int = 20
    # Une image nettement plus floue que ses voisines est retirée. À calibrer sur de vraies vidéos.
    min_relative_sharpness: float = 0.25
    # Une image est gardée chaque fois que la vue a glissé de cette part de son petit côté :
    # environ 4 degrés. Plus la personne tourne vite, plus on garde d'images par seconde.
    max_slide: float = 0.1
    min_extra_sharpness: float = 0.5


@dataclass(frozen=True)
class _Candidate:
    number: int  # rang dans la vidéo
    time_s: float
    frame: av.VideoFrame
    sharpness: float
    slide: float  # glissement de la vue depuis l'image précédente, en part du petit côté


def _keep_mask(scores: list[float], minimum: float, radius: int = 4) -> list[bool]:
    """Compare chaque image à la médiane locale : un mur lisse n'est pas un flou."""
    return [
        score >= minimum * float(np.median(scores[max(0, i - radius) : i + radius + 1]))
        for i, score in enumerate(scores)
    ]


def _choose(
    window: list[_Candidate], settings: FrameSettings
) -> tuple[list[tuple[_Candidate, bool]], float]:
    """La plus nette de l'intervalle, et d'autres si la vue glisse trop.

    Rend les images choisies (image, en plus ?) et le glissement, en part du petit côté.
    """
    slid = np.cumsum([0.0, *(candidate.slide for candidate in window[1:])])
    parts = min(len(window), max(1, int(np.ceil(slid[-1] / settings.max_slide))))
    best = max(range(len(window)), key=lambda i: window[i].sharpness)
    if parts == 1:
        return [(window[best], False)], slid[-1]
    # Des parts de glissement égales, et la plus nette de chacune. L'objectif d'un téléphone bouge
    # pour compenser les mouvements : à vitesse égale, une image est deux fois moins étalée qu'une
    # autre prise deux centièmes de seconde plus tôt.
    part = np.minimum((slid / slid[-1] * parts).astype(int), parts - 1)
    chosen = [best]
    for number in set(range(parts)) - {part[best]}:
        inside = np.flatnonzero(part == number).tolist()
        sharpest = max(inside, key=lambda i: window[i].sharpness, default=best)
        minimum = settings.min_extra_sharpness * window[best].sharpness
        if sharpest != best and window[sharpest].sharpness >= minimum:
            chosen.append(sharpest)
    return [(window[i], i != best) for i in sorted(chosen)], slid[-1]


def extract(video: Path, out: Path, settings: FrameSettings) -> dict:
    images = out / "images"
    images.mkdir()
    chosen: list[dict] = []
    window: list[_Candidate] = []  # intervalle en cours
    turning: set[int] = set()  # intervalles où la vue glisse vite
    current = 0
    times: list[float] = []  # de toutes les images de la vidéo
    slides: list[float] = []
    sharpnesses: list[float] = []
    before = None
    hdr = False

    def close_window() -> None:
        choices, slid = _choose(window, settings)
        if slid > settings.max_slide:
            turning.add(current)
        for candidate, extra in choices:
            rgb = to_upright_rgb(candidate.frame, settings.long_side)
            name = f"images/{len(chosen):05d}.jpg"
            write_jpeg(out / name, rgb)
            chosen.append(
                {
                    "file": name,
                    "number": candidate.number,
                    "time_s": round(candidate.time_s, 4),
                    "sharpness": round(candidate.sharpness, 2),
                    "slide_per_s": round(slid * settings.frames_per_second, 3),
                    "width": rgb.shape[1],
                    "height": rgb.shape[0],
                    "extra": extra,
                }
            )
        window.clear()

    for time_s, frame in read_frames(video):
        # Petite tolérance : un téléphone arrêté à 60 s enregistre quelques images de plus.
        if time_s > settings.max_duration_s + 0.5:
            raise Rejected(
                "video_too_long", f"La vidéo dépasse {settings.max_duration_s:g} secondes."
            )
        hdr = hdr or is_hdr(frame)
        small = thumbnail(frame, 160)
        times.append(time_s)
        slides.append(0.0 if before is None else slide(before, small))
        sharpnesses.append(sharpness(frame))
        before = small
        interval = int(time_s * settings.frames_per_second)
        if window and interval != current:
            close_window()
        current = interval
        window.append(_Candidate(len(times) - 1, time_s, frame, sharpnesses[-1], slides[-1]))
    if window:
        close_window()

    # Une image en plus suit le sort de celle de son intervalle. Dans un virage, on garde tout :
    # le flou vient du mouvement et se corrige, alors qu'un trou coupe la scène en deux.
    main = [f for f in chosen if not f["extra"]]
    mask = _keep_mask([f["sharpness"] for f in main], settings.min_relative_sharpness)
    blurry = {
        int(f["time_s"] * settings.frames_per_second)
        for f, keep in zip(main, mask, strict=True)
        if not keep
    } - turning
    kept = []
    for f in chosen:
        if int(f["time_s"] * settings.frames_per_second) in blurry:
            (out / f["file"]).unlink()
        else:
            kept.append(f)
    usable = len(main) - len(blurry)
    if usable < settings.min_frames:
        raise Rejected(
            "not_enough_frames",
            f"Seulement {usable} images utilisables, il en faut {settings.min_frames}. "
            "Filmez plus longtemps et plus lentement.",
        )
    if len({(f["width"], f["height"]) for f in kept}) > 1:
        raise Rejected("size_changed", "La taille de l'image change pendant la vidéo.")

    (out / "frames.json").write_text(json.dumps(kept, indent=2), encoding="utf-8")
    np.savez(out / MOTION_FILE, time_s=times, slide=slides, sharpness=sharpnesses)
    return {
        "duration_s": round(times[-1], 3),
        "frames_decoded": len(times),
        "frames_kept": len(kept),
        "frames_added_in_turns": len(kept) - usable,
        "frames_too_blurry": len(main) - usable,
        "median_sharpness": round(float(np.median([f["sharpness"] for f in kept])), 2),
        "hdr": hdr,
        "width": kept[0]["width"],
        "height": kept[0]["height"],
    }
