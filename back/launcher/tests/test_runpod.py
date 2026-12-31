"""E03-REQ-10, 11 et 13 : le mode `runpod`, avec un faux RunPod et un faux worker.

La vraie enveloppe tourne sur un dossier qui tient lieu de volume réseau : voir `fake_runpod.py`.
"""

import asyncio
import json
import sys
import time
from datetime import timedelta
from pathlib import Path

import fake_runpod
import pytest
from fastapi.testclient import TestClient
from samples import write_video
from test_local import SAMPLES, STUB, Stub, tick_until_closed, wait_for_call
from vialo_api import reception, states
from vialo_api.app import create_app
from vialo_api.formats import STAGES

from vialo_launcher import cli, processes
from vialo_launcher.loop import Launcher
from vialo_launcher.runners import make_runner, runpod

DOWNLOAD = Path(__file__).parent / "stub_download.py"


@pytest.fixture
def stub(tmp_path, monkeypatch):
    monkeypatch.setenv("PYTHONPATH", str(SAMPLES))
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    stub = Stub(tmp_path / "faux worker")
    stub.set("succeed")
    yield stub
    stub.release()


@pytest.fixture
def cloud(tmp_path, monkeypatch, stub):
    envelope = fake_runpod.load_envelope()
    control = str(stub.folder)
    monkeypatch.setattr(envelope, "VOLUME", tmp_path / "volume")
    monkeypatch.setattr(envelope, "WORKER_COMMAND", [sys.executable, str(STUB), control])
    monkeypatch.setattr(envelope, "DOWNLOAD_COMMAND", [sys.executable, str(DOWNLOAD), control])
    monkeypatch.setattr(envelope, "INTERVAL_S", 0.05)
    cloud = fake_runpod.FakeRunPod(tmp_path / "volume", envelope)
    monkeypatch.setitem(sys.modules, "runpod", cloud.sdk())
    monkeypatch.setattr(runpod, "API_URL", f"{cloud.url}/v2")
    monkeypatch.setattr(runpod, "S3_URL", f"{cloud.url}/")
    yield cloud
    stub.release()
    cloud.close()


def runpod_launcher(server, env=None, **options) -> Launcher:
    runner = make_runner(env or fake_runpod.settings(), server.storage)
    return Launcher(server.sessions, server.storage, runner, **options)


def wait_until(condition) -> None:
    deadline = time.monotonic() + 60
    while not condition():
        assert time.monotonic() < deadline
        time.sleep(0.02)


def downloads(stub) -> list[str]:
    log = stub.folder / "downloads.log"
    return log.read_text(encoding="utf-8").split() if log.exists() else []


def test_success_goes_through_the_volume_and_leaves_only_the_weights(server, stub, cloud):
    mission_id, capture_id = server.deposit()
    storage = server.storage
    video = (storage.input(capture_id) / "video.mp4").read_bytes()

    assert tick_until_closed(runpod_launcher(server), server, capture_id) == "succeeded"

    assert server.mission(mission_id) == "done"
    assert cloud.submitted == [
        {
            "input": {"capture_id": capture_id, "quality": "standard"},
            "policy": {"executionTimeout": 10800000, "ttl": 86400000},
        }
    ]
    folder = cloud.volume / "captures" / capture_id
    [call] = stub.calls()
    assert call == {
        "--input": str(folder / "input"),
        "--output": str(folder / "output"),
        "--work": str(folder / "work"),
        "--save-dir": str(folder / "save"),
        "--checkpoint": str(cloud.volume / "models" / "pose.pt"),
        "--depth-checkpoint": str(cloud.volume / "models" / "depth.safetensors"),
        "--quality": "standard",
    }
    # Volume vide au départ : les deux poids y sont, et le morceau n'y est plus.
    assert cloud.files("models") == ["depth.safetensors", "pose.pt"]
    assert downloads(stub) == ["pose", "depth"]
    assert cloud.files(f"captures/{capture_id}") == []
    # Sur le serveur : la vidéo intacte, la mesure gardée et la scène publiée (INV-3, OKR-2).
    assert (storage.input(capture_id) / "video.mp4").read_bytes() == video
    report = json.loads((storage.output(capture_id) / "report.json").read_text("utf-8"))
    assert report["status"] == "succeeded"
    assert list((storage.output(capture_id) / "previews").iterdir())
    with TestClient(create_app(storage)) as client:
        scene_id = server.scene_id(capture_id)
        assert client.get(f"/api/scenes/{scene_id}/scene.spz").status_code == 200


