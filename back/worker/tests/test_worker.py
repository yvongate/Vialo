import json
import shutil
import subprocess
import uuid
from fractions import Fraction

import av
import cv2
import numpy as np
import pytest

from vialo_worker import cli
from vialo_worker.contracts import Rejected
from vialo_worker.coords import camera_to_published, points_to_published
from vialo_worker.frames import MOTION_FILE, FrameSettings, _Candidate, _choose, extract
from vialo_worker.stages import run_stage

FFMPEG = shutil.which("ffmpeg")
needs_ffmpeg = pytest.mark.skipif(not FFMPEG, reason="ffmpeg absent")
TEXTURE = np.random.default_rng(0).integers(0, 255, (60, 200, 3), np.uint8)
TEXTURE = cv2.resize(TEXTURE, (1600, 480), interpolation=cv2.INTER_NEAREST)


def make_video(path, seconds=6.0, fps=24, blurry=lambda i: False, times=None, place=None):
    """Texture qui défile ; `times` impose des horodatages en millisecondes, `place` le défilement."""
    with av.open(str(path), "w") as out:
        stream = out.add_stream("libx264", rate=fps)
        codec = stream.codec_context
        codec.width, codec.height, codec.pix_fmt = 640, 480, "yuv420p"
        codec.time_base = Fraction(1, 1000)
        for i in range(len(times) if times else int(seconds * fps)):
            image = TEXTURE[:, place(i) if place else (i * 4) % 900 :][:, :640]
            if blurry(i):
                image = cv2.GaussianBlur(image, (0, 0), 6)
            frame = av.VideoFrame.from_ndarray(np.ascontiguousarray(image), format="rgb24")
            frame.time_base = Fraction(1, 1000)
            frame.pts = times[i] if times else round(i * 1000 / fps)
            out.mux(stream.encode(frame))
        out.mux(stream.encode())
    return path


def do_extract(video, out, **settings):
    out.mkdir()
    metrics = extract(video, out, FrameSettings(**settings))
    return metrics, json.loads((out / "frames.json").read_text())


def test_picks_the_sharp_frame_of_each_window(tmp_path):
    # Une seule image nette sur six, soit une par quart de seconde.
    video = make_video(tmp_path / "v.mp4", blurry=lambda i: i % 6 != 3)
    metrics, kept = do_extract(video, tmp_path / "o")
    assert metrics["frames_decoded"] == 144
    assert [round(f["time_s"] * 24) for f in kept] == [6 * n + 3 for n in range(24)]


def test_keeps_more_images_when_the_view_turns_faster(tmp_path):
    # Défilement lent, puis de plus en plus rapide entre 2 et 3 secondes, puis lent.
    def place(i):
        return 2 * i + round(0.7 * min(max(i - 48, 0), 24) ** 2)

    # Une fenêtre du virage est floue : le flou vient du mouvement, on la garde quand même.
    video = make_video(tmp_path / "v.mp4", place=place, blurry=lambda i: 60 <= i < 66)
    metrics, kept = do_extract(video, tmp_path / "o")
    times = [f["time_s"] for f in kept]
    assert times == sorted(times)
    assert min(np.diff(times)) > 0
    per_window = np.bincount([int(t * 4) for t in times], minlength=24)
    assert (np.delete(per_window, [8, 9, 10, 11]) == 1).all()
    assert per_window[8] < per_window[10] < per_window[11]
    assert metrics["frames_too_blurry"] == 0
    assert metrics["frames_added_in_turns"] == sum(f["extra"] for f in kept) == len(kept) - 24
    # Entre deux images gardées, la vue ne glisse jamais de plus de deux parts.
    places = [place(f["number"]) for f in kept]
    assert max(np.diff(places)) < 0.21 * 480
    # Le glissement et la netteté de toute la vidéo sont gardés pour l'étape suivante.
    motion = np.load(tmp_path / "o" / MOTION_FILE)
    assert [round(motion["sharpness"][f["number"]], 2) for f in kept] == [
        f["sharpness"] for f in kept
    ]
    assert motion["slide"][1:] == pytest.approx(
        np.diff([place(i) for i in range(144)]) / 480, abs=0.01
    )
    assert len(list((tmp_path / "o" / "images").iterdir())) == len(kept)


def test_keeps_the_sharpest_image_of_each_part_of_a_turn():
    # Le téléphone compense une partie du mouvement : la netteté change d'une image à l'autre.
    sharp = [5, 9, 5, 4, 4, 8, 4, 4, 4, 4, 4, 7, 3, 2, 3, 3]
    window = [_Candidate(i, i / 60, None, s, 0.0 if i == 0 else 0.026) for i, s in enumerate(sharp)]
    chosen, slid = _choose(window, FrameSettings())
    assert slid == pytest.approx(0.39)
    # La dernière part n'a rien d'assez net.
    assert [(image.number, extra) for image, extra in chosen] == [(1, False), (5, True), (11, True)]


def test_drops_a_fully_blurry_window(tmp_path):
    video = make_video(tmp_path / "v.mp4", blurry=lambda i: 48 <= i < 54)
    metrics, kept = do_extract(video, tmp_path / "o")
    assert metrics["frames_too_blurry"] == 1
    assert not any(2.0 <= f["time_s"] < 2.25 for f in kept)
    assert len(list((tmp_path / "o" / "images").iterdir())) == len(kept) == 23


