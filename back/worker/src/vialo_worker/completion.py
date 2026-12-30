"""Étape facultative : des distances dans presque toute l'image, pour mieux guider l'entraînement.

Le modèle de position donne des distances justes, mais seulement là où plusieurs images se recoupent,
et jamais tout en haut ni tout en bas d'une image en hauteur. Le modèle de distances voit toute
l'image, mais seulement quelques images à la fois : son échelle et ses pentes dérivent. On recale donc
le second sur le premier, puis on ne garde que ce que les images voisines confirment.

Les zones ajoutées reçoivent aussi des points de départ. Sans eux, l'entraînement y laisse quelques
splats géants, à la bonne distance mais flous : il multiplie surtout ceux qui existent déjà.
"""

import json
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from . import depth as depth_guide
from .geometry import consistent_mask, cropped_rows, transform, unproject

NAME = "depth"
VERSION = 3
PREVIEW = "distances.jpg"
# Images -> distance de chaque pixel (images x H x W), à une échelle près. 0 : pas de distance.
Predictor = Callable[[list[Path]], np.ndarray]


@dataclass(frozen=True)
class CompletionSettings:
    # Part de l'image connue des deux modèles. En dessous, le recalage serait du hasard.
    min_overlap: float = 0.02
    # Portée du recalage local, en part de la largeur de l'image.
    reach: float = 0.2
    # Écart relatif au-delà duquel les deux modèles se contredisent.
    max_gap: float = 0.15
    # Saut relatif entre cases voisines : bord d'un objet, où la distance estimée est floue.
    max_step: float = 0.04


def complete(
    frames: Path, poses: Path, out: Path, settings: CompletionSettings, predict: Predictor
) -> dict:
    """Écrit les mêmes fichiers que l'étape des poses, mais pour l'image entière."""
    index = json.loads((frames / "frames.json").read_text(encoding="utf-8"))
    images = [frames / f["file"] for f in index]
    known = np.load(poses / depth_guide.FILE)
    trusted, k = known["depth"].astype(np.float32), known["k"].copy()
    scene = dict(np.load(poses / "scene.npz"))
    c2w = scene["c2w"]
    count, grid_h, grid_w = trusted.shape
    height, top = cropped_rows((index[0]["width"], index[0]["height"]), (grid_w, grid_h))
    k[1, 2] += top

    guesses = predict(images)
    if len(guesses) != count or not np.isfinite(guesses).all():
        raise RuntimeError("Le modèle de distances n'a pas rendu une carte correcte par image.")
    whole = np.zeros((count, height, grid_w), np.float32)
    whole[:, top : top + grid_h] = trusted
    completed, metrics = fuse(whole, guesses, c2w, k, settings)
    depth_guide.save(out / depth_guide.FILE, completed, k)
    # Autant de points par case que dans les zones déjà connues.
    density = len(scene["points"]) / max(1, np.count_nonzero(whole))
    points, colors = seed(images, np.where(whole > 0, 0, completed), c2w, k, density)
    scene["points"] = np.concatenate([scene["points"], points])
    scene["colors"] = np.concatenate([scene["colors"], colors])
    np.savez(out / "scene.npz", **scene)
    metrics["added_points"] = len(points)
    _write_preview(out / PREVIEW, images, whole, completed)
    print(
        f"distances : {metrics['guided_image_share_before']:.0%} de l'image avant, "
        f"{metrics['guided_image_share']:.0%} après, {metrics['aligned_images']} images recalées "
        f"sur {count}, {metrics['contradicted_share']:.1%} contredites, "
        f"{len(points)} points de départ ajoutés",
        flush=True,
    )
    return metrics


def fuse(
    known: np.ndarray, guesses: np.ndarray, c2w: np.ndarray, k: np.ndarray, settings
) -> tuple[np.ndarray, dict]:
    """`known` : distances sûres, 0 ailleurs. `guesses` : même image, à n'importe quelle taille."""
    merged, sharp, aligned = known.copy(), np.zeros(known.shape, bool), 0
    for i, guess in enumerate(guesses):
        guess = _resize(guess, known.shape[1:])
        moved = align(guess, known[i], settings)
        if moved is None:
            continue
        aligned += 1
        both = (known[i] > 0) & (moved > 0)
        clash = both & (np.abs(moved / np.where(both, known[i], 1) - 1) > settings.max_gap)
        merged[i] = np.where(clash, 0, np.where(known[i] > 0, known[i], moved))
        sharp[i] = _steps(moved) < settings.max_step
    result = np.zeros_like(merged)
    for i in range(len(merged)):
        confirmed = sharp[i] & consistent_mask(i, merged, c2w, k)
        result[i] = np.where((known[i] > 0) | confirmed, merged[i], 0)
    return result, {
        "aligned_images": aligned,
        "guided_image_share_before": round(float((known > 0).mean()), 3),
        "guided_image_share": round(float((result > 0).mean()), 3),
        "contradicted_share": round(float(((known > 0) & (merged == 0)).mean()), 3),
    }


