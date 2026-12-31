"""E03-REQ-01 à 03 et 06 : le dépôt par la commande et la réception d'un morceau."""

import json

import pytest
from samples import write_video
from sqlalchemy import select

from vialo_api import cli, reception, states
from vialo_api.models import Capture, Mission, Task


def deposit(capsys, *arguments) -> tuple[int, dict]:
    with pytest.raises(SystemExit) as stop:
        cli.main(["deposit", *map(str, arguments)])
    out = capsys.readouterr().out
    return stop.value.code, json.loads(out) if out else {}


def tasks(sessions) -> list[Task]:
    with sessions.begin() as session:
        return list(session.scalars(select(Task)))


def mission_state(sessions, mission_id) -> str:
    with sessions.begin() as session:
        return session.get_one(Mission, mission_id).state


def test_deposit_keeps_the_video_and_queues_a_task(tmp_path, capsys, storage, sessions):
    video = write_video(tmp_path / "salon.mp4", 46.0)

    code, result = deposit(capsys, video)

    assert code == 0
    [capture_id] = result["captures"]
    stored = storage.input(capture_id) / "video.mp4"
    assert stored.read_bytes() == video.read_bytes()
    assert video.exists()
    assert sorted(path.name for path in stored.parent.iterdir()) == ["capture.json", "video.mp4"]
    sheet = json.loads((stored.parent / "capture.json").read_text(encoding="utf-8"))
    assert sheet == {
        "schema_version": 1,
        "capture_id": capture_id,
        "location": None,
        "camera_height_m": 1.5,
    }
    mission = result["mission"]
    assert mission["state"] == "computing"
    assert mission["name"].startswith("Mission d'essai")
    assert mission["length_m"] == 0
    assert mission["captures"] == [
        {
            "id": capture_id,
            "direction": "out",
            "position": 0,
            "task_state": "queued",
            "task_stage": None,
            "scene_id": None,
        }
    ]


def test_mov_keeps_its_extension_and_location_goes_to_the_sheet(tmp_path, capsys, storage):
    video = write_video(tmp_path / "RUE.MOV", brand=b"qt  ")

    _, result = deposit(
        capsys, video, "--latitude", "48.85", "--longitude", "2.35", "--heading", "-90"
    )

    folder = storage.input(result["captures"][0])
    assert (folder / "video.mov").is_file()
    sheet = json.loads((folder / "capture.json").read_text(encoding="utf-8"))
    assert sheet["location"] == {"latitude": 48.85, "longitude": 2.35, "heading_deg": 270}


@pytest.mark.parametrize(
    "position",
    [["--latitude", "48.85"], ["--latitude", "95", "--longitude", "2"]],
)
def test_incomplete_or_impossible_location_is_left_out(tmp_path, capsys, storage, position):
    _, result = deposit(capsys, write_video(tmp_path / "a.mp4"), *position)

    sheet = storage.input(result["captures"][0]) / "capture.json"
    assert json.loads(sheet.read_text(encoding="utf-8"))["location"] is None


@pytest.mark.parametrize(
    "content, code",
    [("long", "video_too_long"), ("text", "unsupported_format")],
)
def test_refused_video_frees_the_mission_without_computing(
    tmp_path, capsys, storage, sessions, content, code
):
    video = tmp_path / "v.mp4"
    if content == "long":
        write_video(video, 90.0)
    else:
        video.write_text("un texte, pas une vidéo", encoding="utf-8")

    exit_code, result = deposit(capsys, video)

    assert exit_code == 2
    mission = result["mission"]
    assert mission["state"] == "free"
    assert mission["captures"] == []
    assert mission["last_rejection"]["code"] == code
    assert mission["last_rejection"]["message"]
    assert [(task.state, task.code) for task in tasks(sessions)] == [("rejected", code)]
    assert states.claim_next_task(sessions) is None
    stored = storage.input(result["captures"][0]) / "video.mp4"
    assert stored.read_bytes() == video.read_bytes()


def test_tasks_wait_for_the_last_expected_segment(tmp_path, storage, sessions):
    mission_id = states.create_trial_mission(sessions)
    reservation_id = states.reserve_mission(sessions, mission_id)

    def receive(direction, position):
        return reception.receive_capture(
            sessions,
            storage,
            mission_id=mission_id,
            reservation_id=reservation_id,
            direction=direction,
            position=position,
            segment_count=2,
            source=write_video(tmp_path / f"{direction}{position}.mp4"),
        )

    back = receive("back", 0)
    assert mission_state(sessions, mission_id) == "reserved"
    assert tasks(sessions) == []

    out = receive("out", 0)
    assert mission_state(sessions, mission_id) == "computing"
    queued = [states.claim_next_task(sessions)]
    assert [task.state for task in tasks(sessions)] == ["running", "queued"]
    assert queued[0].capture_id == out.capture_id  # l'aller d'abord
    assert back.capture_id != out.capture_id


