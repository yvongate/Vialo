"""Corrige les positions : un même détail doit retomber au même endroit d'une image à l'autre.

Le modèle de position se trompe quand le téléphone tourne vite : de quelques degrés et de plusieurs
centimètres. L'entraînement superpose alors des images décalées, et la scène devient floue. On
retrouve donc les mêmes détails (coins, motifs) dans plusieurs images, puis on ajuste ensemble les
positions, les détails et la focale jusqu'à ce que tout coïncide.

Les images prises juste l'une après l'autre ne suffisent pas : après un tour complet sur soi-même,
les petites erreurs s'ajoutent et la fin ne retombe pas sur le début. On compare donc aussi les
images éloignées dans le temps qui montrent le même endroit.

Le capteur lit l'image ligne par ligne : plus la vue glisse vite, plus les détails sont décalés (voir
`readout`). La durée de cette lecture est une inconnue de plus, la même pour toute la vidéo.

Un détail sur dix n'est jamais montré au calcul : il sert à vérifier que la correction est bonne.
"""

import os
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from pathlib import Path

import cv2
import numpy as np

from .readout import stretch


@dataclass(frozen=True)
class AlignmentSettings:
    # Les détails se cherchent dans une image réduite. Les tolérances sont en pixels de celle-ci.
    long_side: int = 960
    details: int = 2500
    # Écarts entre les images comparées : les proches résistent au virage, les loin fixent le trajet.
    gaps: tuple[int, ...] = (1, 2, 3, 5, 8, 12)
    min_shared: int = 15
    # Retours au même endroit : au plus quelques-uns par image, et confirmés par plus de détails,
    # car deux endroits différents en ont parfois une quinzaine qui se ressemblent.
    returns: int = 4
    min_shared_return: int = 30
    min_common_view: float = 0.15
    min_views: int = 3
    pixel_tolerance: float = 0.75
    # Confiance dans le modèle : distances, puis mouvement d'une image à la suivante. Le mouvement
    # est en part de la distance typique. Il tient les images qui ne montrent qu'un mur uni.
    distance_tolerance: float = 0.08
    turn_tolerance_deg: float = 1.0
    step_tolerance: float = 0.02
    focal_tolerance: float = 0.02
    # Lecture du capteur, en secondes : au plus le temps d'une image. On n'en tient compte que si elle
    # décale des détails de contrôle de plus d'un pixel, et si leur écart baisse alors de cette part.
    # Mesuré pour 15 ms : 4 % dans un virage lent (30 degrés/s), 22 % quatre fois plus vite.
    longest_readout_s: float = 0.04
    min_shift_px: float = 1.0
    min_readout_gain: float = 0.03
    rounds: tuple[int, int] = (10, 20)
    # Portée du recalage des distances, en part de la largeur de l'image.
    reach: float = 0.2


@dataclass(frozen=True)
class Sightings:
    """Une ligne par détail vu dans une image, triées par détail puis par image."""

    detail: np.ndarray
    image: np.ndarray
    pixel: np.ndarray  # N x 2, dans l'image entière
    distance: np.ndarray  # selon le modèle, 0 : inconnue
    stretch: np.ndarray  # N x 2, décalage dû à la lecture, en pixels par seconde de lecture

    def pick(self, keep: np.ndarray) -> "Sightings":
        """Garde les détails choisis et les renumérote."""
        rows = keep[self.detail]
        _, detail = np.unique(self.detail[rows], return_inverse=True)
        return Sightings(
            detail, self.image[rows], self.pixel[rows], self.distance[rows], self.stretch[rows]
        )


