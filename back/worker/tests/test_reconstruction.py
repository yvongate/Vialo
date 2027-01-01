"""Étapes 3D sur une pièce de synthèse, sans GPU ni modèle : la géométrie exacte est connue."""

import gzip
import itertools
import json
import shutil
import struct
from pathlib import Path

import av
import cv2
import numpy as np
import pytest
import torch

from vialo_worker import cli, deblur, export, frames, poses, splats
from vialo_worker.contracts import Capture, Manifest, Rejected
from vialo_worker.coords import FLIP
from vialo_worker.depth import DepthGuide
from vialo_worker.geometry import floor_distance

HEIGHT = 1.5
SMALL = (24, 32)
torch.set_num_threads(1)  # les tests tournent déjà en parallèle
# Pièce en repère OpenCV (Y vers le bas), sol à Y = 0 : (axe, position).
WALLS = [(1, 0.0), (1, -2.6), (0, -2.0), (0, 2.0), (2, 7.0), (2, -1.0)]


def cast(c2w, k, width, height):
    """Profondeur et couleur exactes de la pièce, vues par une caméra."""
    u, v = np.meshgrid(np.arange(width) + 0.5, np.arange(height) + 0.5)
    rays = np.stack([(u - k[0, 2]) / k[0, 0], (v - k[1, 2]) / k[1, 1], np.ones_like(u)], -1)
    directions = rays @ c2w[:3, :3].T
    depth = np.full(u.shape, np.inf)
    for axis, position in WALLS:
        with np.errstate(divide="ignore", invalid="ignore"):
            t = (position - c2w[axis, 3]) / directions[..., axis]
        depth = np.where((t > 1e-6) & (t < depth), t, depth)
    p = c2w[:3, 3] + directions * depth[..., None]
    color = 0.5 + 0.25 * np.sin(p * [3, 4, 5]) + 0.2 * np.sin(p[..., [2, 0, 1]] * [2, 5, 3])
    return depth, (np.clip(color, 0, 1) * 255).astype(np.uint8)


def room(folder, count, width, height, step=0.1):
    """Marche en avant avec un léger balancement. Rend les poses et K exacts."""
    (folder / "images").mkdir(parents=True)
    k = np.array([[width * 0.9, 0, width / 2], [0, width * 0.9, height / 2], [0, 0, 1.0]])
    c2ws, index = [], []
    for i in range(count):
        yaw = 0.05 * np.sin(i)
        c2w = np.eye(4)
        c2w[:3, :3] = [[np.cos(yaw), 0, np.sin(yaw)], [0, 1, 0], [-np.sin(yaw), 0, np.cos(yaw)]]
        c2w[:3, 3] = [0.05 * np.sin(i / 2), -HEIGHT, i * step]
        _, image = cast(c2w, k, width, height)
        name = f"images/{i:05d}.png"
        data = cv2.imencode(".png", cv2.cvtColor(image, cv2.COLOR_RGB2BGR))[1]
        (folder / name).write_bytes(data.tobytes())
        index.append({"file": name, "time_s": i / 4, "width": width, "height": height})
        c2ws.append(c2w)
    (folder / "frames.json").write_text(json.dumps(index))
    return np.array(c2ws), k


def fake_model(c2ws, k, width, height, scale=0.37):
    """Imite le modèle de position : grille coupée, échelle arbitraire, monde incliné."""
    grid_h = min(518, round(height * 518 / width / 14) * 14)
    resized_h = round(height * 518 / width / 14) * 14
    zoom = np.diag([518 / width, resized_h / height, 1])
    k_grid = zoom @ k
    k_grid[1, 2] -= (resized_h - grid_h) / 2
    tilt = cv2.Rodrigues(np.array([0.3, 0.8, -0.2]))[0]

    def predict(images):
        depth = np.stack([cast(c, k_grid, 518, grid_h)[0] for c in c2ws]).astype(np.float32)
        moved = c2ws[:, :3].copy()
        moved[:, :, :3] = tilt @ c2ws[:, :3, :3]
        moved[:, :, 3] = (c2ws[:, :3, 3] @ tilt.T + [3, -2, 1]) * scale
        return {
            "c2w": moved,
            "k": np.tile(k_grid, (len(c2ws), 1, 1)),
            "depth": depth * scale,
            "confidence": np.ones_like(depth),
        }

    return predict


