"""Ce que les routes reçoivent de l'application."""

from typing import Annotated
from uuid import UUID

from fastapi import Depends, Request

from ..db import Sessions
from ..errors import not_found
from ..storage import Storage


def _sessions(request: Request) -> Sessions:
    return request.app.state.sessions


def _storage(request: Request) -> Storage:
    return request.app.state.storage


SessionsDep = Annotated[Sessions, Depends(_sessions)]
StorageDep = Annotated[Storage, Depends(_storage)]


def known_id(value: str) -> str:
    """Un identifiant qui n'est pas un UUID ne désigne rien : introuvable."""
    try:
        return str(UUID(value))
    except ValueError:
        raise not_found() from None
