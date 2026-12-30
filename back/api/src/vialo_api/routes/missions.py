from fastapi import APIRouter

from .. import schemas
from ..errors import not_found
from ..models import Mission
from .deps import SessionsDep, known_id

router = APIRouter(prefix="/api/missions")


@router.get("/{mission_id}")
def get_mission(mission_id: str, sessions: SessionsDep) -> schemas.MissionOut:
    with sessions.begin() as session:
        mission = session.get(Mission, known_id(mission_id))
        if mission is None:
            raise not_found()
        return schemas.mission_out(session, mission)
