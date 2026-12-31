"""Réponses de l'API, comme dans `docs/contract.yaml`, et leur lecture dans la base."""

import json
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import literal_column, select
from sqlalchemy.orm import Session

from . import states
from .formats import STAGES
from .models import Account, Capture, Mission, Task


class Error(BaseModel):
    code: str
    message: str


class Credentials(BaseModel):
    pseudo: str
    password: str


class NewPassword(BaseModel):
    pseudo: str
    code: str
    password: str


class Deletion(BaseModel):
    password: str


class SessionToken(BaseModel):
    token: str
    pseudo: str


class ReservationCreated(BaseModel):
    reservation_id: str
    reservation_token: str


class CaptureOut(BaseModel):
    id: str
    direction: Literal["out", "back"]
    position: int
    task_state: Literal["queued", "running", "succeeded", "rejected", "failed"] | None
    task_stage: Literal["frames", "deblur", "poses", "depth", "splats", "export"] | None = None
    scene_id: str | None


class MissionOut(BaseModel):
    id: str
    name: str
    line: dict
    length_m: float
    state: Literal["free", "reserved", "computing", "done"]
    author: str | None = None
    last_rejection: Error | None = None
    captures: list[CaptureOut]


class NeighborOut(BaseModel):
    mission_id: str
    name: str
    end: Literal["A", "B"]
    neighbor_end: Literal["A", "B"]
    turn_deg: float


class ReservationOut(BaseModel):
    mission_id: str
    state: Literal["reserved", "computing", "done", "rejected"]
    rejection: Error | None
    captures: list[CaptureOut]


def capture_out(session: Session, capture: Capture) -> CaptureOut:
    task = states.latest_task(session, capture.id)
    stage = task.stage if task else None
    return CaptureOut(
        id=capture.id,
        direction=capture.direction,
        position=capture.position,
        task_state=task.state if task else None,
        task_stage=stage if stage in STAGES else None,
        scene_id=capture.active_scene_id,
    )


def _last_rejection(session: Session, mission_id: str) -> Error | None:
    task = session.scalars(
        select(Task)
        .join(Capture, Capture.id == Task.capture_id)
        .where(Capture.mission_id == mission_id, Task.state == "rejected")
        .order_by(Task.finished_at.desc(), literal_column("task.rowid").desc())
        .limit(1)
    ).first()
    return None if task is None else Error(code=task.code, message=task.message)


def _author(session: Session, mission: Mission) -> str | None:
    """Le pseudo d'une rue filmée. Une rue seulement réservée ne dit pas qui part la filmer."""
    if mission.account_id is None or mission.state not in ("computing", "done"):
        return None
    return session.get_one(Account, mission.account_id).pseudo


def mission_out(session: Session, mission: Mission) -> MissionOut:
    """Les morceaux sont ceux de l'essai en cours ou abouti. Une mission libre n'en a pas."""
    captures = []
    if mission.reservation_id:
        captures = states.reservation_captures(session, mission.reservation_id)
    return MissionOut(
        id=mission.id,
        name=mission.name,
        line=json.loads(mission.line_geojson),
        length_m=mission.length_m,
        state=mission.state,
        author=_author(session, mission),
        last_rejection=_last_rejection(session, mission.id) if mission.state == "free" else None,
        captures=[capture_out(session, capture) for capture in captures],
    )


def reservation_out(session: Session, reservation_id: str) -> ReservationOut | None:
    """Un essai refusé le reste, même si la mission a été reprise. Un essai abandonné sans refus
    n'est plus connu."""
    captures = states.reservation_captures(session, reservation_id)
    current = session.scalars(
        select(Mission).where(Mission.reservation_id == reservation_id)
    ).first()
    tasks = (states.latest_task(session, capture.id) for capture in captures)
    refused = next((task for task in tasks if task and task.state == "rejected"), None)
    if refused is None and current is None:
        return None
    pieces = [capture_out(session, capture) for capture in captures]
    if refused:
        # Aucune scène d'un essai refusé n'est montrée (E05-REQ-05), même d'un morceau réussi.
        pieces = [piece.model_copy(update={"scene_id": None}) for piece in pieces]
    return ReservationOut(
        mission_id=current.id if current else captures[0].mission_id,
        state="rejected" if refused else current.state,
        rejection=Error(code=refused.code, message=refused.message) if refused else None,
        captures=pieces,
    )
