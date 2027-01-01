"""Mouvement de chaque point entre deux images proches de la vidéo, au dixième de pixel.

Tout est mesuré sur l'image en demi-taille : c'est quatre fois plus rapide, et le flou y est deux
fois plus court.
"""

from dataclasses import dataclass
from functools import cached_property

import cv2
import numpy as np


@dataclass(frozen=True)
class MotionSettings:
    # Portée des moyennes, en pixels, et poids d'un mur uni, où rien n'indique le mouvement.
    smoothing: float = 6.0
    plain: float = 0.3
    details: int = 3000
    # Deux images ne se ressemblent assez qu'avec ce nombre de détails communs.
    min_common: int = 15
    # Un contour sert à mesurer le flou s'il sépare deux zones unies aussi différentes que cela, en
    # niveaux de gris sur 255. Net, il fait déjà cette largeur, en pixels.
    frank: float = 45.0
    sharp_edge: float = 2.1
    min_edges: int = 40


class Photo:
    """Une image de la vidéo, et ce qu'on mesure dessus une seule fois."""

    def __init__(self, time_s: float, rgb: np.ndarray, settings: MotionSettings) -> None:
        self.time_s, self.rgb, self.settings = time_s, rgb, settings
        # Rangées ici quand elles sont mesurées.
        self.velocity: np.ndarray | None = None
        self.longest_s = np.inf

    @cached_property
    def small(self) -> np.ndarray:
        height, width = self.rgb.shape[:2]
        size = width // 2, height // 2
        half = cv2.resize(self.rgb, size, interpolation=cv2.INTER_AREA)
        return cv2.cvtColor(half, cv2.COLOR_RGB2GRAY)

    @cached_property
    def contrast(self) -> np.ndarray:
        """Force des contours : le mouvement ne se mesure bien que là où il y en a."""
        gray = self.small.astype(np.float32)
        across, down = (cv2.Sobel(gray, cv2.CV_32F, *axis) / 8 for axis in ((1, 0), (0, 1)))
        return across**2 + down**2

    @cached_property
    def details(self) -> tuple[np.ndarray, np.ndarray]:
        """Position et signature des détails reconnaissables."""
        count = self.settings.details
        finder = cv2.SIFT_create(count, 3, 0.004, 10, 1.6, enable_precise_upscale=True)
        points, signature = finder.detectAndCompute(cv2.GaussianBlur(self.small, (0, 0), 0.8), None)
        if not points:  # un mur uni
            return np.zeros((0, 2)), np.zeros((0, 128), np.float32)
        signature = np.sqrt(signature / np.maximum(signature.sum(1, keepdims=True), 1e-9))
        return np.array([p.pt for p in points]), signature.astype(np.float32)


def pixel_grid(height: int, width: int) -> np.ndarray:
    """Position (x, y) de chaque pixel."""
    x, y = np.meshgrid(np.arange(width, dtype=np.float32), np.arange(height, dtype=np.float32))
    return np.stack([x, y], axis=-1)


def speed(photo: Photo, around: list[Photo]) -> np.ndarray:
    """Vitesse de chaque point, en pixels par seconde, d'après les images qui l'entourent.

    Une main tremble environ dix fois par seconde. À 30 images par seconde, avec une seule image de
    chaque côté, plus de la moitié de ce mouvement se perd, et le flou est mal corrigé.
    """
    times = np.array([other.time_s - photo.time_s for other in around])
    interval = 2 * np.ptp(times) / len(times)  # entre l'image d'avant et celle d'après
    weights = np.float32(_weights(times / interval))
    moved = np.zeros((*photo.small.shape, 2), np.float32)
    for side in (-1, 1):
        path, reached = None, 1.0
        for i in np.argsort(np.abs(times)):
            if side * times[i] > 0:
                # Le chemin vers une image proche guide le suivant, trop long pour être suivi seul.
                start = None if path is None else path * np.float32(times[i] / reached)
                path, reached = _flow(photo.small, around[i].small, start), times[i]
                moved += weights[i] * path
    overall = _overall(moved, photo.contrast)
    moved = overall + _smooth(moved - overall, photo.contrast, photo.settings)
    return moved / np.float32(interval)