@pytest.mark.parametrize("size", [(180, 320), (320, 180)], ids=["portrait", "paysage"])
def test_poses_recover_the_metric_room(tmp_path, size):
    truth, k = room(tmp_path / "f", 12, *size)
    (tmp_path / "p").mkdir()
    settings = poses.PoseSettings(points=20_000)
    metrics = poses.estimate(
        tmp_path / "f", tmp_path / "p", settings, HEIGHT, fake_model(truth, k, *size)
    )
    scene = np.load(tmp_path / "p" / "scene.npz")
    assert metrics["floor_found"] is True
    assert np.allclose(scene["k"], k, atol=1e-6)
    assert np.allclose(scene["c2w"][:, 1, 3], -HEIGHT, atol=0.03)
    expected = truth[:, :3, 3] - truth[0, :3, 3]
    assert np.abs(scene["c2w"][:, :3, 3] - scene["c2w"][0, :3, 3] - expected).max() < 0.05
    # Chaque point du nuage doit toucher un mur, le sol ou le plafond.
    points = scene["points"] + [truth[0, 0, 3], 0, truth[0, 2, 3]]
    distance = np.min([np.abs(points[:, a] - p) for a, p in WALLS], axis=0)
    assert np.percentile(distance, 99) < 0.06
    # Les distances gardées pour l'entraînement collent à la pièce, même si l'image est coupée.
    guide = DepthGuide.load(tmp_path / "p" / "depth.npz", torch.from_numpy(k).float(), size)
    assert (guide.depth > 0).float().mean() > 0.5
    exact = torch.from_numpy(cast(truth[5], k, *size)[0]).float()
    assert guide.gap(5, exact, torch.ones_like(exact)) < 0.02
    assert guide.loss(5, exact, torch.ones_like(exact)) < 0.03


def test_poses_reject_a_camera_that_only_turns(tmp_path):
    truth, k = room(tmp_path / "f", 12, 320, 180, step=0)
    truth[:, 0, 3] = 0
    (tmp_path / "p").mkdir()
    with pytest.raises(Rejected) as error:
        poses.estimate(
            tmp_path / "f",
            tmp_path / "p",
            poses.PoseSettings(),
            HEIGHT,
            fake_model(truth, k, 320, 180),
        )
    assert error.value.code == "no_motion"


def test_floor_is_found_below_a_table():
    rng = np.random.default_rng(0)
    table, floor = rng.normal(0.75, 0.01, 4000), rng.normal(1.5, 0.01, 3000)
    noise = rng.uniform(0, 2.5, 300)
    below = np.concatenate([table, floor, noise])
    distance, found = floor_distance(below, np.ones(len(below), bool))
    assert found
    assert abs(distance - 1.5) < 0.03


