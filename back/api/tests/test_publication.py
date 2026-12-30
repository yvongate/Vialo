"""E03-REQ-05 à 08 : ce que `report.json` change."""

import pytest
from PIL import Image
from samples import write_preview_image, write_report, write_scene, write_video
from sqlalchemy import select

from vialo_api import publication, reception, states
from vialo_api.models import Capture, Mission, Scene, Task


def running(tmp_path, storage, sessions, segments: int = 1):
    """Dépose une mission et prend sa première tâche."""
    videos = [write_video(tmp_path / f"{n}.mp4") for n in range(segments)]
    mission_id, _ = reception.deposit_videos(sessions, storage, videos)
    return mission_id, states.claim_next_task(sessions)


def get(sessions, model, key):
    with sessions.begin() as session:
        return session.get_one(model, key)


def all_of(sessions, model) -> list:
    with sessions.begin() as session:
        return list(session.scalars(select(model)))


def test_success_publishes_a_scene_and_finishes_the_mission(tmp_path, storage, sessions):
    mission_id, task = running(tmp_path, storage, sessions)
    output = write_scene(storage.output(task.capture_id), task.capture_id)
    write_report(output, task.capture_id)

    assert publication.close_task(sessions, storage, task.id) == "succeeded"

    [scene] = all_of(sessions, Scene)
    assert get(sessions, Capture, task.capture_id).active_scene_id == scene.id
    assert get(sessions, Mission, mission_id).state == "done"
    folder = storage.scene(scene.id)
    assert sorted(path.name for path in folder.iterdir()) == [
        "manifest.json",
        "preview.jpg",
        "scene.spz",
    ]
    assert (folder / "scene.spz").read_bytes() == (output / "scene.spz").read_bytes()
    with Image.open(folder / "preview.jpg") as photo:
        assert photo.size == (120, 80)
        red, green, blue = photo.getpixel((60, 40))
        assert red > 180 and green < 60 and blue < 60  # la vue de gauche
    # Clore à nouveau ne publie pas une seconde scène.
    assert publication.close_task(sessions, storage, task.id) == "succeeded"
    assert len(all_of(sessions, Scene)) == 1


@pytest.mark.parametrize("previews", ["none", "damaged", "not_three_views"])
def test_scene_is_published_without_photo(tmp_path, storage, sessions, previews):
    _, task = running(tmp_path, storage, sessions)
    output = write_scene(storage.output(task.capture_id), task.capture_id, previews=False)
    if previews == "damaged":
        (output / "previews").mkdir()
        (output / "previews" / "00001.jpg").write_bytes(b"\xff\xd8 abime")
    elif previews == "not_three_views":
        (output / "previews").mkdir()
        Image.new("RGB", (100, 50)).save(output / "previews" / "00001.jpg")
    write_report(output, task.capture_id)

    assert publication.close_task(sessions, storage, task.id) == "succeeded"

    [scene] = all_of(sessions, Scene)
    assert not (storage.scene(scene.id) / "preview.jpg").exists()


def test_a_damaged_preview_is_skipped(tmp_path):
    (tmp_path / "00001.jpg").write_bytes(b"abime")
    write_preview_image(tmp_path / "00002.jpg")

    assert publication.write_preview(tmp_path, tmp_path / "preview.jpg")


def test_mission_is_done_when_all_its_tasks_succeeded(tmp_path, storage, sessions):
    mission_id, task = running(tmp_path, storage, sessions, segments=2)
    for expected in ("computing", "done"):
        output = write_scene(storage.output(task.capture_id), task.capture_id)
        write_report(output, task.capture_id)
        publication.close_task(sessions, storage, task.id)
        assert get(sessions, Mission, mission_id).state == expected
        task = states.claim_next_task(sessions)
    assert task is None


