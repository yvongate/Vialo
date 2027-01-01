"""Correction du flou sur un virage de synthèse : la durée de pose et l'image nette sont connues."""

import json
from dataclasses import asdict
from fractions import Fraction

import av
import cv2
import numpy as np
import pytest
import torch

from vialo_worker import deblur, frames, motion
from vialo_worker.motion import MotionSettings, Photo, displacement, longest_exposure
from vialo_worker.readout import SPEED_FILE
from vialo_worker.restoration import Exposure, RestorationSettings, Stack, View, restore

torch.set_num_threads(1)  # les tests tournent déjà en parallèle
WIDTH, HEIGHT, RATE, EXPOSURE = 304, 240, 30, 0.4  # pose en part du temps entre deux images
SCREEN = slice(150, 200), slice(300, 360)  # un écran dont l'image change sans cesse
INSTANTS = (np.arange(16) + 0.5) / 16 - 0.5
SETTINGS = deblur.DeblurSettings(neighbours=3)


def paint(height, width, seed, sizes=(40, 16, 7)):
    """Taches de plusieurs tailles, avec des bords francs."""
    rng = np.random.default_rng(seed)
    image = np.zeros((height, width, 3), np.float32)
    for size in sizes:
        cells = rng.integers(0, 256, (height // size + 1, width // size + 1, 3)).astype(np.uint8)
        full = cells.shape[1] * size, cells.shape[0] * size
        image += cv2.resize(cells, full, interpolation=cv2.INTER_NEAREST)[:height, :width]
    return image / len(sizes)


WALL = paint(HEIGHT, 1100, 0)


def place(moment):
    """Position de la vue, en pixels, au temps `moment` compté en images : arrêt, virage, arrêt."""
    turn = np.clip((moment - 20) / 40, 0, 1)
    return 40 + 330 * (turn - np.sin(2 * np.pi * turn) / (2 * np.pi)) + 0.5 * np.sin(moment / 3)


def view(number, exposure=EXPOSURE):
    """Ce que voit la caméra. Pose nulle : l'image nette qu'on cherche."""
    wall = WALL.copy()
    wall[SCREEN] = paint(50, 60, 1000 + number)
    return look(wall, place(number + exposure * INSTANTS))


def look(wall, places):
    """Image étalée d'un appareil qui passe par toutes ces positions pendant la pose."""
    y, x = np.mgrid[:HEIGHT, :WIDTH].astype(np.float32)
    seen = [cv2.remap(wall, x + np.float32(place), y, cv2.INTER_LINEAR) for place in places]
    return np.mean(seen, axis=0)


def film(path, count):
    with av.open(str(path), "w") as out:
        stream = out.add_stream("libx264", rate=RATE, options={"crf": "6"})
        codec = stream.codec_context
        codec.width, codec.height, codec.pix_fmt = WIDTH, HEIGHT, "yuv444p"
        codec.time_base = Fraction(1, 1000)
        for number in range(count):
            image = (view(number) + 0.5).astype(np.uint8)
            frame = av.VideoFrame.from_ndarray(image, format="rgb24")
            frame.time_base, frame.pts = Fraction(1, 1000), round(number * 1000 / RATE)
            out.mux(stream.encode(frame))
        out.mux(stream.encode())


@pytest.fixture(scope="module")
def turn(tmp_path_factory):
    """La vidéo s'arrête en plein virage : les dernières images ont moins de voisines."""
    folder = tmp_path_factory.mktemp("turn")
    film(folder / "video.mp4", 52)
    for name in ("frames", "deblur"):
        (folder / name).mkdir()
    settings = frames.FrameSettings(frames_per_second=2, max_slide=0.3, min_frames=3)
    frames.extract(folder / "video.mp4", folder / "frames", settings)
    metrics = deblur.sharpen(
        folder / "video.mp4", folder / "frames", folder / "deblur", SETTINGS, "cpu"
    )
    return folder, metrics, json.loads((folder / "deblur" / "frames.json").read_text())


def gap(folder, item, zone):
    """Écart moyen avec la vraie image nette, sans les changements de lumière."""
    image = cv2.imread(str(folder / item["file"]))[..., ::-1].astype(np.float32)
    difference = image - view(item["number"], 0)
    difference -= cv2.GaussianBlur(difference, (0, 0), 8)
    return float((difference[zone] ** 2).mean() ** 0.5)


def test_images_of_a_turn_become_sharp(turn):
    folder, metrics, index = turn
    # Loin de l'écran et des bords, où les voisines ne voient pas tout.
    zone = slice(20, 130), slice(40, 264)
    corrected = [item for item in index if "blur_px" in item]
    assert metrics["frames_deblurred"] == len(corrected) >= 3
    assert metrics["exposure_ms"] == pytest.approx(1000 * EXPOSURE / RATE, rel=0.1)
    for item in corrected:
        pace = place(item["number"] + 0.5) - place(item["number"] - 0.5)
        # À un pixel près : au début, la durée de pose n'est pas encore bien connue.
        assert item["blur_px"] == pytest.approx(EXPOSURE * pace, abs=1)
    before, after = (
        [gap(folder / name, item, zone) for item in corrected] for name in ("frames", "deblur")
    )
    assert np.mean(after) < 0.65 * np.mean(before)
    assert all(b < a for a, b in zip(before, after, strict=True))
    # Au bord, moins de voisines aident, mais rien ne s'abîme.
    for edge in (slice(0, 16), slice(-16, None)):
        for item in corrected:
            zone = slice(20, 130), edge
            assert gap(folder / "deblur", item, zone) < gap(folder / "frames", item, zone)


def test_the_speed_of_the_view_is_kept_for_the_positions(turn):
    folder, _, index = turn
    speed = np.load(folder / "deblur" / SPEED_FILE)["speed"]
    assert len(speed) == len(index)
    for item, cells in zip(index, speed, strict=True):
        across, down = cells[2:16, 5:33].reshape(-1, 2).T  # loin de l'écran et des bords
        if "blur_px" in item:
            pace = RATE * (place(item["number"] + 1) - place(item["number"] - 1)) / 2
            assert np.median(across) == pytest.approx(-pace, rel=0.03)
            assert np.abs(across + pace).max() < 0.15 * pace
            assert np.abs(down).max() < 0.05 * pace
    assert not speed[0].any()  # la vue ne bouge pas encore


def filmed(places):
    """Images nettes, prises à ces temps (en secondes) et à ces positions (en pixels)."""
    return [
        Photo(time_s, (look(WALL, [place]) + 0.5).astype(np.uint8), MotionSettings())
        for time_s, place in places
    ]


def middle_speed(photo, around):
    """Vitesse de la vue vers la droite, loin des bords, en pixels par seconde."""
    return -2 * np.median(motion.speed(photo, around)[20:-20, 30:-30, 0])  # mesurée en demi-taille


def test_a_trembling_hand_is_not_smoothed_away():
    """Dix allers-retours par seconde, filmés à 30 images par seconde."""
    pulse = 2 * np.pi * 10
    times = np.array([0, *deblur.AROUND]) / RATE
    photo, *around = filmed([(t, 300 + 4 * np.sin(pulse * t + 0.5)) for t in times])
    true = 4 * pulse * np.cos(0.5)
    assert middle_speed(photo, around[2:4]) < 0.5 * true  # les deux plus proches
    assert middle_speed(photo, around) == pytest.approx(0.74 * true, rel=0.05)


@pytest.mark.parametrize(
    "times",
    [(-0.06, -0.035, 0.03, 0.07), (-0.033, -0.032, 0.001, 0.033), (-0.033, 0.033, 0.033, 0.066)],
    ids=["irrégulières", "presque en double", "en double"],
)
def test_the_speed_is_right_when_images_are_not_evenly_spaced(times):
    photo, *around = filmed([(t, 300 + 200 * t + 1000 * t**2) for t in (0, *times)])
    assert middle_speed(photo, around) == pytest.approx(200, rel=0.05)


def test_what_moves_on_its_own_is_left_alone(turn):
    folder, _, index = turn
    seen = 0
    for item in index:
        left = round(SCREEN[1].start - place(item["number"]))
        if "blur_px" in item and 10 < left < 235:
            zone = slice(155, 195), slice(left + 5, left + 55)
            before, after = (gap(folder / name, item, zone) for name in ("frames", "deblur"))
            assert after < 1.15 * before
            seen += 1
    assert seen >= 3


def test_sharp_images_are_copied_as_they_are(turn):
    folder, metrics, index = turn
    names = [item["file"] for item in index]
    original = json.loads((folder / "frames" / "frames.json").read_text())
    assert [item["file"] for item in original] == names
    still = [item["file"] for item in index if "blur_px" not in item]
    assert metrics["frames_kept_as_is"] == len(still) >= 2
    for name in names:
        same = (folder / "frames" / name).read_bytes() == (folder / "deblur" / name).read_bytes()
        assert same == (name in still)
    preview = cv2.imread(str(folder / "deblur" / deblur.PREVIEW))
    assert preview.shape == (3 * HEIGHT, 2 * HEIGHT, 3)


def test_the_true_blur_is_found_when_the_phone_stabilises_its_video():
    """D'une image à l'autre, on voit alors un autre mouvement que celui qui les a étalées."""
    exposure_s, settings = 0.01, RestorationSettings()
    # Vitesses visibles et cachées, en pixels par seconde. La première est l'image à corriger.
    visible = np.array([600, 420, 250, 160, 120, 180, 260, 380, 470])
    hidden = np.array([-180, 40, -20, 10, 0, -10, 20, -30, 30])
    places = 300 + np.array([0, -60, -45, -30, -15, 15, 30, 45, 60])
    views = []
    for speed, place in zip(visible + hidden, places, strict=True):
        image = look(WALL, place + speed * exposure_s * INSTANTS)
        photo = Photo(0, (image + 0.5).astype(np.uint8), MotionSettings())
        field = np.zeros((*photo.small.shape, 2), np.float32)
        field[..., 0] = 1
        move, velocity = -(place - 300) / 2 * field, visible[len(views)] / 2 * field
        views.append(View(photo, np.float32(move), np.float32(velocity)))

    naive, stack = (Stack(views, settings, "cpu") for _ in range(2))
    naive.expose(exposure_s)
    exposure = Exposure(1.2 * exposure_s, 1 / 30, settings)
    exposure.learn(stack)
    true_blur = (visible + hidden) * exposure_s
    blur = 2 * stack.blur.numpy().mean((1, 2))
    assert abs(visible[0] * exposure_s - true_blur[0]) > 1.5
    assert blur[0, 0] == pytest.approx(true_blur[0], abs=0.5)
    assert blur[:, 0] == pytest.approx(true_blur, abs=0.6)
    assert np.abs(blur[:, 1]).max() < 0.3
    # Meilleur qu'avec la vraie durée de pose et les seules vitesses visibles.
    assert error(stack, WALL) < 0.95 * error(naive, WALL)


def error(stack, wall):
    """Écart moyen avec la vraie image nette, vue de la position 300."""
    difference = 255 * restore(stack) - look(wall, [300])
    difference -= cv2.GaussianBlur(difference, (0, 0), 8)
    return float((difference[20:-20, 40:-40] ** 2).mean() ** 0.5)


def test_thin_edges_reveal_images_less_smeared_than_their_speed_says():
    """Toutes les images vont aussi vite, mais l'objectif a suivi la scène pendant la pose."""
    speed, exposure_s, interval_s = 600, 0.012, 1 / 60
    true_blur = np.array([3.0, 4.0, 7.2, 3.5, 5.0, 4.0, 7.2])
    places = 300 + np.array([0, -60, -40, -20, 20, 40, 60])
    wall = paint(HEIGHT, 1100, 3, sizes=(48,))
    views = []
    for blur, place in zip(true_blur, places, strict=True):
        image = look(wall, place + blur * INSTANTS)
        photo = Photo(0, (image + 0.5).astype(np.uint8), MotionSettings())
        photo.velocity = np.zeros((*photo.small.shape, 2), np.float32)
        photo.velocity[..., 0] = speed / 2
        photo.longest_s = longest_exposure(photo, interval_s)
        assert speed * photo.longest_s == pytest.approx(blur, abs=0.8)
        move = np.zeros_like(photo.velocity)
        move[..., 0] = -(place - 300) / 2
        views.append(View(photo, move, photo.velocity))
    settings = RestorationSettings()
    naive, stack = (Stack(views, settings, "cpu") for _ in range(2))
    naive.longest[:] = np.inf  # sans regarder les contours
    naive.expose(exposure_s)
    exposure = Exposure(exposure_s, interval_s, settings)
    exposure.learn(stack)
    assert 2 * stack.blur.numpy().mean((1, 2))[:, 0] == pytest.approx(true_blur, abs=0.9)
    assert error(stack, wall) < 0.7 * error(naive, wall)


def test_an_image_without_edges_says_nothing_about_its_blur():
    photo = Photo(0, np.full((240, 320, 3), 120, np.uint8), MotionSettings())
    photo.velocity = np.full((*photo.small.shape, 2), 300, np.float32)
    assert longest_exposure(photo, 1 / 60) == np.inf


def test_neighbours_are_the_sharpest_images_of_the_same_place():
    # 60 images par seconde : presque immobile, sauf un virage qui accélère puis ralentit.
    times = np.arange(600) / 60
    pace = 0.02 + 0.8 * np.clip(1 - np.abs(times - 5), 0, 1)
    # À vitesse égale, le téléphone compense plus ou moins le mouvement.
    left = np.random.default_rng(0).uniform(0.4, 1.4, len(times))  # part qu'il laisse passer
    sharpness = 1 / (pace * left)
    index = [{"number": n, "width": 1080, "height": 1920} for n in (60, 280, 300, 598)]
    settings = deblur.DeblurSettings()
    plan = deblur._plan(index, times, pace / 60, sharpness, settings)
    assert set(plan) == {280, 300}  # les images presque immobiles sont gardées telles quelles
    path = np.cumsum(pace / 60)
    for number, near in plan.items():
        near = np.array(near)
        assert (near < number).sum() == (near > number).sum() == settings.neighbours
        assert np.abs(path[near] - path[number]).max() <= settings.reach_slide
        assert np.abs(times[near] - times[number]).max() <= settings.reach_s
        assert left[near].mean() < 0.6 and left[near].max() < 0.9
    # Au bord de la vidéo, il n'y a de voisines que d'un côté.
    first = [{**index[0], "number": 0}]
    edge = deblur._plan(first, times[300:], pace[300:] / 60, sharpness[300:], settings)
    assert len(edge[0]) == settings.neighbours


def test_unrelated_images_do_not_help_each_other():
    settings = MotionSettings()
    one, other = (Photo(0, paint(240, 320, seed).astype(np.uint8), settings) for seed in (1, 2))
    assert displacement(one, other) is None
    assert displacement(one, Photo(0, np.zeros((240, 320, 3), np.uint8), settings)) is None
    assert np.abs(displacement(one, one)).max() < 0.05


def test_settings_can_be_saved_with_the_stage():
    assert asdict(deblur.DeblurSettings())["restoration"] == asdict(RestorationSettings())
    json.dumps(asdict(deblur.DeblurSettings()))
