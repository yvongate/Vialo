"""Ce que le serveur attend des fichiers et des étapes du worker.

Le serveur n'importe pas le code du worker (AD-1). Ces définitions sont sa copie du contrat ;
le test `back/launcher/tests/test_worker_link.py` les compare à `back/worker`.
"""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

SCHEMA_VERSION = 1
VIDEO_STEM = "video"
VIDEO_SUFFIXES = (".mp4", ".mov")
CAPTURE_FILE = "capture.json"
REPORT_FILE = "report.json"
MANIFEST_FILE = "manifest.json"
SCENE_FILE = "scene.spz"
PREVIEWS_DIR = "previews"
# Dans l'ordre où le worker les enchaîne.
STAGES = ("frames", "deblur", "poses", "depth", "splats", "export")


class Location(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    heading_deg: float | None = Field(default=None, ge=0, lt=360)


class CaptureFile(BaseModel):
    """capture.json, écrit par le serveur à côté de la vidéo."""

    schema_version: Literal[1] = SCHEMA_VERSION
    capture_id: UUID
    location: Location | None = None
    camera_height_m: float = Field(default=1.5, gt=0)


class WorkerReport(BaseModel):
    """report.json, écrit par le worker. Seuls les champs lus par le serveur sont décrits."""

    model_config = ConfigDict(extra="ignore")

    schema_version: Literal[1]
    capture_id: UUID | None = None
    status: Literal["succeeded", "partial", "rejected", "failed"]
    code: str | None = None
    message: str | None = None


class SceneManifest(BaseModel):
    """manifest.json : le minimum pour qu'une scène soit utilisable."""

    model_config = ConfigDict(extra="ignore")

    schema_version: Literal[1]
    capture_id: UUID
    scene_file: Literal["scene.spz"]
    path: list = Field(min_length=2)