def test_weights_already_on_the_volume_are_not_downloaded_again(server, stub, cloud):
    models = cloud.volume / "models"
    models.mkdir()
    (models / "pose.pt").write_bytes(b"deja")
    _, capture_id = server.deposit()

    tick_until_closed(runpod_launcher(server), server, capture_id)

    assert downloads(stub) == ["depth"]
    assert (models / "pose.pt").read_bytes() == b"deja"


def test_the_command_runs_the_whole_queue(monkeypatch, server, stub, cloud):
    mission_id, _ = server.deposit()
    other_id, _ = server.deposit()
    for name, value in fake_runpod.settings().items():
        monkeypatch.setenv(name, value)

    cli.main(["run", "--until-idle", "--interval", "0.05"])

    assert server.mission(mission_id) == "done" and server.mission(other_id) == "done"
    assert downloads(stub) == ["pose", "depth"]


def test_refusal_frees_the_mission_and_cleans_the_volume(server, stub, cloud):
    mission_id, capture_id = server.deposit()
    stub.set("reject")

    assert tick_until_closed(runpod_launcher(server), server, capture_id) == "rejected"

    assert server.mission(mission_id) == "free"
    assert server.task(capture_id).code == "no_motion"
    assert cloud.files(f"captures/{capture_id}") == []
    assert (server.storage.input(capture_id) / "video.mp4").is_file()
    [job] = cloud.jobs.values()
    assert (job.status, job.output) == ("COMPLETED", {"exit_code": 2})


@pytest.mark.parametrize(
    "behaviour, code",
    [("fail", "internal_error"), ("crash", "no_report"), ("no_manifest", "incomplete_result")],
)
def test_failure_keeps_the_stages_on_the_volume_and_a_retry_resumes(
    server, stub, cloud, behaviour, code
):
    mission_id, capture_id = server.deposit()
    stub.set(behaviour)
    launcher = runpod_launcher(server)

    assert tick_until_closed(launcher, server, capture_id) == "failed"

    assert server.task(capture_id).code == code
    assert server.mission(mission_id) == "computing"
    stage = cloud.volume / "captures" / capture_id / "work" / "frames" / "stage.json"
    assert stage.is_file()
    [job] = cloud.jobs.values()
    assert job.status == "COMPLETED"  # jamais en échec chez RunPod : pas de relance payée

    cli.main(["retry", capture_id])
    stub.set("succeed")

    assert tick_until_closed(launcher, server, capture_id) == "succeeded"
    first, second = stub.calls()
    assert first["--work"] == second["--work"]
    assert cloud.files(f"captures/{capture_id}") == []


def test_a_refused_essay_takes_its_failed_segments_off_the_volume(tmp_path, server, stub, cloud):
    mission_id = states.create_trial_mission(server.sessions)
    reservation_id = states.reserve_mission(server.sessions, mission_id)
    video = write_video(tmp_path / "morceau.mp4")
    first, second = (
        reception.receive_capture(
            server.sessions,
            server.storage,
            mission_id=mission_id,
            reservation_id=reservation_id,
            direction="out",
            position=position,
            segment_count=2,
            source=video,
        ).capture_id
        for position in range(2)
    )
    stub.set("fail")
    launcher = runpod_launcher(server)
    assert tick_until_closed(launcher, server, first) == "failed"
    assert "input/video.mp4" in cloud.files(f"captures/{first}")
    stub.set("reject")

    assert tick_until_closed(launcher, server, second) == "rejected"

    assert cloud.files(f"captures/{first}") == []
    assert (server.storage.input(first) / "video.mp4").is_file()


