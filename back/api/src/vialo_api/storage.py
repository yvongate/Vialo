"""Rangement des fichiers dans le dossier des données.

captures/<capture_id>/input    video.mp4 ou video.mov, capture.json (jamais effacés)
captures/<capture_id>/output   report.json, manifest.json, scene.spz, aperçus
captures/<capture_id>/work     étapes reprenables
captures/<capture_id>/save     entraînement en cours
scenes/<scene_id>              manifest.json, scene.spz, preview.jpg
uploads/                       envois tus en cours
"""

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Storage:
    root: Path

    @property
    def database(self) -> Path:
        return self.root / "db.sqlite"

    @property
    def uploads(self) -> Path:
        return self.root / "uploads"

    def capture(self, capture_id: str) -> Path:
        return self.root / "captures" / capture_id

    def input(self, capture_id: str) -> Path:
        return self.capture(capture_id) / "input"

    def output(self, capture_id: str) -> Path:
        return self.capture(capture_id) / "output"

    def work(self, capture_id: str) -> Path:
        return self.capture(capture_id) / "work"

    def save(self, capture_id: str) -> Path:
        return self.capture(capture_id) / "save"

    def scene(self, scene_id: str) -> Path:
        return self.root / "scenes" / scene_id


def write_atomic(path: Path, text: str) -> None:
    """Le fichier n'apparaît sous son nom qu'une fois complet."""
    partial = path.with_name(f"{path.name}.part")
    partial.write_text(text, encoding="utf-8")
    os.replace(partial, path)
