import os

import pytest
from samples import write_scene, write_video
from vialo_api import reception, settings, states
from vialo_api.db import open_database
from vialo_api.models import Capture, Mission, Task
from vialo_api.storage import Storage


@pytest.fixture(autouse=True)
def isolated_settings(monkeypatch, tmp_path):
    """Aucun test ne lit le `.env` du PC ni n'écrit dans ses données."""
    for name in list(os.environ):
        if name.startswith(("VIALO_", "RUNPOD_")):
            monkeypatch.delenv(name)
    monkeypatch.setattr(settings, "ENV_FILE", tmp_path / "absent.env")
    monkeypatch.setenv("VIALO_DATA_DIR", str(tmp_path / "server"))


@pytest.fixture
def storage(tmp_path) -> Storage:
    return Storage(tmp_path / "server")


@pytest.fixture
def sessions(storage):
    return open_database(storage)


@pytest.fixture
def fake_scene(tmp_path):
    return write_scene(tmp_path / "scene-essai", "22222222-2222-2222-2222-222222222222")


class Server:
    """Raccourcis pour déposer une vidéo et lire où en est son calcul."""

    def __init__(self, tmp_path, storage, sessions):
        self.tmp_path = tmp_path
        self.storage = storage
        self.sessions = sessions
        self.count = 0

    def deposit(self) -> tuple[str, str]:
        """(mission, morceau)"""
        self.count += 1
        video = write_video(self.tmp_path / f"depot-{self.count}.mp4")
        mission_id, [received] = reception.deposit_videos(self.sessions, self.storage, [video])
        return mission_id, received.capture_id

    def task(self, capture_id: str) -> Task:
        with self.sessions.begin() as session:
            return states.latest_task(session, capture_id)

    def mission(self, mission_id: str) -> str:
        with self.sessions.begin() as session:
            return session.get_one(Mission, mission_id).state

    def scene_id(self, capture_id: str) -> str | None:
        with self.sessions.begin() as session:
            return session.get_one(Capture, capture_id).active_scene_id


@pytest.fixture
def server(tmp_path, storage, sessions) -> Server:
    return Server(tmp_path, storage, sessions)
