"""E03-REQ-12 : l'état d'une mission et les fichiers d'une scène."""

import pytest
from fastapi.testclient import TestClient
from samples import write_report, write_scene, write_video

from vialo_api import cli, publication, reception, states
from vialo_api.app import create_app


@pytest.fixture
def client(storage):
    with TestClient(create_app(storage)) as client:
        yield client


def publish(tmp_path, storage, sessions, previews=True):
    mission_id, _ = reception.deposit_videos(sessions, storage, [write_video(tmp_path / "a.mp4")])
    task = states.claim_next_task(sessions)
    output = write_scene(storage.output(task.capture_id), task.capture_id, previews)
    write_report(output, task.capture_id)
    publication.close_task(sessions, storage, task.id)
    return mission_id, output


def test_done_mission_serves_its_scene(tmp_path, storage, sessions, client):
    mission_id, output = publish(tmp_path, storage, sessions)

    mission = client.get(f"/api/missions/{mission_id}").json()

    assert mission["state"] == "done"
    assert mission["line"] == {"type": "LineString", "coordinates": []}
    assert mission["author"] is None and mission["last_rejection"] is None
    [capture] = mission["captures"]
    assert capture["task_state"] == "succeeded"
    base = f"/api/scenes/{capture['scene_id']}"
    for name, kind in [
        ("manifest.json", "application/json"),
        ("scene.spz", "application/octet-stream"),
        ("preview.jpg", "image/jpeg"),
    ]:
        answer = client.get(f"{base}/{name}")
        assert answer.status_code == 200
        assert answer.headers["content-type"] == kind
        assert int(answer.headers["content-length"]) == len(answer.content) > 0
    assert client.get(f"{base}/scene.spz").content == (output / "scene.spz").read_bytes()


def test_missing_photo_and_other_files_are_not_found(tmp_path, storage, sessions, client):
    mission_id, _ = publish(tmp_path, storage, sessions, previews=False)
    scene_id = client.get(f"/api/missions/{mission_id}").json()["captures"][0]["scene_id"]
    base = f"/api/scenes/{scene_id}"
    (storage.scene(scene_id) / "report.json").write_text("{}", encoding="utf-8")

    for url in (
        f"{base}/preview.jpg",
        f"{base}/report.json",
        f"{base}/..%2F..%2Fdb.sqlite",
        "/api/scenes/11111111-1111-1111-1111-111111111111/scene.spz",
        "/api/scenes/pas-un-uuid/scene.spz",
        "/api/missions/11111111-1111-1111-1111-111111111111",
        "/api/missions/x",
    ):
        answer = client.get(url)
        assert answer.status_code == 404, url
        assert answer.json()["code"] == "not_found" and answer.json()["message"]
    assert client.get(f"{base}/scene.spz").status_code == 200


def test_a_free_mission_tells_why_the_video_was_refused(tmp_path, storage, sessions, client):
    video = write_video(tmp_path / "long.mp4", 90)
    mission_id, _ = reception.deposit_videos(sessions, storage, [video])

    mission = client.get(f"/api/missions/{mission_id}").json()

    assert mission["state"] == "free"
    assert mission["last_rejection"]["code"] == "video_too_long"


def test_the_server_listens_for_the_local_network(monkeypatch):
    started = {}
    monkeypatch.setattr(cli.uvicorn, "run", lambda app, **options: started.update(options))

    cli.main(["serve", "--port", "8123"])
    assert started == {"host": "0.0.0.0", "port": 8123}
    cli.main(["serve", "--host", "127.0.0.1"])
    assert started == {"host": "127.0.0.1", "port": 8000}
