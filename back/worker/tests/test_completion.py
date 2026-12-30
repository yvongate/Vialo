"""Distances complétées, sur une pièce dont la géométrie exacte est connue."""

import json
import logging
import sys
import types
import warnings

import cv2
import numpy as np
import pytest
import torch
from test_reconstruction import WALLS, cast

from vialo_worker import cli, completion, deblur, depth, depth_model, frames, poses, splats
from vialo_worker.quiet import quiet

COUNT, SIZE = 12, (180, 320)
GRID_W, GRID_H, FULL_H, TOP = 112, 112, 196, 42  # comme le modèle de position, en plus petit
K = np.array([[162.0, 0, 90], [0, 162, 160], [0, 0, 1]])
K_FULL = np.diag([GRID_W / SIZE[0], FULL_H / SIZE[1], 1]) @ K
SETTINGS = completion.CompletionSettings()


@pytest.fixture(scope="module")
def room():
    """Poses, distances exactes, et ce que chaque modèle en voit."""
    c2w = np.tile(np.eye(4), (COUNT, 1, 1))
    c2w[:, 0, 3] = 0.05 * np.sin(np.arange(COUNT) / 2)
    c2w[:, 1, 3], c2w[:, 2, 3] = -1.5, np.arange(COUNT) * 0.1
    exact = np.stack([cast(c, K_FULL, GRID_W, FULL_H)[0] for c in c2w]).astype(np.float32)
    rng = np.random.default_rng(0)
    known = np.where(rng.random(exact.shape) < 0.7, exact, 0)
    known[:, :TOP] = known[:, TOP + GRID_H :] = 0
    known[:, :, :30] = 0
    # Le second modèle : échelle propre à chaque image, et dérive douce de 10 % d'un bord à l'autre.
    drift = 1 + 0.1 * np.linspace(-0.5, 0.5, FULL_H)[:, None]
    guesses = exact * drift * rng.uniform(2, 3, (COUNT, 1, 1))
    guesses = np.stack([cv2.resize(g, (60, 105), interpolation=cv2.INTER_AREA) for g in guesses])
    return c2w, exact, known.astype(np.float32), guesses.astype(np.float32)


def test_the_whole_image_gets_metric_distances(room, tmp_path):
    c2w, exact, known, guesses = room
    for name in ("f", "p", "d"):
        (tmp_path / name).mkdir()
    index = [{"file": f"{i}.png", "width": SIZE[0], "height": SIZE[1]} for i in range(COUNT)]
    (tmp_path / "f" / "frames.json").write_text(json.dumps(index))
    for item, camera in zip(index, c2w, strict=True):
        image = cv2.cvtColor(cast(camera, K, *SIZE)[1], cv2.COLOR_RGB2BGR)
        (tmp_path / "f" / item["file"]).write_bytes(cv2.imencode(".png", image)[1].tobytes())
    k_grid = K_FULL.copy()
    k_grid[1, 2] -= TOP
    depth.save(tmp_path / "p" / depth.FILE, known[:, TOP : TOP + GRID_H], k_grid)
    old = {"points": np.zeros((5000, 3), np.float32), "colors": np.zeros((5000, 3), np.uint8)}
    np.savez(tmp_path / "p" / "scene.npz", c2w=c2w, k=K, **old)

    folders = tmp_path / "f", tmp_path / "p", tmp_path / "d"
    metrics = completion.complete(*folders, SETTINGS, lambda images: guesses)
    assert metrics["aligned_images"] == COUNT
    assert metrics["guided_image_share_before"] < 0.35
    assert metrics["guided_image_share"] > 0.75
    guide = depth.DepthGuide.load(tmp_path / "d" / depth.FILE, torch.from_numpy(K).float(), SIZE)
    done = guide.depth.float().numpy()
    added = (done > 0) & (known == 0)
    assert np.percentile(np.abs(done / exact - 1)[added], 95) < 0.05
    # Placées au bon endroit de la photo, haut et bas compris.
    surface = torch.from_numpy(cast(c2w[5], K, *SIZE)[0]).float()
    assert guide.gap(5, surface, torch.ones_like(surface)) < 0.02
    assert cv2.imread(str(tmp_path / "d" / completion.PREVIEW)).shape[1] == 3 * 240

    # Les zones ajoutées ont leurs points de départ, posés sur les murs et de la bonne couleur.
    scene = np.load(tmp_path / "d" / "scene.npz")
    assert np.array_equal(scene["c2w"], c2w) and np.array_equal(scene["k"], K)
    assert not scene["points"][:5000].any()
    points, colors = scene["points"][5000:], scene["colors"][5000:].astype(int)
    assert len(points) == metrics["added_points"]
    expected = 5000 * added.sum() / (known > 0).sum()
    assert abs(len(points) / expected - 1) < 0.01
    walls = np.min([np.abs(points[:, axis] - place) for axis, place in WALLS], axis=0)
    assert np.percentile(walls, 95) < 0.15
    truth = 0.5 + 0.25 * np.sin(points * [3, 4, 5])
    truth += 0.2 * np.sin(points[:, [2, 0, 1]] * [2, 5, 3])
    assert np.median(np.abs(colors - truth * 255)) < 8