def test_second_segment_refused_frees_the_mission(tmp_path, capsys, storage, sessions):
    good = write_video(tmp_path / "a.mp4")
    long = write_video(tmp_path / "b.mp4", 75.0)

    code, result = deposit(capsys, good, long)

    assert code == 2
    assert result["mission"]["state"] == "free"
    assert [task.state for task in tasks(sessions)] == ["rejected"]
    assert all((storage.input(c) / "video.mp4").is_file() for c in result["captures"])


def test_upload_is_moved_and_late_segment_is_kept_without_computing(tmp_path, storage, sessions):
    mission_id = states.create_trial_mission(sessions)
    reservation_id = states.reserve_mission(sessions, mission_id)
    states.release_mission(sessions, mission_id, reservation_id)  # abandon pendant l'envoi
    upload = write_video(tmp_path / "0a1b2c")
    content = upload.read_bytes()

    received = reception.receive_capture(
        sessions,
        storage,
        mission_id=mission_id,
        reservation_id=reservation_id,
        direction="out",
        position=0,
        segment_count=1,
        source=upload,
        suffix=".mov",
        move=True,
    )

    assert not upload.exists()
    assert (storage.input(received.capture_id) / "video.mov").read_bytes() == content
    assert mission_state(sessions, mission_id) == "free"
    assert tasks(sessions) == []


def test_same_segment_is_not_received_twice(tmp_path, storage, sessions):
    mission_id = states.create_trial_mission(sessions)
    fields = {
        "mission_id": mission_id,
        "reservation_id": states.reserve_mission(sessions, mission_id),
        "direction": "out",
        "position": 0,
        "segment_count": 2,
        "source": write_video(tmp_path / "a.mp4"),
    }
    reception.receive_capture(sessions, storage, **fields)

    with pytest.raises(states.StateError) as error:
        reception.receive_capture(sessions, storage, **fields)

    assert error.value.code == "already_received"
    with sessions.begin() as session:
        assert len(list(session.scalars(select(Capture)))) == 1


def test_deposit_on_a_given_mission(tmp_path, capsys, sessions):
    mission_id = states.create_trial_mission(sessions)

    _, result = deposit(capsys, write_video(tmp_path / "a.mp4"), "--mission", mission_id)

    assert result["mission"]["id"] == mission_id
    # Déjà en calcul : un autre dépôt est refusé.
    code, _ = deposit(capsys, write_video(tmp_path / "b.mp4"), "--mission", mission_id)
    assert code == 1
    assert len(tasks(sessions)) == 1


@pytest.mark.parametrize(
    "arguments", [["absent.mp4"], ["a.mp4", "--mission", "11111111-1111-1111-1111-111111111111"]]
)
def test_impossible_deposit_changes_nothing(
    tmp_path, capsys, monkeypatch, storage, sessions, arguments
):
    write_video(tmp_path / "a.mp4")
    monkeypatch.chdir(tmp_path)

    code, _ = deposit(capsys, *arguments)

    assert code == 1
    with sessions.begin() as session:
        assert list(session.scalars(select(Mission))) == []
    assert not (storage.root / "captures").exists()


def test_a_failed_copy_gives_the_mission_back(tmp_path, monkeypatch, storage, sessions):
    def disk_full(*_args):
        raise OSError("disque plein")

    mission_id = states.create_trial_mission(sessions)
    monkeypatch.setattr(reception.shutil, "copyfile", disk_full)

    with pytest.raises(OSError):
        reception.deposit_videos(
            sessions, storage, [write_video(tmp_path / "a.mp4")], mission_id=mission_id
        )

    assert mission_state(sessions, mission_id) == "free"


@pytest.mark.parametrize("move", [True, False])
def test_two_receptions_of_the_same_segment_at_once_keep_one(
    tmp_path, monkeypatch, storage, sessions, move
):
    mission_id = states.create_trial_mission(sessions)
    reservation_id = states.reserve_mission(sessions, mission_id)
    first, second = (write_video(tmp_path / name) for name in ("a.mp4", "b.mp4"))
    content = first.read_bytes()

    def receive(source):
        return reception.receive_capture(
            sessions,
            storage,
            mission_id=mission_id,
            reservation_id=reservation_id,
            direction="out",
            position=0,
            segment_count=1,
            source=source,
            move=move,
        )

    check = reception.check_video

    def the_other_one_arrives_meanwhile(video):
        monkeypatch.setattr(reception, "check_video", check)
        receive(second)
        check(video)

    monkeypatch.setattr(reception, "check_video", the_other_one_arrives_meanwhile)

    with pytest.raises(states.StateError) as refused:
        receive(first)

    assert refused.value.code == "already_received"
    assert len(list((storage.root / "captures").iterdir())) == 1
    assert first.read_bytes() == content  # une vidéo déplacée est revenue
    assert len(tasks(sessions)) == 1