def test_an_old_report_is_erased_before_each_launch(server, stub, cloud):
    _, capture_id = server.deposit()
    old = {"schema_version": 1, "capture_id": capture_id, "status": "failed", "code": "ancien"}
    for output in (
        cloud.volume / "captures" / capture_id / "output",
        server.storage.output(capture_id),
    ):
        output.mkdir(parents=True)
        (output / "report.json").write_text(json.dumps(old), encoding="utf-8")
    stub.set("crash")

    assert tick_until_closed(runpod_launcher(server), server, capture_id) == "failed"

    assert server.task(capture_id).code == "no_report"


def test_the_last_finished_stage_is_recorded_while_computing(server, stub, cloud):
    _, capture_id = server.deposit()
    stub.set("wait")
    launcher = runpod_launcher(server)
    launcher.tick()
    wait_until(lambda: cloud.progress)

    launcher.tick()

    task = server.task(capture_id)
    assert (task.state, task.stage) == ("running", "frames")
    splats = cloud.volume / "captures" / capture_id / "work" / "splats"
    splats.mkdir()
    (splats / "stage.json").write_text("{}", encoding="utf-8")
    wait_until(lambda: "splats" in cloud.progress)
    launcher.tick()
    assert server.task(capture_id).stage == "splats"
    stub.release()
    assert tick_until_closed(launcher, server, capture_id) == "succeeded"
    assert cloud.progress == ["frames", "splats"]  # chaque étape annoncée une seule fois
    assert set(cloud.progress) <= set(STAGES)


def test_a_restarted_launcher_follows_the_same_job(server, stub, cloud):
    mission_id, capture_id = server.deposit()
    stub.set("wait")
    runpod_launcher(server).tick()
    wait_for_call(stub)

    second = runpod_launcher(server)  # le premier lanceur n'existe plus
    second.tick()

    assert server.task(capture_id).state == "running"
    stub.release()
    assert tick_until_closed(second, server, capture_id) == "succeeded"
    assert server.mission(mission_id) == "done"
    assert len(cloud.submitted) == 1


@pytest.mark.parametrize("behaviour, expected", [("succeed", "succeeded"), ("crash", "failed")])
def test_a_job_runpod_no_longer_knows_is_closed_from_the_report(
    server, stub, cloud, behaviour, expected
):
    _, capture_id = server.deposit()
    stub.set(behaviour)
    launcher = runpod_launcher(server)
    launcher.tick()
    [job] = cloud.jobs.values()
    wait_until(lambda: job.status == "COMPLETED")
    cloud.jobs.clear()
    assert launcher.runner.poll(server.task(capture_id).job_id) == ("lost", None)

    launcher.tick()

    assert server.task(capture_id).state == expected
    kept = cloud.files(f"captures/{capture_id}")
    assert (kept == []) is (expected == "succeeded")


@pytest.mark.parametrize("gpu_available", [True, False])
def test_a_job_over_the_maximum_duration_is_cancelled(server, stub, cloud, gpu_available):
    mission_id, capture_id = server.deposit()
    cloud.execute = gpu_available
    stub.set("wait")
    launcher = runpod_launcher(server, max_duration=timedelta(0))
    launcher.tick()
    if gpu_available:
        wait_for_call(stub)

    launcher.tick()

    task = server.task(capture_id)
    assert (task.state, task.code) == ("failed", "timeout")
    assert cloud.cancelled == ["tache-1"]
    assert server.mission(mission_id) == "computing"
    assert "input/video.mp4" in cloud.files(f"captures/{capture_id}")
    if gpu_available:  # l'enveloppe a bien arrêté le worker
        pid = int((stub.folder / "pid").read_text(encoding="utf-8"))
        wait_until(lambda: processes.start_mark(pid) is None)
        assert not (server.storage.output(capture_id) / "report.json").exists()


def test_a_queued_job_waits(server, stub, cloud):
    _, capture_id = server.deposit()
    cloud.execute = False
    launcher = runpod_launcher(server)
    launcher.tick()

    launcher.tick()

    assert server.task(capture_id).state == "running"
    assert launcher.runner.poll(server.task(capture_id).job_id) == ("queued", None)


