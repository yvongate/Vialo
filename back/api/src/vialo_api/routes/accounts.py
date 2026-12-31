from fastapi import APIRouter, Response

from .. import accounts, schemas, states
from ..errors import ApiError
from .deps import AccountDep, SessionsDep, TokenDep

router = APIRouter(prefix="/api")

# Code d'une demande impossible, donné par `accounts`, et statut de la réponse.
STATUSES = {
    "pseudo_taken": 409,
    "invalid_pseudo": 422,
    "invalid_password": 422,
    "bad_credentials": 401,
    "bad_reset_code": 401,
    "reset_code_expired": 410,
    "session_required": 401,
    "bad_password": 403,
}


def _refused(error: states.StateError) -> ApiError:
    return ApiError(STATUSES[error.code], error.code, error.message)


@router.post("/accounts", status_code=201, response_class=Response)
def create_account(credentials: schemas.Credentials, sessions: SessionsDep) -> None:
    try:
        accounts.create_account(sessions, credentials.pseudo, credentials.password)
    except states.StateError as error:
        raise _refused(error) from None


@router.post("/sessions", status_code=201)
def open_session(credentials: schemas.Credentials, sessions: SessionsDep) -> schemas.SessionToken:
    try:
        token, pseudo = accounts.open_session(sessions, credentials.pseudo, credentials.password)
    except states.StateError as error:
        raise _refused(error) from None
    return schemas.SessionToken(token=token, pseudo=pseudo)


@router.post("/accounts/password-reset", status_code=201)
def reset_password(request: schemas.NewPassword, sessions: SessionsDep) -> schemas.SessionToken:
    try:
        token, pseudo = accounts.reset_password(
            sessions, request.pseudo, request.code, request.password
        )
    except states.StateError as error:
        raise _refused(error) from None
    return schemas.SessionToken(token=token, pseudo=pseudo)


@router.post("/accounts/me/deletion", status_code=204, response_class=Response)
def delete_account(
    request: schemas.Deletion, account_id: AccountDep, sessions: SessionsDep
) -> None:
    try:
        accounts.delete_account(sessions, account_id, request.password)
    except states.StateError as error:
        raise _refused(error) from None


@router.delete("/sessions", status_code=204, response_class=Response)
def close_session(token: TokenDep, sessions: SessionsDep) -> None:
    accounts.close_session(sessions, token)
