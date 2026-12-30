"""Correction des positions sur une pièce de synthèse à motifs : les vraies positions sont connues."""

import json

import cv2
import numpy as np
import pytest
from test_reconstruction import HEIGHT, cast, fake_model

from vialo_worker import alignment, poses

SIZE = 300, 400
NOISE = np.random.default_rng(3).random((48, 32, 80, 3))


def paint(points):
    """Motif de blocs flous de 12 cm, accroché aux murs : riche en détails, sans répétition."""
    cell = (points + [2.5, 3, 1.5]) / 0.12
    low = np.floor(cell).astype(int)
    part = np.clip((cell - low - 0.5) * 4 + 0.5, 0, 1)
    color = np.zeros(points.shape)
    for corner in np.ndindex(2, 2, 2):
        weight = np.where(corner, part, 1 - part).prod(-1, keepdims=True)
        x, y, z = np.moveaxis((low + corner) % NOISE.shape[:3], -1, 0)
        color += weight * NOISE[x, y, z]
    return (color * 255).astype(np.uint8)


def photograph(folder, c2ws):
    """Écrit les photos prises de ces positions. Rend K et les vraies distances."""
    (folder / "images").mkdir()
    width, height = SIZE
    k = np.array([[width * 0.9, 0, width / 2], [0, width * 0.9, height / 2], [0, 0, 1.0]])
    u, v = np.meshgrid(np.arange(width) + 0.5, np.arange(height) + 0.5)
    rays = np.stack([(u - k[0, 2]) / k[0, 0], (v - k[1, 2]) / k[1, 1], np.ones_like(u)], -1)
    index, depths = [], []
    for i, c2w in enumerate(c2ws):
        depth, _ = cast(c2w, k, width, height)
        image = paint(c2w[:3, 3] + rays @ c2w[:3, :3].T * depth[..., None])
        name = f"images/{i:05d}.png"
        (folder / name).write_bytes(cv2.imencode(".png", image)[1].tobytes())
        index.append({"file": name, "time_s": i / 4, "width": width, "height": height})
        depths.append(depth)
    (folder / "frames.json").write_text(json.dumps(index))
    return k, np.array(depths, np.float32)


@pytest.fixture(scope="module")
def walk(tmp_path_factory):
    """Une marche avec un virage rapide au milieu. Rend le dossier, les vraies poses et K."""
    c2ws = np.tile(np.eye(4), (16, 1, 1))
    for i, c2w in enumerate(c2ws):
        yaw = np.radians(np.clip(i - 5, 0, 6) * 7.0)
        c2w[:3, :3] = cv2.Rodrigues(np.array([0, yaw, 0]))[0]
        c2w[:3, 3] = [0.05 * np.sin(i), -HEIGHT, i * 0.1]
    folder = tmp_path_factory.mktemp("walk")
    k, _ = photograph(folder, c2ws)
    return folder, c2ws, k


def wrong_turn(c2ws):
    """L'erreur du vrai modèle : la caméra tourne trop peu et se décale, puis garde ce retard."""
    late = np.clip(np.arange(len(c2ws)) - 5, 0, 6) / 6
    wrong = c2ws.copy()
    for pose, share in zip(wrong, late, strict=True):
        pose[:3, :3] = cv2.Rodrigues(np.radians([1.0, -5.0, 1.0]) * share)[0] @ pose[:3, :3]
        pose[:3, 3] += np.array([0.12, 0.03, -0.08]) * share
    return wrong


def pose_errors(found, truth):
    """Plus grands écarts en mètres et en degrés, comptés depuis la première caméra."""
    found, truth = (np.linalg.inv(c[0]) @ c for c in (found, truth))
    turn = np.einsum("nij,nij->n", found[:, :3, :3], truth[:, :3, :3])
    angle = np.degrees(np.arccos(np.clip((turn - 1) / 2, -1, 1)))
    return np.linalg.norm(found[:, :3, 3] - truth[:, :3, 3], axis=1).max(), angle.max()


def estimate(walk, out, c2ws, **settings):
    """Le modèle imité voit les vraies distances, mais se trompe de positions."""
    folder, truth, k = walk
    predict = fake_model(truth, k, *SIZE)
    model = fake_model(c2ws, k, *SIZE)(None)
    options = poses.PoseSettings(points=5000, **settings)
    out.mkdir()
    raw = {**predict(None), "c2w": model["c2w"]}
    metrics = poses.estimate(folder, out, options, HEIGHT, lambda images: raw)
    return metrics, np.load(out / "scene.npz")