def test_unconfirmed_and_contradicted_distances_are_dropped(room):
    c2w, exact, known, guesses = room
    guesses, known = guesses.copy(), known.copy()
    guesses[5, 2:16, 20:40] *= 0.5  # objet inventé dans une seule image, là où l'on ne savait rien
    known[7, 90:110, 50:80] = 2 * exact[7, 90:110, 50:80]  # les deux modèles se contredisent
    done, metrics = completion.fuse(known, guesses, c2w, K_FULL, SETTINGS)
    assert (done[5, 6:28, 40:72] == 0).mean() > 0.95
    assert (done[4, 6:28, 40:72] > 0).mean() > 0.6  # les autres images n'en souffrent pas
    assert (done[7, 92:108, 52:78] == 0).all()
    assert 0 < metrics["contradicted_share"] < 0.01


@pytest.mark.parametrize("fault", ["hasard", "ciel"])
def test_a_useless_guess_leaves_the_known_distances_alone(room, fault):
    c2w, _, known, guesses = room
    noise = np.random.default_rng(1).uniform(0.05, 9, guesses.shape).astype(np.float32)
    useless = noise if fault == "hasard" else np.zeros_like(guesses)
    done, metrics = completion.fuse(known, useless, c2w, K_FULL, SETTINGS)
    assert metrics["aligned_images"] == 0
    assert np.array_equal(done, known)


def test_edges_of_objects_are_not_trusted():
    wall = np.full((40, 40), 3.0, np.float32)
    wall[:, 20:] = 2
    blurred = cv2.blur(wall, (5, 1))
    sharp = completion._steps(blurred) < SETTINGS.max_step
    assert not sharp[:, 18:22].any()
    assert sharp[:, :16].all() and sharp[:, 24:].all()


