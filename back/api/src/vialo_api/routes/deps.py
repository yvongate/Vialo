"""Ce que les routes reçoivent de l'application."""

from typing import Annotated
from uuid import UUID

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .. import accounts
from ..db import Sessions
from ..errors import ApiError, not_found
from ..storage import Storage


def _sessions(request: Request) -> Sessions:
    return request.app.state.sessions


def _storage(request: Request) -> Storage:
    return request.app.state.storage


SessionsDep = Annotated[Sessions, Depends(_sessions)]
StorageDep = Annotated[Storage, Depends(_storage)]


_bearer = HTTPBearer(auto_error=False)


def _session_required() -> ApiError:
    return ApiError(401, "session_required", "Connectez-vous pour continuer.")


def _token(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> str:
    if credentials is None:
        raise _session_required()
    return credentials.credentials


TokenDep = Annotated[str, Depends(_token)]


def _account_id(token: TokenDep, sessions: SessionsDep) -> str:
    account_id = accounts.account_of(sessions, token)
    if account_id is None:
        raise _session_required()
    return account_id


AccountDep = Annotated[str, Depends(_account_id)]


def known_id(value: str) -> str:
    """Un identifiant qui n'est pas un UUID ne désigne rien : introuvable."""
    try:
        return str(UUID(value))
    except ValueError:
        raise not_found() from None
