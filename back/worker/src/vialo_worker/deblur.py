"""Étape 2 : enlever le flou de mouvement, avant tout calcul 3D.

Quand le téléphone tourne, toutes ses images sont étalées de plusieurs pixels, même la plus nette.
Celles qui l'entourent dans la vidéo montrent la même chose, étalée autrement : elles servent à
retrouver l'image nette. Une image sans flou est gardée telle quelle.

La vitesse mesurée dans chaque image corrigée est gardée : l'étape des poses en a besoin.
"""

import json
import os
import shutil
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np
import torch

from .frames import MOTION_FILE
from .motion import MotionSettings, Photo, displacement, longest_exposure, seen_from, speed
from .readout import SPEED_FILE, still
from .restoration import Exposure, RestorationSettings, Stack, View, restore
from .video import read_frames, to_upright_rgb, write_jpeg

NAME = "deblur"
VERSION = 3
PREVIEW = "nettete.jpg"
AROUND = (-3, -2, -1, 1, 2, 3)  # images qui servent à mesurer la vitesse de celle du milieu


@dataclass(frozen=True)
class DeblurSettings:
    # Une image moins étalée que cela est gardée telle quelle, en pixels.
    min_blur_px: float = 1.5
    # Voisines de chaque côté, prises sur cette durée au plus, tant que la vue n'a pas glissé de
    # plus de cette part de son petit côté.
    neighbours: int = 4
    reach_s: float = 1.0
    reach_slide: float = 0.45
    min_neighbours: int = 4
    # Durée de pose supposée au départ, en part du temps entre deux images, puis mesurée.
    exposure_guess: float = 0.6
    motion: MotionSettings = field(default_factory=MotionSettings)
    restoration: RestorationSettings = field(default_factory=RestorationSettings)


def sharpen(
    video: Path, frames: Path, out: Path, settings: DeblurSettings, device: str = "cuda"
) -> dict:
    """Écrit les mêmes fichiers que l'étape des images, en plus net."""
    index = json.loads((frames / "frames.json").read_text(encoding="utf-8"))
    shutil.copytree(frames / "images", out / "images")
    motion = np.load(frames / MOTION_FILE)
    plan = _plan(index, motion["time_s"], motion["slide"], motion["sharpness"], settings)
    ranks = {item["number"]: rank for rank, item in enumerate(index)}
    size = index[0]["width"], index[0]["height"]
    # La pose dure au plus le temps d'une image.
    longest_s = float(np.median(np.diff(motion["time_s"])))
    exposure = Exposure(settings.exposure_guess * longest_s, longest_s, settings.restoration)

    speeds = still(len(index), size)
    corrected, exposures = [], []
    threads = cv2.getNumThreads()
    cv2.setNumThreads(1)  # chaque image a déjà son propre fil
    try:
        with ThreadPoolExecutor(os.cpu_count()) as pool, torch.inference_mode():
            for number, photos in _gather(video, plan, max(size), settings.motion):
                views = _views(number, plan[number], photos, longest_s, pool)
                if views:  # la vitesse est mesurée en demi-taille
                    cells = speeds.shape[2], speeds.shape[1]
                    speeds[ranks[number]] = 2 * cv2.resize(
                        views[0].velocity, cells, interpolation=cv2.INTER_AREA
                    )
                if len(views) <= settings.min_neighbours:
                    continue
                stack = Stack(views, settings.restoration, device)
                exposure.learn(stack)
                sharp = restore(stack)
                item = index[ranks[number]]
                write_jpeg(out / item["file"], (sharp * 255 + 0.5).astype(np.uint8))
                # Le flou aussi.
                item["blur_px"] = round(2 * float(stack.blur[0].norm(dim=-1).median()), 2)
                corrected.append(item)
                exposures.append(1000 * exposure.seconds)
                done = len(corrected)
                if done % 20 == 0:
                    print(f"virages : {done} images corrigées sur {len(plan)}", flush=True)
    finally:
        cv2.setNumThreads(threads)

    (out / "frames.json").write_text(json.dumps(index, indent=2), encoding="utf-8")
    np.savez_compressed(out / SPEED_FILE, speed=speeds)
    metrics = {"frames_deblurred": len(corrected), "frames_kept_as_is": len(index) - len(corrected)}
    if corrected:
        _preview(frames, out, corrected)
        metrics["median_blur_px"] = round(float(np.median([i["blur_px"] for i in corrected])), 2)
        metrics["largest_blur_px"] = max(item["blur_px"] for item in corrected)
        metrics["exposure_ms"] = round(float(np.median(exposures)), 1)
    return metrics


