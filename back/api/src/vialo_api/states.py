"""Les seules fonctions qui changent l'état d'une mission ou d'une tâche (AD-15).

Chacune fait sa transaction : la tâche, la scène et la mission changent ensemble ou pas du tout.
"""

import base64
import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import literal_column, select
from sqlalchemy.orm import Session

from .db import Sessions
from .models import Account, Capture, Mission, Scene, Task, new_id, now

# Une mission créée par la commande de dépôt : sans rue, elle ne compte pas dans les rues faites.
TRIAL_NAME = "Mission d'essai"
TRIAL_LINE = '{"type": "LineString", "coordinates": []}'


class StateError(Exception):
    """Demande impossible dans l'état actuel : un code stable et un message."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class TaskInfo:
    id: str
    capture_id: str
    state: str
    stage: str | None
    code: str | None
    message: str | None
    job_id: str | None
    created_at: datetime
    started_at: datetime | None


def _info(task: Task) -> TaskInfo:
    return TaskInfo(
        task.id,
        task.capture_id,
        task.state,
        task.stage,
        task.code,
        task.message,
        task.job_id,
        task.created_at,
        task.started_at,
    )


def latest_task(session: Session, capture_id: str) -> Task | None:
    return session.scalars(
        select(Task)
        .where(Task.capture_id == capture_id)
        .order_by(Task.created_at.desc(), literal_column("task.rowid").desc())
        .limit(1)
    ).first()


def reservation_captures(session: Session, reservation_id: str) -> list[Capture]:
    """Les morceaux d'un essai, l'aller puis le retour."""
    return list(
        session.scalars(
            select(Capture)
            .where(Capture.reservation_id == reservation_id)
            .order_by(Capture.direction.desc(), Capture.position)
        )
    )


def essay_captures(sessions: Sessions, capture_id: str) -> list[str]:
    """Les identifiants des morceaux de l'essai auquel appartient celui-ci, lui compris."""
    with sessions.begin() as session:
        reservation_id = session.get_one(Capture, capture_id).reservation_id
        return [capture.id for capture in reservation_captures(session, reservation_id)]


def _mission(session: Session, mission_id: str) -> Mission:
    mission = session.get(Mission, mission_id)
    if mission is None:
        raise StateError("mission_not_found", "Cette mission n'existe pas.")
    return mission


def _free(mission: Mission) -> None:
    mission.state = "free"
    mission.reservation_id = None
    mission.reservation_token_hash = None
    mission.account_id = None


def _queue(session: Session, capture_id: str) -> Task:
    task = Task(capture_id=capture_id)
    session.add(task)
    session.flush()  # une à la fois : l'ordre d'insertion départage deux dates égales
    return task


def create_trial_mission(sessions: Sessions) -> str:
    with sessions.begin() as session:
        mission = Mission(
            name=f"{TRIAL_NAME} du {now():%Y-%m-%d %H:%M} UTC",
            line_geojson=TRIAL_LINE,
            length_m=0,
        )
        session.add(mission)
        session.flush()
        return mission.id


def _reserve(
    session: Session,
    mission: Mission,
    reservation_id: str,
    token_hash: str | None,
    account_id: str | None,
) -> None:
    # Le compte a pu être supprimé depuis que la route a reconnu sa session.
    if account_id is not None and session.get(Account, account_id) is None:
        raise StateError("session_required", "Connectez-vous pour continuer.")
    if mission.state != "free":
        raise StateError("mission_not_free", "Cette mission n'est pas libre.")
    mission.state = "reserved"
    mission.reservation_id = reservation_id
    mission.reservation_token_hash = token_hash
    mission.account_id = account_id


def reserve_mission(sessions: Sessions, mission_id: str) -> str:
    """Réserve une mission libre sans jeton ni compte (commande de dépôt) et rend l'identifiant
    de l'essai."""
    with sessions.begin() as session:
        reservation_id = new_id()
        _reserve(session, _mission(session, mission_id), reservation_id, None, None)
        return reservation_id


