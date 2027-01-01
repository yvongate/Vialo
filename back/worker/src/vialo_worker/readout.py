"""Redresse les images d'un capteur qui les lit ligne par ligne.

Un téléphone ne prend pas toute l'image au même instant : il la lit d'un bord à l'autre, souvent en
10 à 30 millièmes de seconde. Si la vue glisse pendant ce temps, l'image est étirée, tassée ou
penchée, même avec une pose trop courte pour laisser du flou.

Aucune vidéo ne dit combien de temps dure cette lecture : `alignment` la trouve. Ici, on passe de
l'image filmée à celle qu'on aurait eue en prenant tout au même instant, au milieu de la lecture.
"""

import json
import os
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np

from .motion import pixel_grid
from .video import write_jpeg

SPEED_FILE = "speed.npz"  # vitesse de la vue dans chaque image, mesurée par l'étape `deblur`
CELL = 8  # côté d'une case de cette carte, en pixels
MIN_SHIFT = 0.5  # une image moins déformée que cela est gardée telle quelle, en pixels


def still(count: int, size: tuple[int, int]) -> np.ndarray:
    """Cartes de `count` images immobiles : images x lignes x colonnes x 2, en pixels par seconde."""
    width, height = size
    return np.zeros((count, -(-height // CELL), -(-width // CELL), 2), np.float16)


def stretch(
    speed: np.ndarray, pixel: np.ndarray, size: tuple[int, int], readout_s: float
) -> np.ndarray:
    """Chemin fait par chaque point entre le milieu de la lecture et le moment où il est lu, divisé par
    la durée de lecture. `speed` : carte d'une image. `pixel` : places, A x B x 2."""
    rows, columns = speed.shape[:2]
    place = pixel.astype(np.float32) / np.float32(size) * np.float32([columns, rows]) - 0.5
    cells = speed.astype(np.float32)
    here = cv2.remap(cells, place, None, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    # Les lignes du capteur suivent le grand côté de l'image : elles sont lues le long du petit.
    axis = int(size[0] > size[1])
    # La vitesse vient du chemin fait d'une image à la suivante. Mais le point y a changé de ligne : il
    # n'est pas lu exactement une image plus tard.
    here /= np.maximum(1 + np.float32(readout_s / size[axis]) * here[..., axis, None], 0.5)
    return here * (pixel[..., axis, None] / size[axis] - 0.5).astype(np.float32)


def filmed_place(
    speed: np.ndarray, pixel: np.ndarray, size: tuple[int, int], readout_s: float
) -> np.ndarray:
    """Où trouver, dans l'image filmée, chaque point (A x B x 2) de l'image redressée."""
    place = pixel
    for _ in range(4):
        place = pixel + np.float32(readout_s) * stretch(speed, place, size, readout_s)
    return place


def filmed_part(place: np.ndarray, size: tuple[int, int]) -> list[int]:
    """Partie de l'image redressée que le capteur a vraiment filmée : gauche, haut, droite, bas."""
    inside = (place >= 0.5) & (place <= np.array(size) - 0.5)
    columns, rows = (np.flatnonzero(inside[..., axis].all(axis)) for axis in (0, 1))
    return [int(columns[0]), int(rows[0]), int(columns[-1]) + 1, int(rows[-1]) + 1]


def straighten_images(
    frames: Path, out: Path, index: list[dict], speed: np.ndarray, readout_s: float
) -> int:
    """Écrit les mêmes fichiers que l'étape précédente, images redressées, et rend leur nombre.

    `index` reçoit, pour chacune, la partie vraiment filmée : au bord, il manque quelques pixels.
    """
    shutil.copytree(frames / "images", out / "images")
    size = index[0]["width"], index[0]["height"]
    pixel = pixel_grid(size[1], size[0]) + 0.5

    def straighten(item: dict, cells: np.ndarray) -> bool:
        place = filmed_place(cells, pixel, size, readout_s)
        if np.abs(place - pixel).max() < MIN_SHIFT:
            return False
        data = np.frombuffer((frames / item["file"]).read_bytes(), np.uint8)
        image = cv2.cvtColor(cv2.imdecode(data, cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)
        straight = cv2.remap(
            image, place - 0.5, None, cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REPLICATE
        )
        write_jpeg(out / item["file"], straight)
        item["filmed"] = filmed_part(place, size)
        return True

    with ThreadPoolExecutor(os.cpu_count()) as pool:
        count = sum(pool.map(straighten, index, speed))
    (out / "frames.json").write_text(json.dumps(index, indent=2), encoding="utf-8")
    return count


def straighten_maps(
    maps: np.ndarray,
    k_grid: np.ndarray,
    k_image: np.ndarray,
    size: tuple[int, int],
    speed: np.ndarray,
    readout_s: float,
) -> np.ndarray:
    """Cartes (images x H x W) d'intrinsèques `k_grid`, redressées comme les images. 0 : pas filmé."""
    scale = np.float32((k_image / np.where(k_grid, k_grid, 1))[[0, 1], [0, 1]])
    corner = np.float32(k_image[:2, 2] - k_grid[:2, 2] * scale)
    pixel = (pixel_grid(*maps.shape[1:]) + 0.5) * scale + corner
    straight = []
    for values, cells in zip(maps, speed, strict=True):
        place = (filmed_place(cells, pixel, size, readout_s) - corner) / scale - 0.5
        straight.append(
            cv2.remap(values, place, None, cv2.INTER_NEAREST, borderMode=cv2.BORDER_CONSTANT)
        )
    return np.stack(straight)