@pytest.mark.parametrize("unstable", [False, True], ids=["normal", "calcul instable"])
def test_model_output_becomes_one_map_per_image(tmp_path, monkeypatch, unstable):
    class Network(torch.nn.Module):
        def __init__(self, width):
            super().__init__()
            assert width == 8
            self.encoder = torch.nn.Module()
            self.encoder.cls_token = torch.nn.Parameter(torch.zeros(1, 1, width))

        def infer_video(self, frames, window, overlap):
            assert (window, overlap) == (16, 4)
            for frame in frames:
                assert frame.shape == (3, 960, 544)
                inverse = torch.full((960, 544), 0.4)
                inverse[:100] = 0  # le ciel, infiniment loin
                inverse[500, 200] = float("nan") if unstable else 0.4
                yield {"inverse_depth": inverse}

    engine = types.ModuleType("engine")
    engine.build_network = Network
    monkeypatch.setitem(sys.modules, "vialo_worker._depth_engine", engine)
    reader = types.ModuleType("safetensors.torch")
    reader.load_file = lambda path, device: {"encoder.cls_token": torch.zeros(1, 1, 8)}
    monkeypatch.setitem(sys.modules, "safetensors", types.ModuleType("safetensors"))
    monkeypatch.setitem(sys.modules, "safetensors.torch", reader)
    image = np.full((1920, 1072, 3), 124, np.uint8)
    (tmp_path / "a.jpg").write_bytes(cv2.imencode(".jpg", image)[1].tobytes())
    assert abs(depth_model.prepare(tmp_path / "a.jpg")).max() < 0.4  # gris moyen : près de zéro
    files = [tmp_path / "a.jpg"] * 2
    if unstable:
        with pytest.raises(RuntimeError, match="n'a pas pu lire"):
            depth_model.predict(files, tmp_path / "poids", "cpu")
        return
    maps = depth_model.predict(files, tmp_path / "poids", "cpu")
    assert maps.shape == (2, 960, 544)
    assert (maps[:, :100] == 0).all() and np.allclose(maps[:, 100:], 2.5)


def test_worker_trains_with_the_completed_distances(tmp_path, monkeypatch):
    (tmp_path / "in").mkdir()
    (tmp_path / "in" / "video.mp4").write_bytes(b"video")
    capture = {"schema_version": 1, "capture_id": "00000000-0000-4000-8000-000000000000"}
    (tmp_path / "in" / "capture.json").write_text(json.dumps(capture))
    monkeypatch.setattr(cli, "require_gpu", lambda checkpoint: tmp_path / "pose.pt")

    def sharpen(video, images, out, settings):
        (out / deblur.PREVIEW).write_bytes(b"image")
        return {}

    monkeypatch.setattr(frames, "extract", lambda *args: {})
    monkeypatch.setattr(deblur, "sharpen", sharpen)
    monkeypatch.setattr(poses, "estimate", lambda *args: {})
    used = []

    def complete(images, cameras, out, settings, predict):
        (out / completion.PREVIEW).write_bytes(b"image")
        return {}

    def train(images, cameras, out, settings, progress):
        used.append(cameras.name)
        return {"psnr_holdout_aligned": 30}

    monkeypatch.setattr(completion, "complete", complete)
    monkeypatch.setattr(splats, "train", train)
    weights = tmp_path / "poids.safetensors"
    folders = tmp_path / "in", tmp_path / "out", tmp_path / "work"
    missing = cli.run(*folders, until="splats", depth_checkpoint=weights)
    assert (missing.code, used) == ("invalid_input", [])
    weights.write_bytes(b"poids")
    report = cli.run(*folders, until="splats", depth_checkpoint=weights)
    names = [stage.name for stage in report.stages]
    assert names == ["frames", "deblur", "poses", "depth", "splats"]
    assert (tmp_path / "out" / completion.PREVIEW).exists()
    assert (tmp_path / "out" / deblur.PREVIEW).exists()
    cli.run(*folders, until="splats")
    assert used == ["depth", "poses"]


def test_outside_packages_stay_quiet_but_errors_do_not(capsys):
    with warnings.catch_warnings(record=True) as heard:
        warnings.simplefilter("always")
        with quiet():
            print("bavardage")
            warnings.warn("ancien appel", UserWarning, stacklevel=1)
            logging.getLogger("paquet").warning("détail")
    assert not heard
    assert capsys.readouterr() == ("", "")
    print("reprise")
    assert capsys.readouterr().out == "reprise\n"
    with pytest.raises(ValueError, match="panne"), quiet():
        raise ValueError("panne")
    assert logging.getLogger("paquet").isEnabledFor(logging.WARNING)