def token_hash(token: str) -> str:
    """Le jeton est long et tiré au hasard : une empreinte simple suffit."""
    return hashlib.sha256(token.encode()).hexdigest()


def _token_from(key: str, reservation_id: str) -> str:
    """Le même jeton pour la même clé et le même essai : il se redonne sans avoir été gardé."""
    digest = hmac.digest(key.encode(), reservation_id.encode(), "sha256")
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode()


def reserve_with_token(
    sessions: Sessions, mission_id: str, account_id: str, key: str | None = None
) -> tuple[str, str]:
    """(identifiant de l'essai, jeton). La base ne garde que l'empreinte du jeton.

    `key` : la clé tirée au hasard par l'application. La redonner, avec le même compte, sur une rue
    encore réservée par elle, rend la même réservation : la première réponse s'était perdue.
    """
    with sessions.begin() as session:
        mission = _mission(session, mission_id)
        if key and mission.state == "reserved" and mission.account_id == account_id:
            token = _token_from(key, mission.reservation_id)
            if secrets.compare_digest(mission.reservation_token_hash or "", token_hash(token)):
                return mission.reservation_id, token
        reservation_id = new_id()
        token = _token_from(key, reservation_id) if key else secrets.token_urlsafe(32)
        _reserve(session, mission, reservation_id, token_hash(token), account_id)
        return reservation_id, token


def abandon_mission(sessions: Sessions, mission_id: str, token: str) -> None:
    """Rend libre une mission réservée, pour qui présente son jeton. Les vidéos reçues restent."""
    with sessions.begin() as session:
        mission = _mission(session, mission_id)
        if mission.state != "reserved":
            raise StateError("mission_not_reserved", "Cette mission n'est pas réservée.")
        expected = mission.reservation_token_hash
        if expected is None or not secrets.compare_digest(expected, token_hash(token)):
            raise StateError("bad_reservation", "Ce jeton n'est pas celui de la réservation.")
        _free(mission)


def free_reservations(session: Session, account_id: str) -> None:
    """Rend libres les missions réservées par ce compte. Les vidéos reçues restent.

    Dans la transaction qui supprime le compte : une rue en calcul ou faite ne change pas d'état,
    la base lui retire seulement son compte.
    """
    reserved = select(Mission).where(Mission.account_id == account_id, Mission.state == "reserved")
    for mission in session.scalars(reserved):
        _free(mission)


def release_mission(sessions: Sessions, mission_id: str, reservation_id: str) -> None:
    """Rend libre une mission encore réservée par cet essai. Les vidéos reçues restent."""
    with sessions.begin() as session:
        mission = _mission(session, mission_id)
        if mission.state == "reserved" and mission.reservation_id == reservation_id:
            _free(mission)


def record_capture(sessions: Sessions, capture: Capture, refusal: tuple[str, str] | None) -> None:
    """Enregistre un morceau reçu et applique ce que sa réception change.

    Refusé : sa tâche naît refusée et la mission redevient libre. Dernier morceau attendu : la
    mission passe en calcul, avec une tâche par morceau. Un morceau d'un essai qui n'est plus
    celui de la mission est gardé sans rien changer à la mission.
    """
    with sessions.begin() as session:
        mission = _mission(session, capture.mission_id)
        session.add(capture)
        session.flush()
        if refusal:
            _reject(session, _queue(session, capture.id), *refusal)
            return
        if mission.reservation_id != capture.reservation_id:
            return
        if mission.state == "computing":
            _queue(session, capture.id)
        elif mission.state == "reserved":
            received = reservation_captures(session, capture.reservation_id)
            if len(received) >= capture.segment_count:
                mission.state = "computing"
                for segment in received:
                    _queue(session, segment.id)