def refine(
    images: list[Path],
    c2w: np.ndarray,
    k: np.ndarray,
    depth: np.ndarray,
    k_grid: np.ndarray,
    settings: AlignmentSettings,
    speed: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, float, dict]:
    """Rend c2w, k, distances et k_grid corrigés, inchangés si la correction n'apporte rien. Puis la
    durée de lecture d'une image, en secondes : 0 s'il n'y a rien à redresser.

    `depth` : images x H x W, 0 si inconnue, sur une grille d'intrinsèques `k_grid`.
    `speed` : vitesse de la vue dans chaque image. Les distances restent celles des images filmées.
    """
    same = c2w, k, depth, k_grid, 0.0
    height, width = _read_gray(images[0]).shape
    ratio = min(1.0, settings.long_side / max(height, width))
    far = _returns(c2w, k, (width, height), depth, k_grid, settings)
    found, links = track_details(images, ratio, settings, far)
    seen = _with_distances(found, depth, k, k_grid)
    known = np.bincount(seen.detail, seen.distance > 0) > 0
    metrics = {"shared_details": len(known), "returns": links, "positions_corrected": False}
    if known.sum() < 10 * settings.min_shared:
        print("positions : trop peu de détails communs, rien à corriger", flush=True)
        return *same, metrics

    checked = np.random.default_rng(0).random(len(known)) < 0.1
    fixed_c2w, fixed_k, readout = c2w, k, 0.0
    # D'abord les détails de distance connue, qui guident bien ; puis tous, jusqu'aux bords.
    for keep, rounds in zip((known & ~checked, ~checked), settings.rounds, strict=True):
        if speed is not None:
            seen = _with_stretch(seen, speed, (width, height), readout)
        used = seen.pick(keep)
        solver = _Solver(used, fixed_c2w, fixed_k, settings, ratio, c2w, readout)
        fixed_c2w, fixed_k, readout, points = solver.run(rounds)
    control = seen.pick(checked)
    before = _Solver(control, c2w, k, settings, ratio).errors()
    after = _Solver(control, fixed_c2w, fixed_k, settings, ratio, readout=readout).errors()
    if readout:
        # Le même calcul, comme si toute l'image était prise au même instant.
        still = replace(used, stretch=np.zeros_like(used.stretch))
        plain = _Solver(still, fixed_c2w, fixed_k, settings, ratio, c2w).run(settings.rounds[1])
        plain_errors = _Solver(control, *plain[:2], settings, ratio).errors()
        shifted = np.linalg.norm(control.stretch, axis=1) * abs(readout) > settings.min_shift_px
        useful = abs(readout) <= settings.longest_readout_s
        useful &= shifted.sum() >= 10 * settings.min_shared
        if useful:
            gain = 1 - np.median(after[shifted]) / np.median(plain_errors[shifted])
            useful = gain >= settings.min_readout_gain
        if not useful:
            (fixed_c2w, fixed_k, readout, points), after = plain, plain_errors
    metrics |= {
        "position_error_px_before": round(float(np.median(before)), 2),
        "position_error_px": round(float(np.median(after)), 2),
        "position_error_px_p90_before": round(float(np.percentile(before, 90)), 2),
        "position_error_px_p90": round(float(np.percentile(after, 90)), 2),
    }
    print(
        f"positions : {len(known)} détails communs, {links} retours au même endroit, écart sur "
        f"les détails de contrôle {np.median(before):.2f} pixel avant, {np.median(after):.2f} "
        f"après, image lue en {1000 * readout:.1f} ms",
        flush=True,
    )
    if np.median(after) >= np.median(before):
        return *same, metrics
    metrics |= {"positions_corrected": True, "readout_ms": round(1000 * readout, 1)}
    fixed_grid = k_grid.copy()
    fixed_grid[[0, 1], [0, 1]] *= fixed_k[[0, 1], [0, 1]] / k[[0, 1], [0, 1]]
    distance = _to_camera(np.linalg.inv(fixed_c2w), used.image, points[used.detail])[:, 2]
    fixed_depth = _fit_distances(depth, used, distance, fixed_k, fixed_grid, settings.reach)
    return fixed_c2w, fixed_k, fixed_depth, fixed_grid, readout, metrics


