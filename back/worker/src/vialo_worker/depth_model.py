"""Modèle de distances, image par image. Seul fichier Python qui connaît ce modèle."""

from pathlib import Path

import cv2
import numpy as np

LONG_SIDE, PATCH = 504, 14  # taille d'image pour laquelle le modèle a été entraîné
MEAN, STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)
MAX_SKY = 0.3


def prepare(path: Path) -> np.ndarray:
    """Image 3 x H x W, réduite et normalisée comme pendant l'entraînement du modèle."""
    image = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)
    image = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
    zoom = LONG_SIDE / max(image.shape[:2])
    height, width = (max(1, round(n * zoom / PATCH)) * PATCH for n in image.shape[:2])
    small = cv2.resize(image, (width, height), interpolation=cv2.INTER_AREA)
    return ((small / 255 - MEAN) / STD).transpose(2, 0, 1).astype(np.float32)


def predict(images: list[Path], checkpoint: Path, device: str = "cuda") -> np.ndarray:
    """Distance de chaque pixel (images x H x W), à une échelle près. 0 dans le ciel."""
    import torch
    from safetensors.torch import load_file

    from .quiet import quiet

    with quiet():
        from ._depth_engine import build_network

        network = build_network()
    weights = load_file(checkpoint)
    # Refuse un fichier de poids incomplet.
    network.load_state_dict({name.removeprefix("model."): w for name, w in weights.items()})
    del weights
    network.to(device).eval()
    maps = []
    with torch.inference_mode():
        for path in images:
            batch = torch.from_numpy(prepare(path)).to(device)
            result = network(batch[None, None])  # un lot d'une séquence d'une image
            depth, sky = (result[name][0, 0].float().cpu().numpy() for name in ("depth", "sky"))
            maps.append(np.where(sky < MAX_SKY, depth, 0))
    del network
    if device == "cuda":
        torch.cuda.empty_cache()
    return np.stack(maps)
