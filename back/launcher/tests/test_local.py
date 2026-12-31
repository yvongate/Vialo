"""E03-REQ-06 à 10 : le mode `local`, avec une commande de remplacement."""

import json
import sys
import time
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from vialo_api import states
from vialo_api.app import create_app

from vialo_launcher import cli, processes
from vialo_launcher.loop import Launcher
from vialo_launcher.runners import make_runner, split_command

STUB = Path(__file__).parent / "stub_worker.py"
SAMPLES = Path(__file__).parents[2] / "api" / "tests"


class Stub:
    def __init__(self, folder: Path):
        folder.mkdir()
        self.folder = folder

    def set(self, behaviour: str) -> None:
        (self.folder / "behaviour").write_text(behaviour, encoding="utf-8")

    def release(self) -> None:
        (self.folder / "release").touch()

    def calls(self) -> list[dict]:
        lines = (self.folder / "calls.jsonl").read_text(encoding="utf-8").splitlines()
        return [dict(zip(args[::2], args[1::2], strict=True)) for args in map(json.loads, lines)]

    def env(self) -> dict[str, str]:
        return {
            "VIALO_RUNNER": "local",
            "VIALO_WORKER_COMMAND": f'"{sys.executable}" "{STUB}" "{self.folder}"',
            "VIALO_CHECKPOINT": str(self.folder / "pose.pt"),
            "VIALO_DEPTH_CHECKPOINT": str(self.folder / "depth.safetensors"),
        }


@pytest.fixture
def stub(tmp_path, monkeypatch):
    monkeypatch.setenv("PYTHONPATH", str(SAMPLES))
    stub = Stub(tmp_path / "faux worker")  # un espace dans le chemin, comme sur un PC
    yield stub
    stub.release()  # aucun faux calcul ne survit au test


def local_launcher(server, stub, **options) -> Launcher:
    runner = make_runner(stub.env(), server.storage)
    return Launcher(server.sessions, server.storage, runner, **options)


def tick_until_closed(launcher, server, capture_id) -> str:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        launcher.tick()
        state = server.task(capture_id).state
        if state not in ("queued", "running"):
            return state
        time.sleep(0.05)
    pytest.fail("la tâche est restée en cours")


def wait_for_exit(launcher, job_id) -> None:
    deadline = time.monotonic() + 60
    while launcher.runner.poll(job_id)[0] == "running":
        assert time.monotonic() < deadline
        time.sleep(0.05)


def wait_for_call(stub) -> None:
    deadline = time.monotonic() + 60
    while not (stub.folder / "calls.jsonl").exists():
        assert time.monotonic() < deadline
        time.sleep(0.05)


def test_success_runs_the_worker_on_the_segment_folders(server, stub):
    mission_id, capture_id = server.deposit()
    stub.set("succeed")
    storage = server.storage

    assert tick_until_closed(local_launcher(server, stub), server, capture_id) == "succeeded"

    assert server.mission(mission_id) == "done"
    [call] = stub.calls()
    assert call == {
        "--input": str(storage.input(capture_id)),
        "--output": str(storage.output(capture_id)),
        "--work": str(storage.work(capture_id)),
        "--save-dir": str(storage.save(capture_id)),
        "--checkpoint": str(stub.folder / "pose.pt"),
        "--depth-checkpoint": str(stub.folder / "depth.safetensors"),
    }
    # Les fichiers de calcul sont effacés ; la vidéo et les résultats restent.
    assert not storage.work(capture_id).exists() and not storage.save(capture_id).exists()
    assert (storage.input(capture_id) / "video.mp4").is_file()
    assert (storage.output(capture_id) / "report.json").is_file()
    assert "faux calcul" in (storage.capture(capture_id) / "worker.log").read_text(
        "utf-8", "ignore"
    )


def test_refusal_frees_the_mission_and_shows_the_reason(server, stub):
    mission_id, capture_id = server.deposit()
    stub.set("reject")

    assert tick_until_closed(local_launcher(server, stub), server, capture_id) == "rejected"

    with TestClient(create_app(server.storage)) as client:
        mission = client.get(f"/api/missions/{mission_id}").json()
    assert mission["state"] == "free"
    assert mission["last_rejection"] == {"code": "no_motion", "message": "Avancez."}
    assert not server.storage.work(capture_id).exists()
    assert (server.storage.input(capture_id) / "video.mp4").is_file()


