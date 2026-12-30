"""L'application FastAPI."""

from fastapi import FastAPI

from .db import open_database
from .errors import add_error_handlers
from .routes import missions, scenes
from .storage import Storage


def create_app(storage: Storage) -> FastAPI:
    """Ouvre la base (et applique les migrations), puis monte les routes."""
    app = FastAPI(title="API Vialo", version="1")
    app.state.storage = storage
    app.state.sessions = open_database(storage)
    add_error_handlers(app)
    app.include_router(missions.router)
    app.include_router(scenes.router)
    return app
