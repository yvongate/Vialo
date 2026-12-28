"""Fichiers échangés avec l'extérieur : seul contrat public du worker (AD-1, AD-5)."""

from typing import Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

SCHEMA_VERSION = 1


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid")
    schema_version: Literal[1] = SCHEMA_VERSION


class GeoPoint(BaseModel):
    model_config = ConfigDict(extra="forbid")
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    heading_deg: float | None = Field(default=None, ge=0, lt=360)


class Capture(Contract):
    """capture.json : fourni avec la vidéo."""

    capture_id: UUID
    location: GeoPoint | None = None
    camera_height_m: float = Field(default=1.5, gt=0)


class PathPoint(BaseModel):
    """Caméra dans le repère publié : Y vers le haut, main droite, regard vers -Z."""

    model_config = ConfigDict(extra="forbid")
    time_s: float = Field(ge=0)
    position: tuple[float, float, float]
    quaternion_xyzw: tuple[float, float, float, float]


class Manifest(Contract):
    """manifest.json : tout ce que la visionneuse doit savoir de la scène."""

    capture_id: UUID
    scene_file: str
    path: list[PathPoint] = Field(min_length=2)
    horizontal_fov_deg: float = Field(gt=0, lt=180)
    vertical_fov_deg: float = Field(gt=0, lt=180)
    scale_source: Literal["estimated", "gps"]
    location: GeoPoint | None = None
    anonymized: bool


class StageReport(BaseModel):
    name: str
    seconds: float
    reused: bool
    metrics: dict[str, float | int | str | bool] = {}


class Report(Contract):
    """report.json : toujours écrit, même après un refus ou une panne."""

    capture_id: UUID | None = None
    status: Literal["succeeded", "partial", "rejected", "failed"]
    code: str | None = None
    message: str | None = None
    finished_at: AwareDatetime
    stages: list[StageReport] = []


class Rejected(Exception):
    """La vidéo ne convient pas. Relancer la même vidéo ne servirait à rien."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message
