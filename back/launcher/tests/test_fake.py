"""E03-REQ-04, 05 et 10 : la file et le mode `fake`."""

import json
import shutil

import pytest
from fastapi.testclient import TestClient
from samples import write_video
from vialo_api import reception, states
from vialo_api.app import create_app

from vialo_launcher import cli
from vialo_launcher.loop import Launcher
from vialo_launcher.runners import make_runner


def fake_launcher(server, scene) -> Launcher:
    env = {"VIALO_RUNNER": "fake", "VIALO_FAKE_SCENE": str(scene)}
    return Launcher(server.sessions, server.storage, make_runner(env, server.storage))


@pytest.mark.parametrize("previews", [True, False])
def test_the_command_publishes_the_fake_scene(monkeypatch, server, fake_scene, previews):
    if not previews:
        shutil.rmtree(fake_scene / "previews")
    mission_id, capture_id = server.deposit()
    monkeypatch.setenv("VIALO_RUNNER", "fake")
    monkeypatch.setenv("VIALO_FAKE_SCENE", str(fake_scene))

    cli.main(["run", "--until-idle", "--interval", "0"])

    with TestClient(create_app(server.storage)) as client:
        mission = client.get(f"/api/missions/{mission_id}").json()
        assert mission["state"] == "done"
        base = f"/api/scenes/{mission['captures'][0]['scene_id']}"
        manifest = client.get(f"{base}/manifest.json").json()
        expected = json.loads((fake_scene / "manifest.json").read_text(encoding="utf-8"))
        assert manifest == expected | {"capture_id": capture_id}  # sous l'identifiant du morceau
        scene = client.get(f"{base}/scene.spz")
        assert scene.content == (fake_scene / "scene.spz").read_bytes()
        assert client.get(f"{base}/preview.jpg").status_code == (200 if previews else 404)


def test_one_task_at_a_time_oldest_first(server, fake_scene):
    _, first = server.deposit()
    _, second = server.deposit()
    launcher = fake_launcher(server, fake_scene)

    def states_of():
        return server.task(first).state, server.task(second).state

    assert launcher.tick()
    assert states_of() == ("running", "queued")
    assert launcher.tick()
    assert states_of() == ("succeeded", "queued")
    assert launcher.tick()
    assert states_of() == ("succeeded", "running")
    assert launcher.tick()
    assert states_of() == ("succeeded", "succeeded")
    assert not launcher.tick()


def test_a_street_in_three_pieces_is_computed_then_done_at_the_last(tmp_path, server, fake_scene):
    """E05-REQ-03 et 04."""
    mission_id = states.create_trial_mission(server.sessions)
    reservation_id = states.reserve_mission(server.sessions, mission_id)
    video = write_video(tmp_path / "morceau.mp4", seconds=40)
    captures = []
    for position in range(3):
        assert server.mission(mission_id) == "reserved"
        received = reception.receive_capture(
            server.sessions,
            server.storage,
            mission_id=mission_id,
            reservation_id=reservation_id,
            direction="out",
            position=position,
            segment_count=3,
            source=video,
        )
        captures.append(received.capture_id)
    assert server.mission(mission_id) == "computing"

    launcher = fake_launcher(server, fake_scene)
    while launcher.tick():
        is_over = all(server.task(c).state == "succeeded" for c in captures)
        assert server.mission(mission_id) == ("done" if is_over else "computing")

    assert server.mission(mission_id) == "done"
    with TestClient(create_app(server.storage)) as client:
        pieces = client.get(f"/api/missions/{mission_id}").json()["captures"]
    assert [p["position"] for p in pieces] == [0, 1, 2]
    assert [p["scene_id"] for p in pieces] == [server.scene_id(c) for c in captures]
    assert all(p["scene_id"] for p in pieces)


def test_a_launch_that_fails_marks_the_task_failed(server, fake_scene):
    mission_id, capture_id = server.deposit()
    launcher = fake_launcher(server, fake_scene)
    (fake_scene / "scene.spz").unlink()

    launcher.run(interval=0, until_idle=True)

    task = server.task(capture_id)
    assert (task.state, task.code) == ("failed", "launch_failed")
    assert server.mission(mission_id) == "computing"


@pytest.mark.parametrize(
    "env, word",
    [
        ({}, "VIALO_RUNNER"),
        ({"VIALO_RUNNER": "gpu"}, "VIALO_RUNNER"),
        ({"VIALO_RUNNER": "runpod"}, "runpod"),
        ({"VIALO_RUNNER": "fake"}, "VIALO_FAKE_SCENE"),
        ({"VIALO_RUNNER": "fake", "VIALO_FAKE_SCENE": "data/nulle-part"}, "manifest.json"),
        ({"VIALO_RUNNER": "local"}, "VIALO_CHECKPOINT"),
        ({"VIALO_RUNNER": "local", "VIALO_CHECKPOINT": "p.pt"}, "VIALO_DEPTH_CHECKPOINT"),
    ],
)
def test_bad_settings_stop_the_launcher_without_touching_the_queue(monkeypatch, server, env, word):
    _, capture_id = server.deposit()
    for name, value in env.items():
        monkeypatch.setenv(name, value)

    with pytest.raises(SystemExit, match=word):
        cli.main(["run", "--until-idle"])

    assert server.task(capture_id).state == "queued"