@pytest.mark.parametrize(
    "behaviour, code",
    [("fail", "internal_error"), ("crash", "no_report"), ("no_manifest", "incomplete_result")],
)
def test_failure_then_retry_resumes_in_the_same_work_folder(server, stub, behaviour, code):
    mission_id, capture_id = server.deposit()
    stub.set(behaviour)
    launcher = local_launcher(server, stub)

    assert tick_until_closed(launcher, server, capture_id) == "failed"

    failed = server.task(capture_id)
    assert failed.code == code
    assert server.mission(mission_id) == "computing"
    stage = server.storage.work(capture_id) / "frames" / "stage.json"
    assert stage.is_file()
    assert (server.storage.input(capture_id) / "video.mp4").is_file()

    cli.main(["retry", capture_id])
    assert server.task(capture_id).state == "queued"
    assert stage.is_file()
    stub.set("succeed")

    assert tick_until_closed(launcher, server, capture_id) == "succeeded"
    assert server.task(capture_id).id != failed.id
    assert server.mission(mission_id) == "done"
    first, second = stub.calls()
    assert first["--work"] == second["--work"]


def test_an_old_report_never_closes_a_new_launch(server, stub):
    _, capture_id = server.deposit()
    stub.set("fail")
    launcher = local_launcher(server, stub)
    tick_until_closed(launcher, server, capture_id)
    cli.main(["retry", capture_id])
    stub.set("crash")

    assert tick_until_closed(launcher, server, capture_id) == "failed"
    assert server.task(capture_id).code == "no_report"


def test_retry_command_refuses_a_task_that_did_not_fail(server):
    _, capture_id = server.deposit()

    with pytest.raises(SystemExit, match="not_failed"):
        cli.main(["retry", capture_id])


def test_a_restarted_launcher_follows_the_running_job(server, stub):
    mission_id, capture_id = server.deposit()
    stub.set("wait")
    first = local_launcher(server, stub)
    first.tick()
    wait_for_call(stub)

    second = local_launcher(server, stub)  # le premier lanceur n'existe plus
    second.tick()

    task = server.task(capture_id)
    assert (task.state, task.stage) == ("running", "frames")
    stub.release()
    assert tick_until_closed(second, server, capture_id) == "succeeded"
    assert server.mission(mission_id) == "done"
    assert len(stub.calls()) == 1
    first.runner._children.popitem()[1].wait()


@pytest.mark.parametrize("behaviour, expected", [("succeed", "succeeded"), ("crash", "failed")])
def test_a_job_that_ended_while_the_launcher_was_off_is_closed(server, stub, behaviour, expected):
    _, capture_id = server.deposit()
    stub.set(behaviour)
    first = local_launcher(server, stub)
    first.tick()
    wait_for_exit(first, server.task(capture_id).job_id)

    local_launcher(server, stub).tick()

    assert server.task(capture_id).state == expected


def test_a_task_claimed_but_never_launched_is_not_stuck(server, stub):
    _, capture_id = server.deposit()
    states.claim_next_task(server.sessions)  # arrêt avant le lancement

    local_launcher(server, stub).tick()

    task = server.task(capture_id)
    assert (task.state, task.code) == ("failed", "no_report")


def test_a_job_over_the_maximum_duration_is_stopped(server, stub):
    mission_id, capture_id = server.deposit()
    stub.set("wait")
    launcher = local_launcher(server, stub, max_duration=timedelta(0))
    launcher.tick()
    wait_for_call(stub)
    job_id = server.task(capture_id).job_id

    launcher.tick()

    task = server.task(capture_id)
    assert (task.state, task.code) == ("failed", "timeout")
    assert launcher.runner.poll(job_id)[0] == "lost"
    assert server.mission(mission_id) == "computing"
    assert server.storage.work(capture_id).exists()


def test_a_missing_worker_command_fails_the_task(server, stub):
    _, capture_id = server.deposit()
    env = stub.env() | {"VIALO_WORKER_COMMAND": "vialo-worker-absent"}
    runner = make_runner(env, server.storage)

    Launcher(server.sessions, server.storage, runner).tick()

    assert server.task(capture_id).code == "launch_failed"


def test_a_process_is_recognised_by_its_start_date():
    import os

    mark = processes.start_mark(os.getpid())

    assert mark and processes.start_mark(os.getpid()) == mark
    assert processes.start_mark(2**22 + 12345) is None


def test_the_worker_command_keeps_paths_with_spaces():
    line = '"C:/Mes outils/python" -m worker' if sys.platform == "win32" else "'/a b/python' -m w"

    assert len(split_command(line)) == 3
    assert " " in split_command(line)[0]
