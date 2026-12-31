"""Mode `fake` : aucun calcul, la scène toute prête d'un dossier sert de résultat."""

import json
import shutil
from datetime import UTC, datetime
from pathlib import Path

from vialo_api.formats import (
    MANIFEST_FILE,
    PREVIEWS_DIR,
    REPORT_FILE,
    SCENE_FILE,
    SCHEMA_VERSION,
)
from vialo_api.settings import SettingsError
from vialo_api.storage import Storage, write_atomic

from .base import JobState, remove_compute_files


class FakeRunner:
    def __init__(self, storage: Storage, scene: Path):
        if not (scene / MANIFEST_FILE).is_file():
            raise SettingsError(f"VIALO_FAKE_SCENE : pas de {MANIFEST_FILE} dans {scene}")
        self.storage = storage
        self.scene = scene

    def start(self, capture_id: str) -> str:
        output = self.storage.output(capture_id)
        output.mkdir(parents=True, exist_ok=True)
        for name in (REPORT_FILE, MANIFEST_FILE):
            (output / name).unlink(missing_ok=True)
        manifest = json.loads((self.scene / MANIFEST_FILE).read_text(encoding="utf-8"))
        shutil.copyfile(self.scene / manifest["scene_file"], output / SCENE_FILE)
        shutil.rmtree(output / PREVIEWS_DIR, ignore_errors=True)
        if (self.scene / PREVIEWS_DIR).is_dir():
            shutil.copytree(self.scene / PREVIEWS_DIR, output / PREVIEWS_DIR)
        # La scène prend l'identifiant de ce morceau.
        manifest |= {"capture_id": capture_id, "scene_file": SCENE_FILE}
        write_atomic(output / MANIFEST_FILE, json.dumps(manifest, indent=2))
        report = {
            "schema_version": SCHEMA_VERSION,
            "capture_id": capture_id,
            "status": "succeeded",
            "code": None,
            "message": None,
            "finished_at": datetime.now(UTC).isoformat(),
            "stages": [],
        }
        write_atomic(output / REPORT_FILE, json.dumps(report, indent=2))
        return f"fake:{capture_id}"

    def poll(self, job_id: str) -> tuple[JobState, str | None]:
        capture_id = job_id.split(":")[1]
        done = (self.storage.output(capture_id) / REPORT_FILE).is_file()
        return ("finished" if done else "lost"), None

    def fetch(self, capture_id: str) -> None:
        pass  # output/ est déjà sur le serveur

    def cancel(self, job_id: str) -> None:
        pass  # rien ne tourne

    def cleanup(self, capture_id: str) -> None:
        remove_compute_files(self.storage, capture_id)