@pytest.mark.parametrize(
    "damage",
    ["no_manifest", "empty_manifest", "other_capture", "no_scene", "empty_scene", "short_path"],
)
def test_success_without_a_usable_result_is_a_failure(tmp_path, storage, sessions, damage):
    mission_id, task = running(tmp_path, storage, sessions)
    other = "11111111-1111-1111-1111-111111111111"
    output = write_scene(
        storage.output(task.capture_id), other if damage == "other_capture" else task.capture_id
    )
    manifest = output / "manifest.json"
    if damage == "no_manifest":
        manifest.unlink()
    elif damage == "empty_manifest":
        manifest.write_bytes(b"")
    elif damage == "no_scene":
        (output / "scene.spz").unlink()
    elif damage == "empty_scene":
        (output / "scene.spz").write_bytes(b"")
    elif damage == "short_path":
        manifest.write_text(
            f'{{"schema_version":1,"capture_id":"{task.capture_id}",'
            '"scene_file":"scene.spz","path":[]}',
            encoding="utf-8",
        )
    write_report(output, task.capture_id)

    assert publication.close_task(sessions, storage, task.id) == "failed"

    assert get(sessions, Task, task.id).code == "incomplete_result"
    assert get(sessions, Mission, mission_id).state == "computing"
    assert all_of(sessions, Scene) == []
    assert not (storage.root / "scenes").exists()


@pytest.mark.parametrize(
    "report, code",
    [
        ({"status": "failed", "code": "internal_error", "message": "boum"}, "internal_error"),
        ({"status": "partial"}, "partial"),
        (None, "no_report"),
        ("{pas du json", "no_report"),
        ({"status": "succeeded", "schema_version": 2}, "no_report"),
        (
            {"status": "rejected", "capture_id": "11111111-1111-1111-1111-111111111111"},
            "wrong_report",
        ),
    ],
)
def test_failure_keeps_everything_and_the_mission_computing(
    tmp_path, storage, sessions, report, code
):
    mission_id, task = running(tmp_path, storage, sessions)
    output = write_scene(storage.output(task.capture_id), task.capture_id)
    if isinstance(report, str):
        (output / "report.json").write_text(report, encoding="utf-8")
    elif report is not None:
        fields = {"capture_id": task.capture_id} | report
        write_report(output, **fields)

    assert publication.close_task(sessions, storage, task.id) == "failed"

    closed = get(sessions, Task, task.id)
    assert closed.code == code and closed.message and closed.finished_at
    assert get(sessions, Mission, mission_id).state == "computing"
    assert (storage.input(task.capture_id) / "video.mp4").is_file()


def test_rejection_frees_the_mission_and_drops_the_other_segments(tmp_path, storage, sessions):
    mission_id, task = running(tmp_path, storage, sessions, segments=2)
    write_report(
        storage.output(task.capture_id),
        task.capture_id,
        "rejected",
        code="no_motion",
        message="Avancez en filmant.",
    )

    assert publication.close_task(sessions, storage, task.id) == "rejected"

    mission = get(sessions, Mission, mission_id)
    assert (mission.state, mission.reservation_id) == ("free", None)
    assert [(t.state, t.code) for t in all_of(sessions, Task)] == [("rejected", "no_motion")] * 2
    assert states.claim_next_task(sessions) is None


def test_retry_only_takes_a_failed_segment_of_a_live_mission(tmp_path, storage, sessions):
    mission_id, task = running(tmp_path, storage, sessions)
    with pytest.raises(states.StateError, match="panne"):
        states.retry_capture(sessions, task.capture_id)
    states.fail_task(sessions, task.id, "boum", "boum")

    new_id = states.retry_capture(sessions, task.capture_id)

    assert new_id != task.id
    again = states.claim_next_task(sessions)
    assert (again.id, again.capture_id) == (new_id, task.capture_id)
    assert get(sessions, Mission, mission_id).state == "computing"

    with pytest.raises(states.StateError, match="existe pas"):
        states.retry_capture(sessions, "inconnu")


def test_retry_refuses_a_released_mission(tmp_path, storage, sessions):
    mission_id, task = running(tmp_path, storage, sessions, segments=2)
    states.fail_task(sessions, task.id, "boum", "boum")
    second = states.claim_next_task(sessions)
    states.reject_task(sessions, second.id, "low_quality", "floue")

    assert get(sessions, Mission, mission_id).state == "free"
    with pytest.raises(states.StateError) as error:
        states.retry_capture(sessions, task.capture_id)
    assert error.value.code == "mission_released"


def test_only_one_task_runs_at_a_time(tmp_path, storage, sessions):
    _, first = running(tmp_path, storage, sessions, segments=2)

    assert states.claim_next_task(sessions) is None
    assert states.running_task(sessions).id == first.id
