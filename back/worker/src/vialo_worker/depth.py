"""Distances connues d'avance, qui guident l'entraînement en plus des couleurs."""

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from torch import Tensor

FILE = "depth.npz"


def save(path: Path, depth: np.ndarray, k: np.ndarray) -> None:
    """`depth` : images x H x W, en mètres, 0 là où la distance n'est pas fiable.

    `k` : intrinsèques de cette grille, qui peut couvrir une partie seulement de l'image.
    """
    np.savez_compressed(path, depth=depth.astype(np.float16), k=k)


@dataclass(frozen=True)
class DepthGuide:
    depth: Tensor  # images x H x W, en mètres
    grid: Tensor  # place de chaque case dans l'image, de -1 à 1

    @classmethod
    def load(cls, path: Path, k_image: Tensor, size: tuple[int, int]) -> "DepthGuide":
        data = np.load(path)
        depth = torch.from_numpy(data["depth"])
        k = torch.from_numpy(data["k"]).float().to(k_image.device)
        rows, columns = (torch.arange(n, device=k.device) + 0.5 for n in depth.shape[1:])
        x = (columns - k[0, 2]) / k[0, 0] * k_image[0, 0] + k_image[0, 2]
        y = (rows - k[1, 2]) / k[1, 1] * k_image[1, 1] + k_image[1, 2]
        v, u = torch.meshgrid(y / size[1] * 2 - 1, x / size[0] * 2 - 1, indexing="ij")
        return cls(depth, torch.stack([u, v], dim=-1))

    def _compare(self, index: int, depth: Tensor, alpha: Tensor) -> tuple[Tensor, Tensor, Tensor]:
        target = self.depth[index].to(depth.device).float()
        rendered = F.grid_sample(
            torch.stack([depth, alpha])[None],
            self.grid[None],
            padding_mode="border",
            align_corners=False,
        )[0]
        return target, rendered[0], rendered[1]

    def loss(self, index: int, depth: Tensor, alpha: Tensor) -> Tensor:
        """Écart relatif moyen entre la profondeur cumulée (H x W) et la distance connue.

        On compare à `alpha * distance`, sans diviser par alpha : une surface bien placée mais encore
        transparente ne compte pas comme une erreur, et rien ne la pousse à reculer.
        """
        target, depth, alpha = self._compare(index, depth, alpha)
        trusted = target > 0
        gap = torch.abs(depth - alpha * target) / target.clamp_min(1e-3)
        return (gap * trusted).sum() / trusted.sum().clamp_min(1)

    def gap(self, index: int, depth: Tensor, alpha: Tensor) -> float:
        """Écart relatif médian de la surface visible. Vaut 1 si rien n'est assez opaque."""
        target, depth, alpha = self._compare(index, depth, alpha)
        solid = (target > 0) & (alpha > 0.5)
        if not solid.any():
            return 1.0
        return float(torch.abs(depth[solid] / alpha[solid] / target[solid] - 1).median())
