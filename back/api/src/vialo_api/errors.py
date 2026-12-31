"""Toute erreur de l'API a un `code` stable et un `message` lisible."""

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

CODES = {404: "not_found", 405: "method_not_allowed"}
MESSAGES = {404: "Introuvable.", 405: "Méthode non permise."}


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def not_found() -> ApiError:
    return ApiError(404, "not_found", "Introuvable.")


def _answer(
    status: int, code: str, message: str, headers: dict[str, str] | None = None
) -> JSONResponse:
    return JSONResponse({"code": code, "message": message}, status_code=status, headers=headers)


def add_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    def api_error(_request: Request, error: ApiError):
        return _answer(error.status, error.code, error.message)

    @app.exception_handler(HTTPException)
    def http_error(_request: Request, error: HTTPException):
        status = error.status_code
        code = CODES.get(status, "http_error")
        message = MESSAGES.get(status, str(error.detail))
        # Le protocole tus lit certains en-têtes d'une erreur.
        return _answer(status, code, message, error.headers)

    @app.exception_handler(RequestValidationError)
    def bad_request(_request: Request, _error: RequestValidationError):
        return _answer(422, "bad_request", "La demande est mal formée.")
