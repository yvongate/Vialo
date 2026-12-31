"""Réception d'un morceau : la même pour la commande de dépôt et pour l'envoi du téléphone."""

import os
import shutil
from dataclasses import dataclass
from pathlib import Path

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from . import states
from .db import Sessions
from .formats import CAPTURE_FILE, VIDEO_STEM, CaptureFile, Location
from .models import DIRECTIONS, Capture, Mission, new_id
from .storage import Storage, write_atomic
from .video import VideoRefused, check_video


@dataclass(frozen=True)
class Received:
    capture_id: str
    refusal: tuple[str, str] | None = None  # (code, message)


def _location(
    latitude: float | None, longitude: float | None, heading_deg: float | None
) -> Location | None:
    """Une position incomplète ou impossible est ignorée : le worker refuserait la fiche."""
    if latitude is None or longitude is None:
        return None
    if heading_deg is not None:
        heading_deg %= 360
        heading_deg = heading_deg if 0 <= heading_deg < 360 else None
    try:
        return Location(latitude=latitude, longitude=longitude, heading_deg=heading_deg)
    except ValidationError:
        return None


def receive_capture(
    sessions: Sessions,
    storage: Storage,
    *,
    mission_id: str,
    reservation_id: str,
    direction: str,
    position: int,
    segment_count: int,
    source: Path,
    suffix: str | None = None,
    move: bool = False,
    latitude: float | None = None,
    longitude: float | None = None,
    heading_deg: float | None = None,
) -> Received:
    """Range la vidéo sans la modifier, écrit sa fiche, la vérifie et l'enregistre.

    `move` déplace le fichier d'origine au lieu de le copier. `suffix` (`.mp4` ou `.mov`) sert
    quand `source` n'a pas d'extension. La vidéo est gardée même refusée.
    """
    if direction not in DIRECTIONS or position < 0 or segment_count < 1:
        raise ValueError("direction, position ou segment_count hors limites")
    with sessions.begin() as session:
        if session.get(Mission, mission_id) is None:
            raise states.StateError("mission_not_found", "Cette mission n'existe pas.")
        same_segment = select(Capture.id).where(
            Capture.reservation_id == reservation_id,
            Capture.direction == direction,
            Capture.position == position,
        )
        if session.scalars(same_segment).first():
            raise states.StateError("already_received", "Ce morceau est déjà reçu.")

    capture_id = new_id()
    folder = storage.input(capture_id)
    folder.mkdir(parents=True)
    extension = ".mov" if (suffix or source.suffix).lower() == ".mov" else ".mp4"
    video = folder / f"{VIDEO_STEM}{extension}"
    partial = folder / f"{video.name}.part"
    (shutil.move if move else shutil.copyfile)(source, partial)
    os.replace(partial, video)

    location = _location(latitude, longitude, heading_deg)
    sheet = CaptureFile(capture_id=capture_id, location=location)
    write_atomic(folder / CAPTURE_FILE, sheet.model_dump_json(indent=2))

    try:
        check_video(video)
        refusal = None
    except VideoRefused as refused:
        refusal = (refused.code, refused.message)

    capture = Capture(
        id=capture_id,
        mission_id=mission_id,
        reservation_id=reservation_id,
        direction=direction,
        position=position,
        segment_count=segment_count,
        latitude=location.latitude if location else None,
        longitude=location.longitude if location else None,
        heading_deg=location.heading_deg if location else None,
    )
    try:
        states.record_capture(sessions, capture, refusal)
    except IntegrityError:
        # Le même morceau est arrivé par ailleurs depuis la vérification ci-dessus : rien ne
        # reste de celui-ci, et une vidéo déplacée retourne d'où elle vient.
        if move:
            shutil.move(video, source)
        shutil.rmtree(storage.capture(capture_id))
        raise states.StateError("already_received", "Ce morceau est déjà reçu.") from None
    return Received(capture_id, refusal)


def deposit_videos(
    sessions: Sessions,
    storage: Storage,
    videos: list[Path],
    mission_id: str | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    heading_deg: float | None = None,
) -> tuple[str, list[Received]]:
    """Dépose les morceaux d'une mission, dans l'ordre. S'arrête au premier refus.

    Sans mission donnée, en crée une d'essai.
    """
    for video in videos:
        if not video.is_file():
            raise states.StateError("video_not_found", f"Vidéo introuvable : {video}")
    mission_id = mission_id or states.create_trial_mission(sessions)
    reservation_id = states.reserve_mission(sessions, mission_id)
    received = []
    try:
        for position, video in enumerate(videos):
            received.append(
                receive_capture(
                    sessions,
                    storage,
                    mission_id=mission_id,
                    reservation_id=reservation_id,
                    direction="out",
                    position=position,
                    segment_count=len(videos),
                    source=video,
                    latitude=latitude,
                    longitude=longitude,
                    heading_deg=heading_deg,
                )
            )
            if received[-1].refusal:
                break
    except BaseException:
        states.release_mission(sessions, mission_id, reservation_id)
        raise
    return mission_id, received
