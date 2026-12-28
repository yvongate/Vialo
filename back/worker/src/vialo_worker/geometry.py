"""Géométrie des caméras, sans GPU. Repère OpenCV, poses caméra-vers-monde.

Pixels : le coin haut gauche de l'image vaut (0, 0), le centre du premier pixel (0.5, 0.5).
"""

import numpy as np


def cropped_rows(
    image_size: tuple[int, int], grid_size: tuple[int, int], patch: int = 14
) -> tuple[int, int]:
    """Hauteur de l'image réduite à la largeur de la grille, et lignes coupées en haut.

    Le modèle de position réduit l'image, puis coupe autant de lignes en haut qu'en bas.
    """
    resized_h = round(image_size[1] * (grid_size[0] / image_size[0]) / patch) * patch
    return resized_h, (resized_h - grid_size[1]) // 2


def grid_to_image_intrinsics(
    k: np.ndarray, image_size: tuple[int, int], grid_size: tuple[int, int]
) -> np.ndarray:
    """Ramène les intrinsèques de la grille du modèle vers l'image entière."""
    resized_h, top = cropped_rows(image_size, grid_size)
    sx, sy = grid_size[0] / image_size[0], resized_h / image_size[1]
    to_image = np.array([[1 / sx, 0, 0], [0, 1 / sy, top / sy], [0, 0, 1]])
    return to_image @ k


def unproject(depth: np.ndarray, k: np.ndarray) -> np.ndarray:
    """Points 3D (H, W, 3) dans le repère de la caméra."""
    h, w = depth.shape
    x = (np.arange(w) + 0.5 - k[0, 2]) / k[0, 0]
    y = (np.arange(h) + 0.5 - k[1, 2]) / k[1, 1]
    return np.stack([x[None, :] * depth, y[:, None] * depth, depth], axis=-1)


def transform(c2w: np.ndarray, points: np.ndarray) -> np.ndarray:
    return points @ c2w[:3, :3].T + c2w[:3, 3]


def consistent_mask(
    index: int,
    depths: np.ndarray,
    c2ws: np.ndarray,
    k: np.ndarray,
    offsets: tuple[int, ...] = (-6, -3, 3, 6),
    tolerance: float = 0.05,
) -> np.ndarray:
    """Garde les pixels dont la profondeur est confirmée par au moins une image voisine."""
    depth = depths[index]
    h, w = depth.shape
    world = transform(c2ws[index], unproject(depth, k)).reshape(-1, 3)
    votes = np.zeros(h * w, dtype=int)
    for other in (index + o for o in offsets):
        if not 0 <= other < len(depths):
            continue
        w2c = np.linalg.inv(c2ws[other])
        local = transform(w2c, world)
        z = local[:, 2]
        front = z > 1e-6
        safe = np.where(front, z, 1)
        u = np.floor(local[:, 0] / safe * k[0, 0] + k[0, 2]).astype(int)
        v = np.floor(local[:, 1] / safe * k[1, 1] + k[1, 2]).astype(int)
        inside = front & (u >= 0) & (u < w) & (v >= 0) & (v < h)
        seen = np.zeros_like(z)
        seen[inside] = depths[other][v[inside], u[inside]]
        votes += inside & (np.abs(seen - z) < tolerance * z)
    return ((votes > 0) & np.isfinite(depth).ravel() & (depth.ravel() > 0)).reshape(h, w)


def _rotation_between(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Plus petite rotation qui amène le vecteur unitaire a sur b."""
    v, c = np.cross(a, b), float(a @ b)
    if c < -0.999999:
        axis = np.cross(a, [1.0, 0, 0] if abs(a[0]) < 0.9 else [0, 1.0, 0])
        axis /= np.linalg.norm(axis)
        return 2 * np.outer(axis, axis) - np.eye(3)
    s = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + s + s @ s / (1 + c)


def level_rotation(c2ws: np.ndarray) -> np.ndarray:
    """Rotation du monde : Y vers le bas à la verticale, première caméra tournée vers +Z."""
    down = np.median(c2ws[:, :3, 1], axis=0)
    level = _rotation_between(down / np.linalg.norm(down), np.array([0.0, 1.0, 0.0]))
    forward = level @ c2ws[0, :3, 2]
    yaw = np.arctan2(forward[0], forward[2])
    c, s = np.cos(-yaw), np.sin(-yaw)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]) @ level


def floor_distance(below: np.ndarray, horizontal: np.ndarray) -> tuple[float, bool]:
    """Distance caméra-sol, dans l'unité du modèle.

    `below` : distance de chaque point sous sa caméra. `horizontal` : la surface est-elle plate ?
    Le sol est le plan plat le plus bas qui rassemble assez de points : une table est plus haute.
    Le second résultat vaut False si aucun sol net n'est trouvé.
    """
    flat = below[horizontal & (below > 0)]
    if len(flat) >= 500:
        counts, edges = np.histogram(flat, bins=100, range=(0, np.percentile(flat, 99.5) * 1.02))
        smooth = np.convolve(counts, np.ones(3), mode="same")
        peak = int(np.flatnonzero(smooth >= 0.3 * smooth.max())[-1])
        near = (flat >= edges[max(peak - 3, 0)]) & (flat <= edges[min(peak + 2, 100)])
        return float(np.median(flat[near])), True
    positive = below[below > 0]
    if len(positive) == 0:
        return 0.0, False
    return float(np.percentile(positive, 95)), False


def surface_normals(points: np.ndarray) -> np.ndarray:
    """Normales (H, W, 3) d'une grille de points, nulles au bord."""
    normals = np.zeros_like(points)
    dx = points[1:-1, 2:] - points[1:-1, :-2]
    dy = points[2:, 1:-1] - points[:-2, 1:-1]
    n = np.cross(dx, dy)
    normals[1:-1, 1:-1] = n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-12)
    return normals
