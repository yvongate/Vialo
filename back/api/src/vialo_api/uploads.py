"""L'envoi des vidéos par le téléphone : le protocole tus sur `/api/files` (AD-13).

`tuspyserver` reçoit les octets ; ici, on vérifie la réservation avant de créer l'envoi, puis on
remet la vidéo complète à la réception. L'identifiant d'un envoi commence par celui de l'essai :
la vidéo reste rattachée au bon essai, même si la rue a été libérée pendant l'envoi.
"""

import asyncio
import json
import logging
import os
import secrets
import time
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Header
from pydantic import BaseModel, Field, StringConstraints, ValidationError
from sqlalchemy import select
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from tuspyserver import create_tus_router
from tuspyserver.storage.local import LocalFileStorage

from . import states
from .db import Sessions
from .errors import ApiError
from .models import Capture, Mission
from .reception import receive_capture
from .storage import Storage

PREFIX = "api/files"
# Au-delà, un envoi ne reprend plus (410).
DAYS_TO_KEEP = 5
# Bien plus qu'un morceau d'une minute, même en haute définition.
MAX_SIZE = 2 * 1024**3
log = logging.getLogger(__name__)
EXTENSIONS = {"video/mp4": ".mp4", "video/quicktime": ".mov"}

# Des chiffres et rien d'autre : `int` accepterait aussi « +1 », « 1_0 » ou des espaces.
Rank = Annotated[str, StringConstraints(pattern=r"^(0|[1-9][0-9]{0,3})$")]
Count = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,3}$")]
Coordinate = Annotated[float | None, Field(allow_inf_nan=False)]


class UploadMetadata(BaseModel):
    """L'en-tête `Upload-Metadata`, comme dans `docs/contract.yaml`."""

    mission_id: UUID
    reservation_token: str = Field(min_length=1)
    direction: Literal["out", "back"]
    position: Rank
    segment_count: Count
    filename: str = Field(min_length=1)
    filetype: Literal["video/mp4", "video/quicktime"]
    latitude: Coordinate = None
    longitude: Coordinate = None
    heading_deg: Coordinate = None


def _metadata(values: dict) -> UploadMetadata:
    try:
        metadata = UploadMetadata.model_validate(values)
        if int(metadata.position) >= int(metadata.segment_count):
            raise ValueError("position hors des morceaux annoncés")
    except (ValidationError, ValueError):
        raise ApiError(
            422, "bad_metadata", "Les informations de l'envoi sont incomplètes ou mal formées."
        ) from None
    return metadata


def _reservation_of(sessions: Sessions, metadata: UploadMetadata) -> str:
    """L'essai que le jeton désigne, si ce morceau peut encore y entrer."""
    refused = ApiError(403, "bad_reservation", "Ce jeton n'est pas celui d'une réservation.")
    with sessions.begin() as session:
        mission = session.get(Mission, str(metadata.mission_id))
        expected = mission.reservation_token_hash if mission else None
        token = states.token_hash(metadata.reservation_token)
        if expected is None or not secrets.compare_digest(expected, token):
            raise refused
        received = select(Capture.id).where(
            Capture.reservation_id == mission.reservation_id,
            Capture.direction == metadata.direction,
            Capture.position == int(metadata.position),
        )
        if session.scalars(received).first():
            raise ApiError(409, "already_received", "Ce morceau est déjà reçu.")
        if mission.state not in ("reserved", "computing"):
            raise refused
        return mission.reservation_id


class UploadFiles(LocalFileStorage):
    """Les fichiers d'envoi de `tuspyserver`, écrits aussi sous Windows.

    La version 4.4.7 remplace sa fiche avec `os.rename`, qui échoue sous Windows quand la fiche
    existe déjà : aucun morceau n'avancerait.
    """

    async def write_info(self, uid: str, data: dict) -> None:
        def write() -> None:
            self._ensure_dir()
            path = self._info_path(uid)
            partial = f"{path}.tmp"
            with open(partial, "w", encoding="utf-8") as file:
                json.dump(data, file)
                file.flush()
                os.fsync(file.fileno())
            os.replace(partial, path)

        await asyncio.to_thread(write)


def purge_old_uploads(storage: Storage) -> None:
    """Efface les envois abandonnés ou expirés, que `tuspyserver` ne retire pas seul et dont la
    fiche porte le jeton de réservation en clair.

    Aucune vidéo reçue n'est là, et le téléphone garde la sienne jusqu'à sa réception (INV-3).
    """
    limit = time.time() - DAYS_TO_KEEP * 24 * 60 * 60
    uploads: dict[str, list[Path]] = {}
    for path in storage.uploads.rglob("*"):
        if path.is_file():  # la vidéo, sa fiche et son verrou portent le même début de nom
            uploads.setdefault(path.name.split(".")[0], []).append(path)
    for files in uploads.values():
        try:
            if max(path.stat().st_mtime for path in files) < limit:
                for path in files:
                    path.unlink()
        except OSError:
            log.warning("Envoi ancien impossible à effacer : %s", files[0], exc_info=True)