def _returns(
    c2w: np.ndarray,
    k: np.ndarray,
    size: tuple[int, int],
    depth: np.ndarray,
    k_grid: np.ndarray,
    settings: AlignmentSettings,
) -> list[tuple[int, int]]:
    """Paires d'images éloignées dans le temps qui semblent montrer le même endroit.

    D'après les positions du modèle, donc à peu près : la vue est élargie de moitié.
    """
    count = len(c2w)
    rng = np.random.default_rng(0)
    w2c = np.linalg.inv(c2w)
    common = np.zeros((count, count))
    for i in range(count):
        row, column = np.nonzero(depth[i])
        if not len(row):
            continue
        choice = rng.integers(len(row), size=200)
        row, column = row[choice], column[choice]
        pixel = np.stack([column, row], axis=1) + 0.5
        rays = np.c_[(pixel - k_grid[:2, 2]) / k_grid[[0, 1], [0, 1]], np.ones(len(row))]
        world = rays * depth[i][row, column][:, None] @ c2w[i, :3, :3].T + c2w[i, :3, 3]
        local = np.einsum("nij,pj->npi", w2c[:, :3, :3], world) + w2c[:, None, :3, 3]
        front = local[..., 2] > 1e-6
        seen = local[..., :2] / np.where(front, local[..., 2], 1)[..., None]
        seen = (seen * k[[0, 1], [0, 1]] + k[:2, 2]) / size - 0.5
        common[i] = (front & (np.abs(seen) < 0.75).all(-1)).mean(1)
    common = np.minimum(common, common.T)
    pairs = []
    for i in range(count):
        chosen: list[int] = []
        for j in np.argsort(-common[i]):
            if len(chosen) == settings.returns or common[i, j] < settings.min_common_view:
                break
            if j > i + settings.gaps[-1] and all(abs(j - other) >= 3 for other in chosen):
                chosen.append(int(j))
        pairs += [(i, j) for j in chosen]
    return pairs


def track_details(
    images: list[Path], ratio: float, settings: AlignmentSettings, far: list[tuple[int, int]] = ()
) -> tuple[Sightings, int]:
    """Retrouve les mêmes détails dans plusieurs images. Les distances restent inconnues ici.

    `far` : paires éloignées à essayer. Rend aussi le nombre de celles qui sont confirmées.
    """
    count = len(images)
    near = [(i, i + gap) for gap in settings.gaps for i in range(count - gap)]
    pairs = near + list(far)
    threads = cv2.getNumThreads()
    cv2.setNumThreads(1)  # le parallélisme se fait par image
    try:
        with ThreadPoolExecutor(os.cpu_count() or 1) as pool:
            details = list(pool.map(lambda path: _find_details(path, ratio, settings), images))
            matches = list(
                pool.map(lambda p: _match(details[p[0]], details[p[1]], ratio, settings), pairs)
            )
    finally:
        cv2.setNumThreads(threads)
    minimum = [settings.min_shared] * len(near) + [settings.min_shared_return] * len(far)
    confirmed = [len(match) >= least for match, least in zip(matches, minimum, strict=True)]
    links = sum(confirmed[len(near) :])

    # Chaque correspondance relie deux détails : on numérote les groupes ainsi formés.
    starts = np.cumsum([0] + [len(pixels) for pixels, _ in details])
    parent = list(range(starts[-1]))

    def root(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for (i, j), match, good in zip(pairs, matches, confirmed, strict=True):
        for a, b in (match + [starts[i], starts[j]]).tolist() if good else ():
            parent[root(b)] = root(a)
    groups = np.array([root(x) for x in range(starts[-1])], int)
    image = np.repeat(np.arange(count), np.diff(starts))
    pixel = np.concatenate([pixels for pixels, _ in details])
    order = np.lexsort((image, groups))
    groups, image, pixel = groups[order], image[order], pixel[order]
    everything = Sightings(
        np.unique(groups, return_inverse=True)[1],
        image,
        pixel,
        np.zeros(len(pixel)),
        np.zeros_like(pixel),
    )
    if not len(pixel):
        return everything, 0
    # Deux fois le même détail dans une image : l'une des correspondances est fausse.
    twice = (np.diff(everything.detail) == 0) & (np.diff(image) == 0)
    views = np.bincount(everything.detail)
    views[everything.detail[1:][twice]] = 0
    return everything.pick(views >= settings.min_views), links


def _read_gray(path: Path) -> np.ndarray:
    return cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_GRAYSCALE)