def small_rasterizer(params, viewmat, k, width, height, sh_degree):
    """Rendu de splats exact mais lent, en PyTorch pur, avec les conventions du moteur de rendu GPU."""
    q = torch.nn.functional.normalize(params["quats"], dim=1)
    w, x, y, z = q.unbind(1)
    rotation = torch.stack([
        1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
        2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
        2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
    ], 1).view(-1, 3, 3)  # fmt: skip
    root = viewmat[:3, :3] @ rotation * torch.exp(params["scales"])[:, None, :]
    local = params["means"] @ viewmat[:3, :3].T + viewmat[:3, 3]
    keep = torch.nonzero(local[:, 2] > 0.2)[:, 0]
    keep = keep[torch.argsort(local[keep, 2])]
    local, root = local[keep], root[keep]
    px, py, pz = local.unbind(1)
    zero = torch.zeros_like(pz)
    jacobian = torch.stack([
        k[0, 0] / pz, zero, -k[0, 0] * px / pz**2, zero, k[1, 1] / pz, -k[1, 1] * py / pz**2,
    ], 1).view(-1, 2, 3)  # fmt: skip
    half = jacobian @ root
    xx = (half[:, 0] ** 2).sum(1) + 0.3
    yy = (half[:, 1] ** 2).sum(1) + 0.3
    xy = (half[:, 0] * half[:, 1]).sum(1)
    v, u = torch.meshgrid(torch.arange(height) + 0.5, torch.arange(width) + 0.5, indexing="ij")
    dx = u.reshape(-1, 1) - (k[0, 0] * px / pz + k[0, 2])
    dy = v.reshape(-1, 1) - (k[1, 1] * py / pz + k[1, 2])
    weight = torch.exp(-0.5 * (yy * dx**2 - 2 * xy * dx * dy + xx * dy**2) / (xx * yy - xy**2))
    alpha = weight * torch.sigmoid(params["opacities"][keep])
    through = torch.cumprod(torch.cat([torch.ones(len(alpha), 1), 1 - alpha], 1), 1)[:, :-1]
    camera = -viewmat[:3, :3].T @ viewmat[:3, 3]
    towards = torch.nn.functional.normalize(params["means"][keep] - camera, dim=1)
    color = 0.5 + splats.SH_C0 * params["sh0"][keep, 0]
    if sh_degree > 0:
        basis = 0.4886025 * torch.stack([-towards[:, 1], towards[:, 2], -towards[:, 0]], 1)
        color = color + torch.einsum("nk,nkc->nc", basis, params["shN"][keep])
    image = (alpha * through) @ color.clamp_min(0)
    visible = torch.zeros(len(params["means"]), dtype=torch.bool)
    visible[keep] = True
    maps = {
        "depth": ((alpha * through) @ pz).view(height, width),
        "alpha": (alpha * through).sum(1).view(height, width),
    }
    return image.view(height, width, 3), {**maps, "visible": visible}


@pytest.fixture(scope="module")
def trained(tmp_path_factory):
    folder = tmp_path_factory.mktemp("trained")
    size = SMALL
    truth, k = room(folder / "f", 16, *size)
    for name in ("p", "s"):
        (folder / name).mkdir()
    pose_settings = poses.PoseSettings(points=1100)
    poses.estimate(folder / "f", folder / "p", pose_settings, HEIGHT, fake_model(truth, k, *size))
    results = {}
    for iterations in (1, 80):
        out = folder / f"s{iterations}"
        out.mkdir()
        settings = splats.SplatSettings(iterations=iterations, pose_start=40, align_steps=10)
        results[iterations] = splats.train(
            folder / "f", folder / "p", out, settings, small_rasterizer, "cpu", use_mcmc=False
        )
    return folder, results


def test_training_improves_unseen_views(trained):
    folder, results = trained
    assert results[80]["psnr_holdout_raw"] > results[1]["psnr_holdout_raw"] + 2
    assert results[80]["psnr_holdout_aligned"] > 16
    assert len(list((folder / "s80" / "previews").glob("*.jpg"))) == 2


def test_distances_take_part_in_the_training(trained, tmp_path, monkeypatch):
    folder, _ = trained
    monkeypatch.setattr(DepthGuide, "loss", lambda *args: torch.tensor(float("nan")))

    def train(name, weight):
        (tmp_path / name).mkdir()
        settings = splats.SplatSettings(iterations=2, align_steps=1, depth_weight=weight)
        args = (folder / "f", folder / "p", tmp_path / name, settings, small_rasterizer)
        return splats.train(*args, "cpu", use_mcmc=False)

    with pytest.raises(RuntimeError, match="instable"):
        train("guided", 1.0)
    assert 0 < train("free", 0.0)["depth_gap_percent"] < 100