def _reject(session: Session, task: Task, code: str, message: str) -> None:
    """La vidéo ne convient pas : la mission redevient libre et la raison reste sur la tâche."""
    task.state, task.code, task.message, task.finished_at = "rejected", code, message, now()
    capture = session.get_one(Capture, task.capture_id)
    mission = session.get_one(Mission, capture.mission_id)
    if mission.reservation_id != capture.reservation_id:
        return
    if mission.state not in ("reserved", "computing"):
        return
    _free(mission)
    # Les autres morceaux de l'essai ne serviront plus : ne pas payer leur calcul.
    for sibling in reservation_captures(session, capture.reservation_id):
        waiting = latest_task(session, sibling.id)
        if waiting is not None and waiting.state == "queued":
            waiting.state, waiting.code, waiting.message = "rejected", code, message
            waiting.finished_at = task.finished_at


def get_task(sessions: Sessions, task_id: str) -> TaskInfo:
    with sessions.begin() as session:
        return _info(session.get_one(Task, task_id))


def running_task(sessions: Sessions) -> TaskInfo | None:
    with sessions.begin() as session:
        task = session.scalars(select(Task).where(Task.state == "running").limit(1)).first()
        return None if task is None else _info(task)


def claim_next_task(sessions: Sessions) -> TaskInfo | None:
    """La plus ancienne tâche en attente passe en cours, sauf si une autre l'est déjà."""
    with sessions.begin() as session:
        if session.scalars(select(Task.id).where(Task.state == "running").limit(1)).first():
            return None
        task = session.scalars(
            select(Task)
            .where(Task.state == "queued")
            .order_by(Task.created_at, literal_column("task.rowid"))
            .limit(1)
        ).first()
        if task is None:
            return None
        task.state, task.started_at = "running", now()
        return _info(task)


def set_job(sessions: Sessions, task_id: str, job_id: str) -> None:
    with sessions.begin() as session:
        session.get_one(Task, task_id).job_id = job_id


def set_stage(sessions: Sessions, task_id: str, stage: str) -> None:
    with sessions.begin() as session:
        session.get_one(Task, task_id).stage = stage


def fail_task(sessions: Sessions, task_id: str, code: str, message: str) -> None:
    """Panne : la mission reste en calcul et rien n'est effacé, pour pouvoir relancer."""
    with sessions.begin() as session:
        task = session.get_one(Task, task_id)
        if task.state == "running":
            task.state, task.code, task.message, task.finished_at = "failed", code, message, now()


def reject_task(sessions: Sessions, task_id: str, code: str, message: str) -> None:
    with sessions.begin() as session:
        task = session.get_one(Task, task_id)
        if task.state == "running":
            _reject(session, task, code, message)


def publish_scene(sessions: Sessions, task_id: str, scene_id: str) -> bool:
    """Ajoute la scène, déjà écrite sur le disque, et la rend active.

    Rend `False`, sans rien changer, si la tâche n'est plus en cours.
    """
    with sessions.begin() as session:
        task = session.get_one(Task, task_id)
        if task.state != "running":
            return False
        session.add(Scene(id=scene_id, capture_id=task.capture_id, task_id=task.id))
        session.flush()
        capture = session.get_one(Capture, task.capture_id)
        capture.active_scene_id = scene_id
        task.state, task.code, task.message, task.finished_at = "succeeded", None, None, now()
        mission = session.get_one(Mission, capture.mission_id)
        if mission.reservation_id == capture.reservation_id and mission.state == "computing":
            session.flush()
            tasks = (
                latest_task(session, segment.id)
                for segment in reservation_captures(session, capture.reservation_id)
            )
            if all(last is not None and last.state == "succeeded" for last in tasks):
                mission.state = "done"
        return True


def retry_capture(sessions: Sessions, capture_id: str) -> str:
    """Nouvelle tâche pour un morceau en panne. Elle reprend le même dossier de travail."""
    with sessions.begin() as session:
        capture = session.get(Capture, capture_id)
        if capture is None:
            raise StateError("capture_not_found", "Ce morceau n'existe pas.")
        last = latest_task(session, capture_id)
        if last is None or last.state != "failed":
            raise StateError("not_failed", "Seul un morceau en panne se relance.")
        mission = session.get_one(Mission, capture.mission_id)
        if mission.reservation_id != capture.reservation_id:
            raise StateError(
                "mission_released", "La mission a été libérée : ce morceau ne sert plus."
            )
        return _queue(session, capture_id).id