def _find_details(
    path: Path, ratio: float, settings: AlignmentSettings
) -> tuple[np.ndarray, np.ndarray]:
    """Position (N x 2) et signature (N x 128) des détails les plus nets."""
    gray = _read_gray(path)
    if ratio < 1:
        gray = cv2.resize(gray, None, fx=ratio, fy=ratio, interpolation=cv2.INTER_AREA)
    # Sans le dernier réglage, tous les détails sont décalés d'un quart de pixel.
    finder = cv2.SIFT_create(settings.details, 3, 0.02, 10, 1.6, enable_precise_upscale=True)
    points, signature = finder.detectAndCompute(gray, None)
    if not points:  # un mur uni
        return np.zeros((0, 2)), np.zeros((0, 128), np.float32)
    signature = np.sqrt(signature / np.maximum(signature.sum(1, keepdims=True), 1e-9))
    return (np.array([p.pt for p in points]) + 0.5) / ratio, signature.astype(np.float32)


def _match(one: tuple, other: tuple, ratio: float, settings: AlignmentSettings) -> np.ndarray:
    """Paires de détails identiques, confirmées par la géométrie des deux vues."""
    nothing = np.zeros((0, 2), int)
    if min(len(one[0]), len(other[0])) < settings.min_shared:
        return nothing
    likeness = one[1] @ other[1].T
    mutual = likeness.argmax(0)
    rows = np.arange(len(likeness))
    best = likeness.argmax(1)
    top = likeness[rows, best]
    likeness[rows, best] = -1
    second = likeness.max(1)
    angles = np.arccos(np.clip([top, second], -1, 1))
    a = np.flatnonzero((angles[0] < 0.8 * angles[1]) & (mutual[best] == rows))
    b = best[a]
    if len(a) < settings.min_shared:
        return nothing

    def confirmed(method: int) -> np.ndarray | None:
        return cv2.findFundamentalMat(one[0][a], other[0][b], method, 1 / ratio, 0.999, 3000)[1]

    try:
        inside = confirmed(cv2.USAC_MAGSAC)
    except cv2.error:  # erreur d'OpenCV sur de rares paires : la méthode classique les accepte
        inside = confirmed(cv2.FM_RANSAC)
    if inside is None or inside.sum() < settings.min_shared:
        return nothing
    inside = inside.ravel() > 0
    return np.stack([a[inside], b[inside]], axis=1)