def test_edges_that_were_never_filmed_are_not_measured(tmp_path):
    """Le bord d'une image redressée n'a pas été filmé : un rendu juste n'y perd rien."""
    width, height = 40, 30
    scene = torch.rand(height, width, 3, generator=torch.Generator().manual_seed(0))
    photo = (scene * 255).round().byte()
    photo[:, :3] = 255 - photo[:, :3]
    flat = torch.ones(height, width)
    guide = DepthGuide(torch.ones(1, 4, 4), torch.zeros(4, 4, 2))

    def score(item):
        metrics = splats.evaluate(
            {}, photo[None], [item], [0], torch.eye(4)[None], torch.eye(3),
            splats.SplatSettings(align_steps=0),
            lambda *args: (scene, {"depth": flat, "alpha": flat}),
            guide, tmp_path / f"previews{len(item)}",
        )  # fmt: skip
        return metrics["psnr_holdout_raw"], metrics["psnr_holdout_aligned"]

    assert min(score({"filmed": [3, 0, width, height]})) > 50
    assert max(score({})) < 25


def test_edges_that_were_never_filmed_are_ignored(trained, tmp_path):
    """Ce qui est écrit sur un bord que le capteur n'a pas filmé ne change rien à la scène."""
    folder, _ = trained
    results = []
    for color in (0, 255):
        straight, out = tmp_path / f"f{color}", tmp_path / f"s{color}"
        shutil.copytree(folder / "f", straight)
        out.mkdir()
        index = json.loads((straight / "frames.json").read_text())
        for item in index:
            image = cv2.imread(str(straight / item["file"]))
            image[:, :3] = color
            cv2.imwrite(str(straight / item["file"]), image)
            item["filmed"] = [3, 0, item["width"], item["height"]]
        (straight / "frames.json").write_text(json.dumps(index))
        settings = splats.SplatSettings(iterations=2, align_steps=1)
        args = straight, folder / "p", out, settings, small_rasterizer, "cpu"
        results.append(splats.train(*args, use_mcmc=False))
    assert results[0] == results[1]


def test_images_added_in_turns_train_but_are_never_measured(trained, tmp_path):
    folder, _ = trained
    (tmp_path / "f").mkdir()
    (tmp_path / "s").mkdir()
    index = json.loads((folder / "f" / "frames.json").read_text())
    for i, item in enumerate(index):
        item["file"] = str(folder / "f" / item["file"])
        item["extra"] = i in (2, 4)  # l'image 4 serait mesurée sans cette marque
    (tmp_path / "f" / "frames.json").write_text(json.dumps(index))
    settings = splats.SplatSettings(iterations=1, align_steps=1)
    args = tmp_path / "f", folder / "p", tmp_path / "s", settings, small_rasterizer, "cpu"
    assert splats.train(*args, use_mcmc=False)["holdout_images"] == 2
    training = torch.load(tmp_path / "s" / "splats.pt", weights_only=True)["training"]
    assert sorted(set(range(16)) - set(training)) == [6, 14]


def test_interrupted_training_resumes_from_its_last_save(trained, tmp_path):
    folder, results = trained
    settings = splats.SplatSettings(iterations=80, pose_start=40, align_steps=10)
    steps = []

    def train(name, key, stop_at=None):
        steps.clear()

        def rasterize(*args):
            steps.append(1)
            if len(steps) == stop_at:
                raise KeyboardInterrupt
            return small_rasterizer(*args)

        (tmp_path / name).mkdir()
        progress = splats.Progress(tmp_path / "entrainement.pt", key, every=30)
        return splats.train(
            folder / "f", folder / "p", tmp_path / name, settings, rasterize, "cpu", False, progress
        )

    with pytest.raises(KeyboardInterrupt):
        train("cut", "a", stop_at=70)
    saved = torch.load(tmp_path / "entrainement.pt", weights_only=True)
    assert saved["step"] == 60
    assert saved["tensors"]["exposures"].abs().max() > 0
    resumed = train("resumed", "a")
    assert len(steps) < 80  # 20 itérations restantes et la mesure finale, pas tout l'entraînement
    assert resumed["psnr_holdout_aligned"] > results[80]["psnr_holdout_aligned"] - 1

    assert splats.Progress(tmp_path / "entrainement.pt", "b").load("cpu") is None
    (tmp_path / "entrainement.pt").write_bytes(b"coupe en plein milieu")
    assert splats.Progress(tmp_path / "entrainement.pt", "a").load("cpu") is None


