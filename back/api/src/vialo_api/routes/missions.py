import json
from typing import Annotated

from fastapi import APIRouter, Header, Response
from sqlalchemy import literal_column, select

from .. import schemas, states
from ..errors import ApiError, not_found
from ..models import Mission
from ..streets import shared_ends
from .deps import AccountDep, SessionsDep, known_id

router = APIRouter(prefix="/api/missions")

# Code d'une demande impossible, donné par `states`, et statut de la réponse.
STATUSES = {
    "mission_not_free": 409,
    "mission_not_reserved": 409,
    "bad_reservation": 403,
    "session_required": 401,
}


def _refused(error: states.StateError) -> ApiError:
    if error.code == "mission_not_found":
        return not_found()
    return ApiError(STATUSES[error.code], error.code, error.message)


@router.get("")
def list_missions(sessions: SessionsDep) -> list[schemas.MissionOut]:
    """Les bouts de rue. Une mission d'essai, sans tracé, n'est pas sur la carte."""
    with sessions.begin() as session:
        streets = session.scalars(
            select(Mission).where(Mission.length_m > 0).order_by(literal_column("mission.rowid"))
        )
        return [schemas.mission_out(session, mission) for mission in streets]


@router.get("/{mission_id}")
def get_mission(mission_id: str, sessions: SessionsDep) -> schemas.MissionOut:
    with sessions.begin() as session:
        mission = session.get(Mission, known_id(mission_id))
        if mission is None:
            raise not_found()
        return schemas.mission_out(session, mission)


@router.get("/{mission_id}/neighbors")
def list_neighbors(mission_id: str, sessions: SessionsDep) -> list[schemas.NeighborOut]:
    """Les rues faites qui touchent un bout de celle-ci (E07-REQ-03)."""
    with sessions.begin() as session:
        mission = session.get(Mission, known_id(mission_id))
        if mission is None:
            raise not_found()
        line = json.loads(mission.line_geojson)["coordinates"]
        done = session.scalars(
            select(Mission)
            .where(Mission.state == "done", Mission.length_m > 0, Mission.id != mission.id)
            .order_by(literal_column("mission.rowid"))
        )
        return [
            schemas.NeighborOut(
                mission_id=other.id,
                name=other.name,
                end=end,
                neighbor_end=other_end,
                turn_deg=turn,
            )
            for other in done
            for end, other_end, turn in shared_ends(
                line, json.loads(other.line_geojson)["coordinates"]
            )
        ]


@router.post("/{mission_id}/reservation", status_code=201)
def reserve(
    mission_id: str,
    sessions: SessionsDep,
    account_id: AccountDep,
    key: Annotated[
        str | None, Header(alias="X-Reservation-Key", pattern=r"^[A-Za-z0-9_-]{22,128}$")
    ] = None,
) -> schemas.ReservationCreated:
    try:
        reservation_id, token = states.reserve_with_token(
            sessions, known_id(mission_id), account_id, key
        )
    except states.StateError as error:
        raise _refused(error) from None
    return schemas.ReservationCreated(reservation_id=reservation_id, reservation_token=token)


@router.delete("/{mission_id}/reservation", status_code=204, response_class=Response)
def abandon(
    mission_id: str,
    sessions: SessionsDep,
    token: Annotated[str, Header(alias="X-Reservation-Token")],
) -> None:
    try:
        states.abandon_mission(sessions, known_id(mission_id), token)
    except states.StateError as error:
        raise _refused(error) from None