@pytest.mark.parametrize(
    "status, expected",
    [
        ("FAILED", "finished"),
        ("TIMED_OUT", "finished"),
        ("CANCELLED", "finished"),
        ("X", "running"),
    ],
)
def test_runpod_states_are_translated(server, cloud, status, expected):
    cloud.execute = False
    job = cloud.submit({"input": {}})
    job.status = status
    runner = runpod_launcher(server).runner

    assert runner.poll(f"runpod:{job.id}") == (expected, None)


def test_a_job_from_another_mode_is_lost_and_never_cancelled_on_runpod(server, cloud):
    runner = runpod_launcher(server).runner

    assert runner.poll("fake:morceau") == ("lost", None)
    runner.cancel("local:morceau:12:34")
    runner.cancel("runpod:oubliee")  # RunPod ne la connaît plus : rien à arrêter

    assert cloud.cancelled == []


@pytest.mark.parametrize("broken", ["run", "s3"])
def test_a_launch_that_fails_is_tried_once_and_marks_the_task(server, stub, cloud, broken):
    mission_id, capture_id = server.deposit()
    env = fake_runpod.settings()
    if broken == "run":
        cloud.run_error = True
    else:
        env["RUNPOD_S3_ACCESS_KEY"] = "user_autre"

    runpod_launcher(server, env).tick()

    task = server.task(capture_id)
    assert (task.state, task.code) == ("failed", "launch_failed")
    assert server.mission(mission_id) == "computing"
    assert len(cloud.submitted) == (1 if broken == "run" else 0)


def test_a_cleanup_that_fails_keeps_the_result(server, stub, cloud, caplog):
    mission_id, capture_id = server.deposit()
    launcher = runpod_launcher(server)
    launcher.tick()
    cloud.deny_delete = True

    assert tick_until_closed(launcher, server, capture_id) == "succeeded"

    assert server.mission(mission_id) == "done"
    assert f"restent sous captures/{capture_id}/" in caplog.text


@pytest.mark.parametrize("capture_id", ["../../ailleurs", "", None, 12])
def test_the_envelope_ends_normally_on_a_bad_input(stub, cloud, capture_id):
    job = {"id": "x", "input": {"capture_id": capture_id}}

    result = asyncio.run(cloud.envelope.handler(job))

    assert result["exit_code"] == 1 and "error" not in result
    assert not (stub.folder / "calls.jsonl").exists()


def test_without_the_video_on_the_volume_nothing_is_downloaded(stub, cloud):
    job = {"id": "x", "input": {"capture_id": "11111111-1111-1111-1111-111111111111"}}

    result = asyncio.run(cloud.envelope.handler(job))

    assert result["exit_code"] == 1 and "volume" in result["detail"]
    assert downloads(stub) == []
    assert cloud.files(".") == []


def test_weights_that_cannot_be_downloaded_stop_before_the_worker(server, stub, cloud):
    _, capture_id = server.deposit()
    (stub.folder / "download_fails").touch()

    assert tick_until_closed(runpod_launcher(server), server, capture_id) == "failed"

    [job] = cloud.jobs.values()
    assert job.status == "COMPLETED" and "pose" in job.output["detail"]
    assert not (stub.folder / "calls.jsonl").exists()


def test_the_volume_address_follows_the_datacenter(storage):
    runner = make_runner(fake_runpod.settings(), storage)

    assert runner.s3.meta.endpoint_url == "https://s3api-eu-ro-1.runpod.io/"
    assert runner.s3.meta.region_name == "EU-RO-1"
    assert runner.endpoint == "https://api.runpod.ai/v2/point-acces"


@pytest.mark.parametrize("name", [n for n in fake_runpod.settings() if n != "VIALO_RUNNER"])
def test_every_runpod_setting_is_required(monkeypatch, server, name):
    for setting, value in fake_runpod.settings().items():
        if setting != name:
            monkeypatch.setenv(setting, value)

    with pytest.raises(SystemExit, match=name):
        cli.main(["run", "--until-idle"])