def test_collapsing_training_keeps_its_best_version(trained, tmp_path, monkeypatch):
    folder, _ = trained
    monkeypatch.setattr(splats, "CHECK_EVERY", 20)
    calls = []

    def rasterize(params, *args):
        calls.append(1)
        if len(calls) == 45:  # la vraie panne : presque tous les splats deviennent transparents
            params["opacities"].data[:] = -9
        return small_rasterizer(params, *args)

    settings = splats.SplatSettings(iterations=80, pose_start=40, align_steps=2)
    metrics = splats.train(
        folder / "f", folder / "p", tmp_path, settings, rasterize, "cpu", use_mcmc=False
    )
    assert metrics["collapsed"] is True
    assert metrics["best_iteration"] == 20
    assert metrics["visible_splats"] > 500


def test_worker_refuses_a_bad_scene(tmp_path, monkeypatch):
    (tmp_path / "in").mkdir()
    (tmp_path / "in" / "video.mp4").write_bytes(b"video")
    (tmp_path / "in" / "capture.json").write_text(
        json.dumps({"schema_version": 1, "capture_id": "00000000-0000-4000-8000-000000000000"})
    )
    monkeypatch.setattr(cli, "require_gpu", lambda checkpoint: tmp_path / "pose.pt")
    monkeypatch.setattr(frames, "extract", lambda *args: {})
    monkeypatch.setattr(deblur, "sharpen", lambda *args: {})
    monkeypatch.setattr(poses, "estimate", lambda *args: {})
    used = []

    def train(images, cameras, out, settings, **kw):
        used.append((images.name, settings.iterations, settings.depth_weight))
        return {"psnr_holdout_aligned": 13.4}

    monkeypatch.setattr(splats, "train", train)
    folders = tmp_path / "in", tmp_path / "out", tmp_path / "work"
    report = cli.run(*folders, quality="max")
    cli.run(*folders, quality="max", depth_weight=0, deblurring=False)
    assert used == [("deblur", 30_000, 1.0), ("frames", 30_000, 0)]
    assert (report.status, report.code) == ("rejected", "low_quality")
    assert not (tmp_path / "out" / "manifest.json").exists()


def test_straightened_images_replace_the_others(tmp_path, monkeypatch):
    (tmp_path / "in").mkdir()
    (tmp_path / "in" / "video.mp4").write_bytes(b"video")
    (tmp_path / "in" / "capture.json").write_text(
        json.dumps({"schema_version": 1, "capture_id": "00000000-0000-4000-8000-000000000000"})
    )
    monkeypatch.setattr(cli, "require_gpu", lambda checkpoint: tmp_path / "pose.pt")
    monkeypatch.setattr(frames, "extract", lambda *args: {})
    monkeypatch.setattr(deblur, "sharpen", lambda *args: {})
    used = []
    monkeypatch.setattr(splats, "train", lambda images, *args, **kw: used.append(images.name) or {})
    for straightened in (False, True):

        def estimate(images, out, *args, straightened=straightened):
            if straightened:
                (out / "frames.json").write_text("[]")
            return {}

        monkeypatch.setattr(poses, "estimate", estimate)
        cli.run(tmp_path / "in", tmp_path / "out", tmp_path / f"work{straightened}")
    assert used == ["deblur", "poses"]