def seed(
    images: list[Path], added: np.ndarray, c2w: np.ndarray, k: np.ndarray, density: float
) -> tuple[np.ndarray, np.ndarray]:
    """Points et couleurs tirés au hasard dans les zones ajoutées. `density` : points par case."""
    rng = np.random.default_rng(0)
    points, colors = [np.zeros((0, 3), np.float32)], [np.zeros((0, 3), np.uint8)]
    for i, path in enumerate(images):
        cells = np.flatnonzero(added[i])
        cells = rng.choice(cells, min(len(cells), round(len(cells) * density)), replace=False)
        world = transform(c2w[i], unproject(added[i], k)).reshape(-1, 3)
        points.append(world[cells].astype(np.float32))
        small = cv2.resize(_read(path), added.shape[:0:-1], interpolation=cv2.INTER_AREA)
        colors.append(small[..., ::-1].reshape(-1, 3)[cells])
    return np.concatenate(points), np.concatenate(colors)


def align(guess: np.ndarray, known: np.ndarray, settings: CompletionSettings) -> np.ndarray | None:
    """Ramène `guess` à l'échelle de `known`. None si les deux modèles ne s'accordent pas."""
    both = (guess > 0) & (known > 0)
    if both.mean() < settings.min_overlap:
        return None
    ratio = np.zeros_like(guess)
    ratio[both] = np.log(known[both] / guess[both])
    scale = np.median(ratio[both])
    # Une dérive douce s'ajoute à l'échelle : moyenne des écarts voisins, nulle loin de tout repère.
    close = both & (np.abs(ratio - scale) < 0.5)
    drift = _spread(np.where(close, ratio - scale, 0), settings.reach)
    drift /= _spread(close, settings.reach) + 0.05
    moved = guess * np.exp(scale + drift)
    agreed = np.abs(moved[both] / known[both] - 1) < settings.max_gap
    return moved if agreed.mean() > 0.5 else None


def _spread(values: np.ndarray, reach: float) -> np.ndarray:
    """Flou très large, calculé en petit : le résultat est lisse de toute façon."""
    height, width = values.shape
    small_w = min(width, 64)
    size = small_w, max(1, round(height * small_w / width))
    small = cv2.resize(values.astype(np.float32), size, interpolation=cv2.INTER_AREA)
    blurred = cv2.GaussianBlur(small, (0, 0), reach * small_w, borderType=cv2.BORDER_CONSTANT)
    return cv2.resize(blurred, (width, height), interpolation=cv2.INTER_LINEAR)


def _resize(guess: np.ndarray, shape: tuple[int, int]) -> np.ndarray:
    size = shape[1], shape[0]
    # Une case à moitié dans le ciel n'a pas de distance.
    full = cv2.resize((guess > 0).astype(np.float32), size, interpolation=cv2.INTER_LINEAR) > 0.999
    return np.where(full, cv2.resize(guess.astype(np.float32), size), 0)


def _steps(depth: np.ndarray) -> np.ndarray:
    """Plus grand saut relatif entre une case et ses voisines."""
    logs = np.log(np.maximum(depth, 1e-3)).astype(np.float32)
    window = np.ones((3, 3), np.uint8)
    return cv2.dilate(logs, window) - cv2.erode(logs, window)


def _read(path: Path) -> np.ndarray:
    return cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)


def _write_preview(
    path: Path, images: list[Path], before: np.ndarray, after: np.ndarray, count: int = 6
) -> None:
    """Une ligne par image : photo, distances sûres, distances complétées. Noir : inconnu."""
    rows = []
    height, width = (round(n * 240 / before.shape[2]) for n in before.shape[1:])
    for i in np.linspace(0, len(images) - 1, min(count, len(images))).astype(int):
        row = [cv2.resize(_read(images[i]), (width, height), interpolation=cv2.INTER_AREA)]
        far = np.log(max(float(after[i].max()), 1.0))
        for depth in (before[i], after[i]):
            small = cv2.resize(depth, (width, height), interpolation=cv2.INTER_NEAREST)
            shade = np.log(np.maximum(small, 0.2) / 0.2) / (far - np.log(0.2))
            colour = cv2.applyColorMap(
                (255 * (1 - shade.clip(0, 1))).astype(np.uint8), cv2.COLORMAP_TURBO
            )
            row.append(np.where(small[..., None] > 0, colour, 0).astype(np.uint8))
        rows.append(np.hstack(row))
    path.write_bytes(cv2.imencode(".jpg", np.vstack(rows))[1].tobytes())