def test_a_wrong_turn_is_corrected(walk, tmp_path):
    _, truth, k = walk
    wrong = wrong_turn(truth)
    assert pose_errors(wrong, truth)[0] > 0.1
    metrics, scene = estimate(walk, tmp_path / "p", wrong)
    assert metrics["positions_corrected"] is True
    assert metrics["position_error_px"] < 0.3 < metrics["position_error_px_before"]
    metres, degrees = pose_errors(scene["c2w"], truth)
    assert metres < 0.02
    assert degrees < 0.3
    assert np.allclose(scene["k"], k, rtol=0.01)


def test_right_positions_stay_right(walk, tmp_path):
    _, truth, _ = walk
    _, scene = estimate(walk, tmp_path / "p", truth)
    metres, degrees = pose_errors(scene["c2w"], truth)
    assert metres < 0.02
    assert degrees < 0.3


def test_a_useless_correction_is_refused(walk, tmp_path, monkeypatch):
    _, truth, _ = walk
    # Un calcul qui échoue : il rend des caméras au hasard.
    solve = alignment._Solver.run

    def fail(self, rounds):
        w2c, focal, points = solve(self, 1)
        w2c[:, :3, 3] += np.random.default_rng(0).normal(0, 0.5, (len(w2c), 3))
        return w2c, focal, points

    monkeypatch.setattr(alignment._Solver, "run", fail)
    metrics, scene = estimate(walk, tmp_path / "p", truth)
    assert metrics["positions_corrected"] is False
    assert pose_errors(scene["c2w"], truth)[0] < 0.005


def test_distances_follow_the_corrected_positions():
    """Une échelle fausse et une pente dans chaque carte, vues par quelques détails seulement."""
    rng = np.random.default_rng(0)
    k = np.array([[200.0, 0, 100], [0, 200.0, 100], [0, 0, 1]])
    truth = np.full((2, 200, 200), 3.0, np.float32)
    slope = np.linspace(-0.1, 0.1, 200, dtype=np.float32)
    model = truth * np.exp(0.2 + slope)
    model[:, :20] = 0
    pixel = rng.uniform(0, 200, (600, 2))
    image = np.repeat([0, 1], 300)
    row, column = np.floor(pixel).astype(int)[:, ::-1].T
    seen = alignment.Sightings(np.arange(600), image, pixel, model[image, row, column])
    solved = np.full(600, 3.0)
    solved[:20] = 9.0  # quelques détails mal placés
    fixed = alignment._fit_distances(model, seen, solved, k, k, 0.2)
    assert (fixed[:, :20] == 0).all()
    assert np.median(np.abs(fixed[:, 20:] / 3 - 1)) < 0.03
    assert np.abs(fixed[:, 20:] / 3 - 1).max() < 0.1


def test_the_end_of_a_full_turn_meets_its_start(tmp_path):
    """Un tour sur soi-même, téléphone à bout de bras. Le modèle tourne 4 % trop peu."""
    count, per_turn = 27, 22
    truth, wrong = np.tile(np.eye(4), (2, count, 1, 1))
    for yaw, c2ws in ((1.0, truth), (0.96, wrong)):
        for i, c2w in enumerate(c2ws):
            angle = 2 * np.pi * yaw * i / per_turn
            c2w[:3, :3] = cv2.Rodrigues(np.array([0, angle, 0]))[0]
            c2w[:3, 3] = c2w[:3, :3] @ [0, 0, 0.35] + [0, -HEIGHT, 2]
    k, depth = photograph(tmp_path, truth)
    images = sorted((tmp_path / "images").iterdir())
    # Deux images prises dans la même direction, à un tour d'écart.
    ends = [0, per_turn]
    assert pose_errors(wrong[ends], truth[ends])[1] > 14
    settings = alignment.AlignmentSettings()
    fixed, *_, metrics = alignment.refine(images, wrong, k, depth, k, settings)
    assert metrics["returns"] >= 3
    # Sans ces retours, la fin du tour reste à 9 cm et 0,3 degré de sa place.
    metres, degrees = pose_errors(fixed[ends], truth[ends])
    assert metres < 0.01
    assert degrees < 0.1