def test_result_replaces_the_previous_one_without_deleting_it(tmp_path, monkeypatch):
    exported, trained, output = (tmp_path / name for name in ("exported", "trained", "out"))
    for folder in (exported, trained / "previews", output):
        folder.mkdir(parents=True)
    point = {"time_s": 0, "position": (0, 1.5, 0), "quaternion_xyzw": (0, 0, 0, 1)}
    view = {"path": [point, point], "horizontal_fov_deg": 40, "vertical_fov_deg": 65}
    (exported / "path.json").write_text(json.dumps(view))
    (exported / "scene.spz").write_bytes(b"nouvelle scene")
    capture = Capture(capture_id="00000000-0000-4000-8000-000000000000")
    manifest = output / "manifest.json"
    manifest.write_text("ancien")
    # Un aperçu a le même nom qu'un ancien ; l'autre ancien ne correspond plus à rien.
    (output / "previews").mkdir()
    (output / "previews" / "00004.jpg").write_bytes(b"ancien")
    (output / "previews" / "00076.jpg").write_bytes(b"ancien")
    (trained / "previews" / "00004.jpg").write_bytes(b"nouveau")
    remove = Path.unlink

    def careful(self, missing_ok=False):
        assert self.name == "00076.jpg", "un fichier à remplacer ne doit pas être supprimé"
        remove(self, missing_ok)

    monkeypatch.setattr(Path, "unlink", careful)
    with pytest.raises(FileNotFoundError):  # la vidéo manque : résultat incomplet
        cli.publish(capture, exported, trained, output)
    assert manifest.read_bytes() == b""

    (exported / "flythrough.mp4").write_bytes(b"video")
    cli.publish(capture, exported, trained, output)
    assert len(Manifest.model_validate_json(manifest.read_text()).path) == 2
    assert (output / "scene.spz").read_bytes() == b"nouvelle scene"
    previews = {file.name: file.read_bytes() for file in (output / "previews").iterdir()}
    assert previews == {"00004.jpg": b"nouveau"}


def test_every_quality_uses_known_settings():
    for quality in cli.QUALITIES.values():
        frames.FrameSettings(**quality["frames"])
        splats.SplatSettings(**quality["splats"])


def test_published_scene_renders_like_the_trained_one(trained, tmp_path):
    folder, _ = trained
    data = torch.load(folder / "s80" / "splats.pt", weights_only=True)
    # Des valeurs bien asymétriques, pour qu'une erreur de signe se voie.
    torch.manual_seed(0)
    noise = torch.randn_like(data["params"]["shN"]) * 0.4
    data["params"]["shN"] = (data["params"]["shN"] + noise).clamp(-0.9, 0.9)  # limite du format
    data["params"]["quats"] += torch.randn_like(data["params"]["quats"])
    data["params"]["scales"] += torch.randn_like(data["params"]["scales"]) * 0.7
    torch.save(data, tmp_path / "splats.pt")
    out = tmp_path / "e"
    out.mkdir()
    export.export(folder / "f", tmp_path, out, small_rasterizer, "cpu")

    table = torch.from_numpy(export.published_splats(data["params"]))
    published = {
        "means": table[:, :3], "sh0": table[:, None, 3:6],
        "shN": table[:, 6:15].view(-1, 3, 3).transpose(1, 2),
        "opacities": table[:, 15], "scales": table[:, 16:19], "quats": table[:, 19:23],
    }  # fmt: skip
    stored = read_spz(out / "scene.spz")
    rounding = {"means": 2e-4, "sh0": 0.02, "shN": 0.04, "scales": 0.04}
    for name, tolerance in rounding.items():
        assert torch.abs(stored[name] - published[name]).max() < tolerance, name
    opacity = torch.sigmoid(stored["opacities"]) - torch.sigmoid(published["opacities"])
    assert torch.abs(opacity).max() < 0.003
    assert torch.abs((stored["quats"] * published["quats"]).sum(1)).min() > 0.99999
    path = json.loads((out / "path.json").read_text())["path"]
    for n in (0, 7):
        x, y, z, w = path[n]["quaternion_xyzw"]
        c2w = np.eye(4)
        rotation = cv2.Rodrigues(_rotation_vector(x, y, z, w))[0]
        c2w[:3, :3] = rotation @ FLIP  # caméra Three.js vers caméra OpenCV
        c2w[:3, 3] = path[n]["position"]
        view = torch.from_numpy(np.linalg.inv(c2w)).float()
        ours = small_rasterizer(published, view, data["k"], *SMALL, 1)[0]
        original = small_rasterizer(
            data["params"], data["w2c"][data["training"][n]], data["k"], *SMALL, 1
        )[0]
        assert original.std() > 0.05
        assert torch.abs(ours - original).max() < 0.01
    assert path[0]["position"][1] == pytest.approx(HEIGHT, abs=0.05)  # Y vers le haut
    assert path[7]["position"][2] < path[0]["position"][2]  # avance vers -Z
    with av.open(str(out / "flythrough.mp4")) as video:
        assert sum(1 for _ in video.decode(video=0)) == 13 * 6