def _weights(times: np.ndarray) -> np.ndarray:
    """Part de chaque chemin dans la vitesse au temps 0, même si elle change d'une image à l'autre."""
    degrees = np.arange(1, len(times) + 1)
    # Un chemin est une somme de puissances du temps. Seule la première est la vitesse : elle doit
    # être exacte, et les autres s'annuler au mieux.
    powers = times ** degrees[:, None]
    powers[0] *= 1000
    # Sans cette prudence, deux images prises presque au même instant auraient des poids énormes.
    caution = 0.03 * np.eye(len(times))
    wanted = np.zeros(2 * len(times))
    wanted[0] = 1000
    return np.linalg.lstsq(np.r_[powers, caution], wanted, rcond=None)[0]


def longest_exposure(photo: Photo, interval_s: float) -> float:
    """Durée de pose que l'image n'a pas pu dépasser, d'après ses contours les plus fins.

    L'objectif d'un téléphone bouge pour compenser les mouvements : à vitesse égale, une image peut
    être deux fois moins étalée que la suivante. Seule la largeur des contours le montre. Infinie
    si l'image n'a pas assez de contours francs.
    """
    settings = photo.settings
    gray = cv2.cvtColor(photo.rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    height, width = gray.shape
    velocity = 2 * cv2.resize(photo.velocity, (width, height))
    pace = np.maximum(np.linalg.norm(velocity, axis=-1), 1e-6)
    along = velocity / pace[..., None]
    # De part et d'autre du contour le plus étalé possible, il reste quelques pixels unis.
    flat = 5
    reach = int(np.quantile(pace[::16, ::16], 0.99) * interval_s / 2) + flat + 2
    calm = cv2.GaussianBlur(gray, (0, 0), 1)
    slope = np.stack([cv2.Sobel(calm, cv2.CV_32F, *axis) / 8 for axis in ((1, 0), (0, 1))], axis=-1)
    steep = np.abs((slope * along).sum(-1))
    # Seuls comptent les contours que le mouvement traverse.
    crossed = steep > np.maximum(
        settings.frank / (2 * reach), 0.93 * np.linalg.norm(slope, axis=-1)
    )
    y, x = np.nonzero(crossed)
    if len(x) < settings.min_edges:
        return np.inf
    step = len(x) // 30000 + 1
    y, x = y[::step], x[::step]
    steps = np.arange(-reach, reach + 1, dtype=np.float32)
    places = np.stack([x, y], axis=-1)[:, None] + steps[:, None] * along[y, x][:, None]
    lines = cv2.remap(gray, places.astype(np.float32), None, cv2.INTER_LINEAR)
    low, high = lines[:, :flat].mean(1), lines[:, -flat:].mean(1)
    plain = np.maximum(lines[:, :flat].std(1), lines[:, -flat:].std(1)) < settings.frank / 9
    frank = plain & (np.abs(high - low) > settings.frank)
    rise = ((lines - low[:, None])[frank]) / (high - low)[frank, None]
    rise[:, 0] = 0
    first, middle, last = (_reached(rise, level) for level in (0.1, 0.5, 0.9))
    centred = np.abs(middle - reach) < 1
    if centred.sum() < settings.min_edges:
        return np.inf
    wide = (last - first)[centred]
    blur = np.cbrt((wide**3 - settings.sharp_edge**3).clip(0)) / 0.77
    return float(np.quantile(blur / pace[y, x][frank][centred], 0.25))


def _reached(rise: np.ndarray, level: float) -> np.ndarray:
    """Endroit où chaque ligne, qui monte de 0 à 1, atteint ce niveau."""
    after, rows = (rise >= level).argmax(1), np.arange(len(rise))
    low, high = rise[rows, after - 1], rise[rows, after]
    return after - 1 + (level - low) / np.maximum(high - low, 1e-6)


def displacement(target: Photo, other: Photo) -> np.ndarray | None:
    """Où se trouve chaque point de `target` dans `other`, en pixels d'écart.

    Rien si les deux images n'ont pas assez de détails en commun.
    """
    height, width = target.small.shape
    place = _homography(target, other)
    if place is None:
        return None
    # D'abord le mouvement d'ensemble, puis ce qui en dépasse : objets plus proches ou plus loin.
    size, options = (width, height), {"flags": cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP}
    moved = cv2.warpPerspective(
        other.small, place, size, borderMode=cv2.BORDER_REPLICATE, **options
    )
    inside = cv2.warpPerspective(np.ones((height, width), np.float32), place, size, **options)
    fine = _smooth(_flow(target.small, moved), target.contrast * (inside > 0.99), target.settings)
    grid = pixel_grid(height, width)
    points = (grid + fine).reshape(-1, 1, 2).astype(np.float64)
    points = cv2.perspectiveTransform(points, place).reshape(height, width, 2)
    return points.astype(np.float32) - grid


def seen_from(move: np.ndarray, velocity: np.ndarray) -> np.ndarray:
    """Vitesse mesurée dans une autre image, ramenée dans l'image de départ de `move`."""
    grid = pixel_grid(*move.shape[:2])
    there = cv2.remap(
        velocity, grid + move, None, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE
    )
    # Un pixel de l'une ne fait pas exactement un pixel de l'autre : zoom, bords de l'image.
    calm = cv2.GaussianBlur(move, (0, 0), 8)
    stretch = np.stack([np.gradient(calm, axis=1), np.gradient(calm, axis=0)], axis=-1)
    (a, b), (c, d) = (stretch + np.eye(2, dtype=np.float32)).transpose(2, 3, 0, 1)
    x, y = there[..., 0], there[..., 1]
    area = a * d - b * c
    # Autour d'un objet qui en cache un autre, la superposition se replie : on n'y corrige rien.
    sane = (area > 0.5) & (area < 2)
    fixed = np.stack([d * x - b * y, a * y - c * x], axis=-1) / np.where(sane, area, 1)[..., None]
    return np.where(sane[..., None], fixed, there)


def _flow(one: np.ndarray, other: np.ndarray, start: np.ndarray | None = None) -> np.ndarray:
    return cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM).calc(one, other, start)


