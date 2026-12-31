"""L'application FastAPI."""

from pathlib import Path

from fastapi import FastAPI

from .db import open_database
from .errors import add_error_handlers
from .network import LocalNetworkOnly
from .routes import accounts, missions, pages, reservations, scenes
from .settings import PROJECT_ROOT
from .storage import Storage
from .streets import load_streets
from .uploads import LatestRequestWins, UnannouncedLength, purge_old_uploads, upload_router

STREETS_FILE = PROJECT_ROOT / "back" / "api" / "missions.geojson"
PAGES_DIR = PROJECT_ROOT / "front" / "dist"


def create_app(
    storage: Storage, *, streets: Path = STREETS_FILE, pages_dir: Path = PAGES_DIR
) -> FastAPI:
    """Ouvre la base (migrations, puis rues du quartier), puis monte les routes et les pages."""
    app = FastAPI(title="API Vialo", version="1")
    app.state.storage = storage
    app.state.sessions = open_database(storage)
    load_streets(app.state.sessions, streets)
    purge_old_uploads(storage)
    add_error_handlers(app)
    app.include_router(missions.router)
    app.include_router(reservations.router)
    app.include_router(accounts.router)
    app.include_router(scenes.router)
    app.include_router(upload_router(app.state.sessions, storage))
    app.add_middleware(UnannouncedLength)
    app.add_middleware(LatestRequestWins)
    app.add_middleware(LocalNetworkOnly)  # ajouté en dernier : il passe en premier
    pages.add_pages(app, pages_dir)
    return app
