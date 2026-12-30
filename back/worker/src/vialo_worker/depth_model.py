"""Modèle de distances. Seul fichier Python qui connaît ce modèle.

Il regarde plusieurs images successives à la fois : les distances restent stables de l'une à l'autre.
"""

import gc
from pathlib import Path

import cv2
import numpy as np

LONG_SIDE, PATCH = 960, 16  # à peine plus fin que la grille des distances
WINDOW, OVERLAP = 16, 4  # images vues ensemble, et images communes à deux groupes
MEAN, STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)
MAX_DISTANCE = 300  # en largeurs d'image environ, soit des centaines de mètres : c'est le ciel


def prepare(path: Path) -> np.ndarray:
    """Image 3 x H x W, réduite et normalisée comme pendant l'entraînement du modèle."""
    image = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
    image = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
    zoom = LONG_SIDE / max(image.shape[:2])
    height, width = (max(1, round(n * zoom / PATCH)) * PATCH for n in image.shape[:2])
    small = cv2.resize(image, (width, height), interpolation=cv2.INTER_AREA)
    return ((small / 255 - MEAN) / STD).transpose(2, 0, 1).astype(np.float32)


def predict(images: list[Path], checkpoint: Path, device: str = "cuda") -> np.ndarray:
    """Distance de chaque pixel (images x H x W), à une échelle près. 0 dans le ciel.

    Les images doivent se suivre dans le temps.
    """
    import torch
    from safetensors.torch import load_file

    from .quiet import quiet

    attempts = [(torch.float32, WINDOW)]
    if device == "cuda":
        # bfloat16 si la puce le gère, float16 sinon (T4). Du réglage le plus précis au plus économe.
        modern = torch.cuda.get_device_capability()[0] >= 8
        half = torch.bfloat16 if modern else torch.float16
        attempts = [(half, WINDOW), (half, WINDOW // 2), (torch.float32, WINDOW // 2)]
    weights = load_file(checkpoint, device=device)
    with quiet():
        from ._depth_engine import build_network

        with torch.device(device):
            network = build_network(weights["encoder.cls_token"].shape[-1])
    network.load_state_dict(weights)  # refuse un fichier de poids incomplet
    del weights
    network.eval()

    maps = None
    for network.precision, window in attempts:
        try:
            maps = _infer(network, images, window, device)
        except torch.cuda.OutOfMemoryError:
            print(f"Mémoire GPU insuffisante avec {window} images à la fois.", flush=True)
        # Hors du `except` : l'erreur en cours retiendrait la mémoire.
        gc.collect()
        if device == "cuda":
            torch.cuda.empty_cache()
        if maps is not None:
            return maps
    raise RuntimeError("Le modèle de distances n'a pas pu lire ces images.")


def _infer(network, images: list[Path], window: int, device: str) -> np.ndarray | None:
    """None si les calculs débordent, ce qui peut arriver en float16."""
    import torch

    frames = (torch.from_numpy(prepare(path)).to(device) for path in images)
    maps = []
    for result in network.infer_video(frames, window, OVERLAP):
        inverse = result["inverse_depth"].float().cpu().numpy()
        if not np.isfinite(inverse).all():
            print(f"Calcul instable en {network.precision}.", flush=True)
            return None
        near = inverse > 1 / MAX_DISTANCE
        maps.append(np.where(near, 1 / np.where(near, inverse, 1), 0))
    return np.stack(maps)