def upload_router(sessions: Sessions, storage: Storage) -> APIRouter:
    files = UploadFiles(str(storage.uploads))

    def before_create(
        upload_concat: str | None = Header(None),
        content_length: int | None = Header(None),
    ):
        def check(values: dict, upload: dict) -> None:
            # Ni assemblage, ni octets joints à la création : la réception ne les verrait pas.
            if upload_concat is not None or content_length:
                raise ApiError(422, "bad_request", "La demande est mal formée.")
            metadata = _metadata(values)
            if not 0 < (upload["size"] or 0) <= MAX_SIZE:
                raise ApiError(422, "bad_metadata", "La taille de la vidéo manque ou dépasse.")
            _reservation_of(sessions, metadata)

        return check

    def name_upload():
        def choose(values: dict) -> dict | None:
            if not values:  # la suite d'un envoi : son identifiant est dans l'adresse
                return None
            reservation_id = _reservation_of(sessions, _metadata(values))
            return {"uid": UUID(reservation_id).hex + uuid4().hex}

        return choose

    def when_complete():
        async def receive(path: str, values: dict) -> None:
            """Sort la vidéo du dossier des envois et la remet à la réception."""
            metadata = _metadata(values)
            uid = Path(path).name
            try:
                await asyncio.to_thread(
                    receive_capture,
                    sessions,
                    storage,
                    mission_id=str(metadata.mission_id),
                    reservation_id=str(UUID(hex=uid[:32])),
                    direction=metadata.direction,
                    position=int(metadata.position),
                    segment_count=int(metadata.segment_count),
                    source=Path(path),
                    suffix=EXTENSIONS[metadata.filetype],
                    move=True,
                    latitude=metadata.latitude,
                    longitude=metadata.longitude,
                    heading_deg=metadata.heading_deg,
                )
            except states.StateError as error:
                if error.code != "already_received":
                    raise
                return  # deux envois du même morceau : le second reste dans les envois
            await files.delete(uid)

        return receive

    return create_tus_router(
        prefix=PREFIX,
        files_dir=str(storage.uploads),
        storage=files,
        max_size=MAX_SIZE,
        days_to_keep=DAYS_TO_KEEP,
        pre_create_dep=before_create,
        file_dep=name_upload,
        upload_complete_dep=when_complete,
    )


class UnannouncedLength:
    """Le client Java envoie ses morceaux en flux, sans `Content-Length`.

    La bibliothèque exige cet en-tête sur un `PATCH` mais ne lit pas le corps avec : on en annonce
    un nul, sinon aucun envoi du téléphone ne passerait.
    """

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["path"].startswith(f"/{PREFIX}/"):
            headers = scope["headers"]
            if not any(name == b"content-length" for name, _ in headers):
                scope = {**scope, "headers": [*headers, (b"content-length", b"0")]}
        await self.app(scope, receive, send)


class LatestRequestWins:
    """La dernière demande sur un envoi arrête le `PATCH` encore ouvert.

    Une coupure du Wi-Fi ne ferme pas la connexion : le serveur attendrait la suite sans fin,
    sans noter les octets reçus. Quand le téléphone revient, sa demande fait écrire ces octets,
    puis obtient la bonne position.
    """

    def __init__(self, app: ASGIApp):
        self.app = app
        # Par envoi en cours d'écriture : (arrêter, terminé).
        self.running: dict[str, tuple[asyncio.Event, asyncio.Event]] = {}

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        uid, method = self._upload(scope)
        if uid is None:
            return await self.app(scope, receive, send)
        while uid in self.running:
            stop, done = self.running[uid]
            stop.set()
            await done.wait()
        if method != "PATCH":
            return await self.app(scope, receive, send)

        stop, done = self.running[uid] = (asyncio.Event(), asyncio.Event())

        async def interruptible() -> Message:
            reading = asyncio.ensure_future(receive())
            stopping = asyncio.ensure_future(stop.wait())
            finished, pending = await asyncio.wait(
                {reading, stopping}, return_when=asyncio.FIRST_COMPLETED
            )
            for waiting in pending:
                waiting.cancel()
            return reading.result() if reading in finished else {"type": "http.disconnect"}

        try:
            await self.app(scope, interruptible, send)
        finally:
            del self.running[uid]
            done.set()

    @staticmethod
    def _upload(scope: Scope) -> tuple[str | None, str]:
        """(identifiant, méthode) d'une demande sur un envoi existant."""
        if scope["type"] != "http":
            return None, ""
        head, _, uid = scope["path"].rpartition("/")
        # Le client Java peut annoncer un PATCH par cet en-tête.
        headers = dict(scope["headers"])
        method = headers.get(b"x-http-method-override", b"").decode("latin-1").upper()
        method = method or scope["method"]
        if head != f"/{PREFIX}" or not uid or method not in ("HEAD", "PATCH", "DELETE"):
            return None, method
        return uid, method
