import os

import pytest

from vialo_api import settings
from vialo_api.db import open_database
from vialo_api.storage import Storage


@pytest.fixture(autouse=True)
def isolated_settings(monkeypatch, tmp_path):
    """Aucun test ne lit le `.env` du PC ni n'écrit dans ses données."""
    for name in list(os.environ):
        if name.startswith("VIALO_"):
            monkeypatch.delenv(name)
    monkeypatch.setattr(settings, "ENV_FILE", tmp_path / "absent.env")
    monkeypatch.setenv("VIALO_DATA_DIR", str(tmp_path / "server"))


@pytest.fixture
def storage(tmp_path) -> Storage:
    return Storage(tmp_path / "server")


@pytest.fixture
def sessions(storage):
    return open_database(storage)
