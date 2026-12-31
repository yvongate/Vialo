from fastapi import APIRouter

from .. import schemas
from ..errors import not_found
from .deps import SessionsDep, known_id

router = APIRouter(prefix="/api/reservations")


@router.get("/{reservation_id}")
def get_reservation(reservation_id: str, sessions: SessionsDep) -> schemas.ReservationOut:
    """Ce que devient un essai, pour le téléphone qui l'a filmé."""
    with sessions.begin() as session:
        reservation = schemas.reservation_out(session, known_id(reservation_id))
    if reservation is None:
        raise not_found()
    return reservation