def _cells(
    seen: Sightings, k: np.ndarray, k_grid: np.ndarray, shape: tuple[int, int]
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Case de la grille des distances sous chaque détail : dedans ou non, ligne, colonne."""
    rays = (seen.pixel - k[:2, 2]) / k[[0, 1], [0, 1]]
    column, row = np.floor(rays * k_grid[[0, 1], [0, 1]] + k_grid[:2, 2]).astype(int).T
    inside = (row >= 0) & (row < shape[0]) & (column >= 0) & (column < shape[1])
    return inside, row, column


def _with_distances(
    seen: Sightings, depth: np.ndarray, k: np.ndarray, k_grid: np.ndarray
) -> Sightings:
    inside, row, column = _cells(seen, k, k_grid, depth.shape[1:])
    distance = np.zeros(len(seen.detail))
    distance[inside] = depth[seen.image[inside], row[inside], column[inside]]
    return replace(seen, distance=distance)


def _with_stretch(
    seen: Sightings, speed: np.ndarray, size: tuple[int, int], readout: float
) -> Sightings:
    shifts = np.zeros_like(seen.pixel)
    for i in np.flatnonzero(speed.any(axis=(1, 2, 3))):
        rows = np.flatnonzero(seen.image == i)
        if len(rows):
            shifts[rows] = stretch(speed[i], seen.pixel[rows][:, None], size, readout)[:, 0]
    return replace(seen, stretch=shifts)


def _to_camera(w2c: np.ndarray, image: np.ndarray, points: np.ndarray) -> np.ndarray:
    return np.einsum("nij,nj->ni", w2c[image, :3, :3], points) + w2c[image, :3, 3]


def _focal_length(k: np.ndarray) -> float:
    """Une seule focale : les pixels d'un téléphone sont carrés."""
    return float(np.sqrt(k[0, 0] * k[1, 1]))


def _cross(v: np.ndarray) -> np.ndarray:
    """Matrices N x 3 x 3 du produit vectoriel par chaque v."""
    x, y, z = v.T
    zero = np.zeros_like(x)
    return np.stack([zero, -z, y, z, zero, -x, -y, x, zero], axis=1).reshape(-1, 3, 3)


def _rotations(v: np.ndarray) -> np.ndarray:
    angle = np.linalg.norm(v, axis=1)[:, None, None] + 1e-12
    axis = _cross(v / angle[:, 0])
    return np.eye(3) + np.sin(angle) * axis + (1 - np.cos(angle)) * axis @ axis


class _Solver:
    """Moindres carrés robustes sur les caméras, les détails, la focale et la durée de lecture, tous
    ensemble.

    Un écart aberrant compte peu (loi de Cauchy) : une fausse correspondance ne tire pas la caméra.
    Les détails sont éliminés du système, bien plus petit ensuite : six inconnues par image, et deux
    communes à toutes (`lens`) : l'allongement de la focale, en logarithme, et la durée de lecture.
    """

    def __init__(
        self,
        seen: Sightings,
        c2w: np.ndarray,
        k: np.ndarray,
        settings: AlignmentSettings,
        ratio: float,
        model: np.ndarray | None = None,
        readout: float = 0.0,
    ) -> None:
        """`c2w` : positions de départ. `model` : celles du modèle, si elles sont différentes."""
        self.seen, self.settings = seen, settings
        self.focal, self.center, self.k = np.full(2, _focal_length(k)), k[:2, 2], k
        self.lens = np.array([0.0, readout])
        self.lens_trust = 1 / np.array([settings.focal_tolerance, settings.longest_readout_s]) ** 2
        self.tolerance = settings.pixel_tolerance / ratio
        self.w2c = np.linalg.inv(c2w)
        self.starts = np.flatnonzero(np.diff(seen.detail, prepend=-1))
        self.known = seen.distance > 0
        self.safe_distance = np.where(self.known, seen.distance, 1)
        typical = float(np.median(seen.distance[self.known]))
        self.points = self._first_points(c2w, typical)
        # Mouvement d'une image à la suivante, selon le modèle.
        self.step_scale = np.repeat(
            [1 / np.radians(settings.turn_tolerance_deg), 1 / (settings.step_tolerance * typical)],
            3,
        )
        model = c2w if model is None else model
        self.model_steps = np.linalg.inv(model[1:]) @ model[:-1]

    def _first_points(self, c2w: np.ndarray, typical: float) -> np.ndarray:
        """Moyenne des positions que donnent les distances connues. Sans distance connue, on en
        essaie plusieurs et on garde la meilleure."""
        seen = self.seen
        pixel = seen.pixel - self.lens[1] * seen.stretch
        rays = np.c_[(pixel - self.center) / self.focal, np.ones(len(pixel))]
        trust = np.where(self.known, 1, 1e-6)
        points, cost = np.zeros((len(self.starts), 3)), np.full(len(self.starts), np.inf)
        for guess in typical * np.array([0.35, 0.6, 1, 1.7, 3]):
            local = (rays * np.where(self.known, seen.distance, guess)[:, None])[:, :, None]
            world = (c2w[seen.image, :3, :3] @ local)[..., 0] + c2w[seen.image, :3, 3]
            total = np.add.reduceat(world * trust[:, None], self.starts)
            tried = total / np.add.reduceat(trust, self.starts)[:, None]
            tried = self._settle(self.w2c, tried, self.lens, 3)
            new_cost = self._point_costs(self.w2c, tried, self.lens)
            points = np.where((new_cost < cost)[:, None], tried, points)
            cost = np.minimum(cost, new_cost)
        return points

    def _residuals(self, w2c, points, lens):
        """Position dans la caméra, et trois écarts réduits : x, y, distance."""
        local = _to_camera(w2c, self.seen.image, points[self.seen.detail])
        z = np.maximum(local[:, 2], 1e-3)
        pixel = local[:, :2] / z[:, None] * self.focal * np.exp(lens[0]) + self.center
        pixel += lens[1] * self.seen.stretch  # où le capteur, qui lit ligne par ligne, l'a vu
        far = np.log(z / self.safe_distance) / self.settings.distance_tolerance
        gaps = np.c_[(pixel - self.seen.pixel) / self.tolerance, np.where(self.known, far, 0)]
        return local, z, gaps

    def _step_gaps(self, w2c):
        """Écart entre chaque pas corrigé et celui du modèle, et le pas lui-même."""
        steps = w2c[1:] @ np.linalg.inv(w2c[:-1])
        turn = steps[:, :3, :3] @ self.model_steps[:, :3, :3].transpose(0, 2, 1)
        angle = np.stack(
            [turn[:, 2, 1] - turn[:, 1, 2], turn[:, 0, 2] - turn[:, 2, 0],
             turn[:, 1, 0] - turn[:, 0, 1]], axis=1
        ) / 2  # fmt: skip
        return np.c_[angle, steps[:, :3, 3] - self.model_steps[:, :3, 3]] * self.step_scale, steps

    def _cost(self, w2c, points, lens) -> float:
        steps = (self._step_gaps(w2c)[0] ** 2).sum()
        lens_cost = (lens**2 * self.lens_trust).sum()
        return float(self._point_costs(w2c, points, lens).sum() + steps + lens_cost)

    def _point_costs(self, w2c, points, lens) -> np.ndarray:
        gaps = self._residuals(w2c, points, lens)[2]
        cost = np.log1p((gaps[:, :2] ** 2).sum(1)) + np.log1p(gaps[:, 2] ** 2)
        return np.add.reduceat(cost, self.starts)

    def _point_equations(self, w2c, points, lens):
        """Dérivées de chaque observation et équations 3 x 3 de chaque détail."""
        local, z, gaps = self._residuals(w2c, points, lens)
        rows, focal = len(z), self.focal * np.exp(lens[0])
        to_pixel = np.zeros((rows, 3, 3))
        to_pixel[:, 0, 0], to_pixel[:, 1, 1] = (focal / z[:, None] / self.tolerance).T
        to_pixel[:, 0, 2] = -to_pixel[:, 0, 0] * local[:, 0] / z
        to_pixel[:, 1, 2] = -to_pixel[:, 1, 1] * local[:, 1] / z
        to_pixel[:, 2, 2] = np.where(self.known, 1 / z / self.settings.distance_tolerance, 0)
        near = 1 / (1 + (gaps[:, :2] ** 2).sum(1))
        weight = np.stack([near, near, 1 / (1 + gaps[:, 2] ** 2)], axis=1)[:, :, None]
        by_point = to_pixel @ w2c[self.seen.image, :3, :3]
        weighted = (by_point * weight).transpose(0, 2, 1)
        square = np.add.reduceat(weighted @ by_point, self.starts)
        slope = np.add.reduceat((weighted @ gaps[:, :, None])[..., 0], self.starts)
        return local, z, gaps, to_pixel, weight, by_point, square, slope

    @staticmethod
    def _damped_inverse(square, damping):
        diagonal = np.einsum("nii->ni", square)
        return np.linalg.inv(square + (damping * diagonal + 1e-9)[:, :, None] * np.eye(3))

    def _settle(self, w2c, points, lens, rounds: int) -> np.ndarray:
        """Replace les détails sans toucher aux caméras. Un détail ne bouge que s'il y gagne."""
        cost = self._point_costs(w2c, points, lens)
        for _ in range(rounds):
            *_, square, slope = self._point_equations(w2c, points, lens)
            moved = points - np.einsum("nij,nj->ni", self._damped_inverse(square, 1e-3), slope)
            new_cost = self._point_costs(w2c, moved, lens)
            better = new_cost < cost
            points = np.where(better[:, None], moved, points)
            cost = np.where(better, new_cost, cost)
        return points

    def errors(self) -> np.ndarray:
        """Écart de chaque observation, en pixels, caméras figées et détails au mieux."""
        points = self._settle(self.w2c, self.points, self.lens, 10)
        gaps = self._residuals(self.w2c, points, self.lens)[2]
        return np.linalg.norm(gaps[:, :2], axis=1) * self.tolerance

    def run(self, rounds: int) -> tuple[np.ndarray, np.ndarray, float, np.ndarray]:
        """Rend c2w, k, durée de lecture en secondes et position des détails."""
        w2c, points, lens = self.w2c, self.points, self.lens
        count, image, detail = len(w2c), self.seen.image, self.seen.detail
        # Paires d'observations d'un même détail, l'image de gauche avant celle de droite.
        views = np.diff(np.r_[self.starts, len(image)])
        rest = np.repeat(self.starts + views, views) - np.arange(len(image))
        left = np.repeat(np.arange(len(image)), rest)
        right = left + np.arange(len(left)) - np.repeat(np.cumsum(rest) - rest, rest)
        block = image[left] * count + image[right]
        order = np.argsort(block, kind="stable")
        left, right, block = left[order], right[order], block[order]
        edges = np.flatnonzero(np.diff(block, prepend=-1))
        block_row, block_column = np.divmod(block[edges], count)

        damping, growth = 1e-3, 2
        cost = self._cost(w2c, points, lens)
        for _ in range(rounds):
            local, z, gaps, to_pixel, weight, by_point, square, slope = self._point_equations(
                w2c, points, lens
            )
            # Une caméra bouge ainsi : p devient p + rotation x p + translation.
            move = np.concatenate([-_cross(local), np.tile(np.eye(3), (len(z), 1, 1))], axis=2)
            by_camera = to_pixel @ move
            by_lens = np.zeros((len(z), 3, 2))
            by_lens[:, :2, 0] = local[:, :2] * to_pixel[:, [0, 1], [0, 1]]
            by_lens[:, :2, 1] = self.seen.stretch / self.tolerance

            weighted = (by_camera * weight).transpose(0, 2, 1)
            weighted_lens = (by_lens * weight).transpose(0, 2, 1)
            mixed = weighted @ by_point  # caméra-détail
            lens_mixed = np.add.reduceat(weighted_lens @ by_point, self.starts)
            system = np.zeros((count, 6, count, 6))
            border = np.zeros((count, 6, 2))
            gradient = np.zeros((count, 6))
            diagonal = np.zeros((count, 6, 6))
            np.add.at(diagonal, image, weighted @ by_camera)
            np.add.at(border, image, weighted @ by_lens)
            np.add.at(gradient, image, (weighted @ gaps[:, :, None])[..., 0])
            corner = (weighted_lens @ by_lens).sum(0) + np.diag(self.lens_trust)
            lens_gradient = np.einsum("nij,nj->i", weighted_lens, gaps) + lens * self.lens_trust
            self._add_steps(w2c, system, diagonal, gradient)
            # La première caméra ne bouge pas : sinon toute la scène pourrait glisser.
            diagonal[0] += 1e9 * np.eye(6)

            while damping < 1e8:
                inverse = self._damped_inverse(square, damping)
                carried = mixed @ inverse[detail]
                reduced = system.copy()
                spread = np.arange(count)
                reduced[spread, :, spread] += diagonal * (1 + damping * np.eye(6))
                shared = np.add.reduceat(carried[left] @ mixed[right].transpose(0, 2, 1), edges)
                reduced[block_row, :, block_column] -= shared
                off = block_row != block_column
                reduced[block_column[off], :, block_row[off]] -= shared[off].transpose(0, 2, 1)
                side, target = border.copy(), gradient.copy()
                np.add.at(side, image, -carried @ lens_mixed[detail].transpose(0, 2, 1))
                np.add.at(target, image, -np.einsum("nij,nj->ni", carried, slope[detail]))
                side = side.reshape(-1, 2)
                lens_carried = lens_mixed @ inverse
                own = corner * (1 + damping * np.eye(2))
                own -= np.einsum("nij,nkj->ik", lens_carried, lens_mixed)
                last = lens_gradient - np.einsum("nij,nj->i", lens_carried, slope)
                full = np.block([[reduced.reshape(6 * count, -1), side], [side.T, own]])
                answer = -np.linalg.solve(full, np.r_[target.ravel(), last])

                change, new_lens = answer[:-2].reshape(count, 6), lens + answer[-2:]
                pull = np.einsum("nij,ni->nj", mixed, change[image])
                pull = np.add.reduceat(pull, self.starts)
                pull += np.einsum("nij,i->nj", lens_mixed, answer[-2:])
                new_points = points - np.einsum("nij,nj->ni", inverse, slope + pull)
                turn = _rotations(change[:, :3])
                new_w2c = w2c.copy()
                new_w2c[:, :3] = turn @ w2c[:, :3]
                new_w2c[:, :3, 3] += change[:, 3:]
                # Quelques détails partent trop loin et feraient refuser un bon pas des caméras.
                new_points = self._settle(new_w2c, new_points, new_lens, 2)
                new_cost = self._cost(new_w2c, new_points, new_lens)
                if new_cost < cost:
                    break
                damping, growth = damping * growth, growth * 2
            else:
                break  # plus aucun progrès possible
            gain = (cost - new_cost) / cost
            w2c, points, lens, cost = new_w2c, new_points, new_lens, new_cost
            damping, growth = max(damping / 3, 1e-7), 2
            if gain < 2e-3:
                break
        k = self.k.copy()
        k[[0, 1], [0, 1]] = self.focal * np.exp(lens[0])
        return np.linalg.inv(w2c), k, float(lens[1]), points

    def _add_steps(self, w2c, system, diagonal, gradient) -> None:
        """Rappel vers le mouvement du modèle entre deux images successives."""
        gaps, steps = self._step_gaps(w2c)
        after = np.tile(np.eye(6), (len(steps), 1, 1))
        after[:, 3:, :3] = -_cross(steps[:, :3, 3])
        before = np.zeros_like(after)
        before[:, :3, :3] = before[:, 3:, 3:] = -steps[:, :3, :3]
        after *= self.step_scale[:, None]
        before *= self.step_scale[:, None]
        one = np.arange(len(steps))
        crossed = before.transpose(0, 2, 1) @ after
        diagonal[one] += before.transpose(0, 2, 1) @ before
        diagonal[one + 1] += after.transpose(0, 2, 1) @ after
        system[one, :, one + 1] += crossed
        system[one + 1, :, one] += crossed.transpose(0, 2, 1)
        gradient[one] += np.einsum("nij,ni->nj", before, gaps)
        gradient[one + 1] += np.einsum("nij,ni->nj", after, gaps)


def _fit_distances(
    depth: np.ndarray,
    seen: Sightings,
    distance: np.ndarray,
    k: np.ndarray,
    k_grid: np.ndarray,
    reach: float,
) -> np.ndarray:
    """Remet les distances du modèle d'accord avec les positions corrigées, image par image."""
    inside, row, column = _cells(seen, k, k_grid, depth.shape[1:])
    good = inside & (seen.distance > 0) & (distance > 0)
    change = np.log(np.where(good, distance, 1) / np.where(good, seen.distance, 1))
    fixed = depth.copy()
    height, width = depth.shape[1:]
    small = 64 / width
    size = 64, max(1, round(height * small))
    groups = [np.flatnonzero(good & (seen.image == i)) for i in range(len(depth))]
    scales = _steady([float(np.median(change[g])) if len(g) else 0 for g in groups], groups)
    for i, (rows, scale) in enumerate(zip(groups, scales, strict=True)):
        rows = rows[np.abs(change[rows] - scale) < 0.3]
        # Une échelle par image, plus une dérive douce : moyenne des écarts des détails proches.
        cells = np.zeros((2, size[1], size[0]), np.float32)
        place = (
            np.minimum((row[rows] * small).astype(int), size[1] - 1),
            (column[rows] * small).astype(int),
        )
        np.add.at(cells[0], place, change[rows] - scale)
        np.add.at(cells[1], place, 1)
        total, weight = (
            cv2.GaussianBlur(c, (0, 0), reach * 64, borderType=cv2.BORDER_CONSTANT) for c in cells
        )
        # Loin de tout détail, la dérive s'annule : l'équivalent de quelques détails sans écart.
        drift = total / (weight + 5 / (2 * np.pi * (reach * 64) ** 2))
        drift = cv2.resize(drift, (width, height), interpolation=cv2.INTER_LINEAR)
        fixed[i] = depth[i] * np.exp(scale + drift)
    return fixed


def _steady(scales: list[float], groups: list[np.ndarray], doubt: float = 50) -> np.ndarray:
    """Une image qui montre peu de détails suit surtout l'échelle de ses voisines."""
    counts = np.array([len(group) for group in groups], float)
    gap = np.arange(len(counts))[:, None] - np.arange(len(counts))
    near = np.exp(-0.5 * (gap / 2) ** 2) * counts
    around = near @ np.array(scales) / np.maximum(near.sum(1), 1e-9)
    return (counts * scales + doubt * around) / (counts + doubt)