def read_spz(path):
    """Lecture du format publié, indépendante du code qui l'écrit."""
    raw = gzip.decompress(path.read_bytes())
    magic, version, n, degree, fraction, _, _ = struct.unpack("<IIIBBBB", raw[:16])
    assert (magic, version, degree) == (0x5053474E, 3, 1)
    sizes = [9, 1, 3, 3, 4, 9]
    assert len(raw) == 16 + n * sum(sizes)
    ends = np.cumsum([16] + [n * size for size in sizes])
    parts = [np.frombuffer(raw[a:b], np.uint8) for a, b in itertools.pairwise(ends)]
    xyz, alpha, colour, scales, rotation, waves = (p.astype(np.int64) for p in parts)

    b = xyz.reshape(n, 3, 3)
    fixed = b[..., 0] | b[..., 1] << 8 | b[..., 2] << 16
    means = np.where(fixed >= 1 << 23, fixed - (1 << 24), fixed) / 2**fraction
    packed = rotation.reshape(n, 4) @ (1 << np.array([0, 8, 16, 24]))
    quats = np.zeros((n, 4))
    for row, value in enumerate(packed.tolist()):
        largest = value >> 30
        for i in reversed([i for i in range(4) if i != largest]):
            size = (value & 511) / 511 / np.sqrt(2)
            quats[row, i] = -size if value & 512 else size
            value >>= 10
        quats[row, largest] = np.sqrt(1 - (quats[row] ** 2).sum())
    alpha = np.clip(alpha / 255, 1e-4, 1 - 1e-4)
    values = {
        "means": means,
        "sh0": (colour.reshape(n, 1, 3) / 255 - 0.5) / 0.15,
        "shN": (waves.reshape(n, 3, 3) - 128) / 128,
        "opacities": np.log(alpha / (1 - alpha)),
        "scales": scales.reshape(n, 3) / 16 - 10,
        "quats": quats[:, [3, 0, 1, 2]],
    }
    return {key: torch.from_numpy(value).float() for key, value in values.items()}


def _rotation_vector(x, y, z, w):
    angle = 2 * np.arctan2(np.linalg.norm([x, y, z]), w)
    axis = np.array([x, y, z]) / max(np.linalg.norm([x, y, z]), 1e-12)
    return axis * angle


def test_worker_without_gpu_says_so(tmp_path):
    (tmp_path / "in").mkdir()
    capture = {"schema_version": 1, "capture_id": "7f0c1c52-6f0b-4a53-9a55-0d6b1b0f6a11"}
    (tmp_path / "in" / "capture.json").write_text(json.dumps(capture))
    (tmp_path / "in" / "video.mp4").write_bytes(b"x")
    report = cli.run(tmp_path / "in", tmp_path / "out", tmp_path / "work")
    if not torch.cuda.is_available():
        assert report.code == "invalid_input"
        assert "--until frames" in report.message
