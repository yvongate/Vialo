"""Passage unique du repère OpenCV au repère publié (AD-5).

OpenCV : X à droite, Y vers le bas, Z vers l'avant.
Publié (Three.js) : X à droite, Y vers le haut, caméra tournée vers -Z.
"""

import numpy as np

FLIP = np.diag([1.0, -1.0, -1.0])


def camera_to_published(c2w: np.ndarray, scale: float = 1.0) -> tuple[np.ndarray, np.ndarray]:
    """Donne (position, quaternion xyzw) d'une caméra OpenCV caméra-vers-monde (3x4 ou 4x4)."""
    rotation = FLIP @ c2w[:3, :3] @ FLIP
    return FLIP @ c2w[:3, 3] * scale, _quaternion_xyzw(rotation)


def points_to_published(points: np.ndarray, scale: float = 1.0) -> np.ndarray:
    return points @ FLIP.T * scale


def _quaternion_xyzw(r: np.ndarray) -> np.ndarray:
    # Vecteur propre principal (Bar-Itzhack) : stable pour tous les angles.
    k = np.array(
        [
            [r[0, 0] - r[1, 1] - r[2, 2], 0, 0, 0],
            [r[1, 0] + r[0, 1], r[1, 1] - r[0, 0] - r[2, 2], 0, 0],
            [r[2, 0] + r[0, 2], r[2, 1] + r[1, 2], r[2, 2] - r[0, 0] - r[1, 1], 0],
            [r[2, 1] - r[1, 2], r[0, 2] - r[2, 0], r[1, 0] - r[0, 1], np.trace(r)],
        ]
    )
    q = np.linalg.eigh(k)[1][:, -1]  # eigh lit le triangle inférieur
    return q if q[3] >= 0 else -q