def test_uses_real_timestamps(tmp_path):
    # Cadence irrégulière : 12 images/s, puis 40 images/s.
    times = [round(i * 1000 / 12) for i in range(36)] + [3000 + 25 * i for i in range(120)]
    _, kept = do_extract(make_video(tmp_path / "v.mp4", times=times), tmp_path / "o")
    assert [int(f["time_s"] * 4) for f in kept] == list(range(24))


def test_rejects_long_and_short_videos(tmp_path):
    video = make_video(tmp_path / "v.mp4")
    with pytest.raises(Rejected) as error:
        do_extract(video, tmp_path / "a", max_duration_s=3)
    assert error.value.code == "video_too_long"
    with pytest.raises(Rejected) as error:
        do_extract(video, tmp_path / "b", min_frames=100)
    assert error.value.code == "not_enough_frames"


@needs_ffmpeg
@pytest.mark.parametrize("angle", [90, 180, 270])
def test_rotation_matches_ffmpeg(tmp_path, angle):
    plain, turned = make_video(tmp_path / "p.mp4"), tmp_path / "t.mp4"
    command = [FFMPEG, "-v", "error", "-display_rotation", str(angle), "-i", plain]
    subprocess.run([*command, "-c", "copy", turned], check=True)
    subprocess.run(
        [FFMPEG, "-v", "error", "-i", turned, "-frames:v", "1", tmp_path / "r.png"], check=True
    )
    expected = cv2.imread(str(tmp_path / "r.png")).astype(int)
    # Une fenêtre d'une seule image rend le choix prévisible.
    _, kept = do_extract(turned, tmp_path / "o", frames_per_second=24)
    actual = cv2.imread(str(tmp_path / "o" / kept[0]["file"])).astype(int)
    assert actual.shape == expected.shape
    assert np.abs(actual - expected).mean() < 6


@needs_ffmpeg
@pytest.mark.parametrize("trc", ["arib-std-b67", "smpte2084"])
def test_hdr_keeps_reference_white_and_grey(tmp_path, trc):
    # Signal du blanc de référence (203 nits) : 75 % en HLG, 58 % en PQ (BT.2408).
    level = 0.75 if trc == "arib-std-b67" else 0.58
    y = round(64 + 876 * level)
    video = tmp_path / "h.mov"
    source = "color=black:s=320x240:r=24:d=6,format=yuv420p10le"
    paint = f"geq=lum={y}:cb=512:cr=512,setparams=color_trc={trc}:color_primaries=bt2020"
    subprocess.run(
        [
            FFMPEG,
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            source,
            "-vf",
            f"{paint}:colorspace=bt2020nc:range=tv",
            "-c:v",
            "libx265",
            "-x265-params",
            f"log-level=error:colorprim=bt2020:transfer={trc}:colormatrix=bt2020nc",
            video,
        ],
        check=True,
    )
    metrics, kept = do_extract(video, tmp_path / "o")
    pixel = cv2.imread(str(tmp_path / "o" / kept[0]["file"])).mean(axis=(0, 1))
    assert metrics["hdr"] is True
    assert np.ptp(pixel) < 3  # le gris reste gris
    assert 235 < pixel.mean() <= 255


def test_resume_reuses_finished_stage_only(tmp_path):
    calls = []

    def body(out):
        calls.append(1)
        (out / "x").write_text("ok")
        if len(calls) == 1:
            raise RuntimeError("panne")
        return {"n": 1}

    with pytest.raises(RuntimeError):
        run_stage(tmp_path, "s", "k1", body)
    assert not (tmp_path / "s").exists()
    assert run_stage(tmp_path, "s", "k1", body)[1].reused is False
    assert run_stage(tmp_path, "s", "k1", body)[1].reused is True
    assert run_stage(tmp_path, "s", "k2", body)[1].reused is False
    assert len(calls) == 3


def test_worker_end_to_end_and_errors(tmp_path):
    source = tmp_path / "entrée é"
    source.mkdir()
    folders = (source, tmp_path / "out", tmp_path / "work")
    assert cli.run(*folders, until="frames").code == "invalid_input"
    capture = {"schema_version": 1, "capture_id": str(uuid.uuid4())}
    (source / "capture.json").write_text(json.dumps(capture))
    assert cli.run(*folders, until="frames").code == "video_missing"
    (source / "video.mp4").write_bytes(b"pas une video")
    assert cli.run(*folders, until="frames").code == "unreadable_video"
    make_video(source / "video.mp4")
    assert cli.run(*folders, until="frames").status == "partial"
    assert cli.run(*folders, until="frames").stages[0].reused is True
    saved = json.loads((tmp_path / "out" / "report.json").read_text(encoding="utf-8"))
    assert saved["capture_id"] == capture["capture_id"]


def test_published_frame_is_y_up_and_consistent():
    rng = np.random.default_rng(1)
    for _ in range(50):
        q, r = np.linalg.qr(rng.normal(size=(3, 3)))
        q = q * np.sign(np.diag(r))
        q = q if np.linalg.det(q) > 0 else -q
        c2w = np.column_stack([q, rng.normal(size=3)])
        position, (x, y, z, w) = camera_to_published(c2w, scale=2)
        published = np.array(
            [
                [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
            ]
        )
        # Un point 3 unités devant la caméra OpenCV doit être sur l'axe -Z publié.
        ahead = points_to_published(c2w[:, :3] @ [0, 0, 3] + c2w[:, 3], scale=2)
        assert np.allclose(published @ [0, 0, -6] + position, ahead)
    down = points_to_published(np.array([[0.0, 1.0, 0.0]]))
    assert down[0, 1] == -1