def _smooth(field: np.ndarray, weight: np.ndarray, settings: MotionSettings) -> np.ndarray:
    """Moyenne locale qui écoute surtout les contours, et tend vers zéro sur un mur uni."""
    total = cv2.GaussianBlur(field * weight[..., None], (0, 0), settings.smoothing)
    around = cv2.GaussianBlur(weight, (0, 0), settings.smoothing)
    return total / (around + settings.plain)[..., None]


def _overall(field: np.ndarray, weight: np.ndarray, step: int = 6) -> np.ndarray:
    """Mouvement d'ensemble : une fonction du second degré, ajustée sur les contours."""
    height, width = weight.shape
    grid = pixel_grid(height, width)

    def terms(points: np.ndarray) -> np.ndarray:
        x, y = ((points - [width / 2, height / 2]) / width).astype(np.float32).T
        return np.stack([np.ones_like(x), x, y, x * x, x * y, y * y], axis=1)

    known = field[::step, ::step].reshape(-1, 2)
    base = terms(grid[::step, ::step].reshape(-1, 2)).astype(np.float64)
    trust = np.minimum(weight[::step, ::step].ravel(), 50).astype(np.float64)
    robust = trust
    for _ in range(8):  # les points qui ne suivent pas l'ensemble comptent de moins en moins
        weighted = base * robust[:, None]
        fit = np.linalg.solve(base.T @ weighted + 1e-6 * np.eye(6), weighted.T @ known)
        gap = np.linalg.norm(known - base @ fit, axis=1)
        robust = trust / (1 + (gap / 1.5) ** 2)
    return (terms(grid.reshape(-1, 2)) @ fit.astype(np.float32)).reshape(height, width, 2)


def _homography(target: Photo, other: Photo) -> np.ndarray | None:
    minimum = target.settings.min_common
    one, two = target.details, other.details
    if min(len(one[0]), len(two[0])) < minimum:
        return None
    likeness = one[1] @ two[1].T
    rows, best = np.arange(len(likeness)), likeness.argmax(1)
    top = likeness[rows, best]
    likeness[rows, best] = -1
    # Un détail compte s'il ressemble nettement plus à son meilleur voisin qu'au suivant.
    angles = np.arccos(np.clip([top, likeness.max(1)], -1, 1))
    rows = np.flatnonzero(angles[0] < 0.8 * angles[1])
    if len(rows) < minimum:
        return None
    place, inside = cv2.findHomography(
        one[0][rows],
        two[0][best[rows]],
        cv2.USAC_MAGSAC,
        2,
        maxIters=5000,
        confidence=0.999,
    )
    return place if place is not None and inside.sum() >= minimum else None