def _plan(
    index: list[dict],
    times: np.ndarray,
    slides: np.ndarray,
    sharpness: np.ndarray,
    settings: DeblurSettings,
) -> dict[int, list[int]]:
    """Images à corriger, et voisines qui les aideront, par rang dans la vidéo."""
    path, count = np.cumsum(slides), len(times)
    # Glissement par seconde autour de chaque image : il annonce le flou le plus long possible.
    before, after = (np.arange(count) - 2).clip(0), (np.arange(count) + 2).clip(max=count - 1)
    pace = (path[after] - path[before]) / np.maximum(times[after] - times[before], 1e-6)
    longest_s = np.median(np.diff(times))
    # La vitesse d'une voisine se mesure au moins avec celle d'avant et celle d'après.
    others = np.arange(1, count - 1)
    plan = {}
    for item in index:
        number, short = item["number"], min(item["width"], item["height"])
        blur = pace[number] * short * settings.exposure_guess * longest_s
        if blur < settings.min_blur_px:
            continue
        close = np.abs(times[others] - times[number]) <= settings.reach_s
        close &= np.abs(path[others] - path[number]) <= settings.reach_slide
        near = []
        for side in (others < number, others > number):
            # À chaque distance, la plus nette : elle a gardé des détails que l'image a perdus. La
            # moins rapide n'est souvent pas la moins étalée, car l'objectif du téléphone compense.
            for part in np.array_split(others[close & side], settings.neighbours):
                if len(part):
                    near.append(int(part[sharpness[part].argmax()]))
        plan[number] = near
    return plan


def _gather(
    video: Path, plan: dict[int, list[int]], long_side: int, settings: MotionSettings
) -> Iterator[tuple[int, dict[int, Photo]]]:
    """Lit la vidéo une fois, et rend chaque image à corriger dès que ses voisines sont lues."""
    needed = {
        number: {n + side for n in (number, *near) for side in (0, *AROUND)}
        for number, near in plan.items()
    }
    useful = set().union(*needed.values())
    waiting = sorted(plan)
    photos: dict[int, Photo] = {}

    def ready(last: float) -> Iterator[tuple[int, dict[int, Photo]]]:
        while waiting and max(needed[waiting[0]]) <= last:
            yield waiting.pop(0), photos
            oldest = min((min(needed[number]) for number in waiting), default=np.inf)
            for number in [number for number in photos if number < oldest]:
                del photos[number]

    for number, (time_s, frame) in enumerate(read_frames(video)):
        if not waiting:
            return
        if number in useful:
            photos[number] = Photo(time_s, to_upright_rgb(frame, long_side), settings)
        yield from ready(number)
    yield from ready(np.inf)  # la vidéo s'arrête avant les dernières voisines


def _views(
    target: int,
    near: list[int],
    photos: dict[int, Photo],
    longest_s: float,
    pool: ThreadPoolExecutor,
) -> list[View]:
    """L'image à corriger, puis ses voisines superposées. Vide si la vidéo s'arrête là."""
    usable = [n for n in (target, *near) if {n - 1, n, n + 1} <= photos.keys()]
    if target not in usable:
        return []

    def measure(number: int) -> None:
        photo = photos[number]
        if photo.velocity is None:
            # Au bord de la vidéo, il en manque : on en garde autant de chaque côté.
            sides = [s for s in AROUND if {number - s, number + s} <= photos.keys()]
            photo.velocity = speed(photo, [photos[number + side] for side in sides])
            photo.longest_s = longest_exposure(photo, longest_s)
        _ = photo.details  # calculés ici, une seule fois, puis gardés

    list(pool.map(measure, usable))
    here = photos[target]
    moves = pool.map(lambda number: displacement(here, photos[number]), usable[1:])
    views = [View(here, np.zeros_like(here.velocity), here.velocity)]
    for number, move in zip(usable[1:], moves, strict=True):
        if move is not None:
            views.append(View(photos[number], move, seen_from(move, photos[number].velocity)))
    return views


def _preview(before: Path, after: Path, corrected: list[dict], size: int = 480) -> None:
    """À gauche l'image filmée, à droite la même corrigée, à trois moments de la vidéo."""
    size = min(size, corrected[0]["width"], corrected[0]["height"])
    rows = []
    for part in np.array_split(np.array(corrected, dtype=object), 3):
        if not len(part):
            continue
        worst = max(part, key=lambda item: item["blur_px"])
        pair = [
            cv2.imdecode(np.fromfile(folder / worst["file"], np.uint8), cv2.IMREAD_COLOR)
            for folder in (before, after)
        ]
        # Le carré qui montre le plus de détails.
        detail = np.abs(cv2.Laplacian(cv2.cvtColor(pair[1], cv2.COLOR_BGR2GRAY), cv2.CV_32F))
        total = cv2.integral(detail)
        inside = total[size:, size:] - total[:-size, size:] - total[size:, :-size]
        inside += total[:-size, :-size]
        y, x = np.unravel_index(inside.argmax(), inside.shape)
        rows.append(np.hstack([image[y : y + size, x : x + size] for image in pair]))
    (after / PREVIEW).write_bytes(cv2.imencode(".jpg", np.vstack(rows))[1].tobytes())
