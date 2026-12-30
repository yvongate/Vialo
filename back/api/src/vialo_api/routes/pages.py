"""Les pages de la carte et de la visite, construites dans `front` (AD-12)."""

from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from ..errors import ApiError

# Une page reconstruite désigne d'autres fichiers : le navigateur redemande s'il a la bonne.
HEADERS = {"Cache-Control": "no-cache"}


def add_pages(app: FastAPI, folder: Path) -> None:
    """`/` : la carte. `/visite/<mission_id>` : la visite d'une rue."""

    def page(name: str) -> FileResponse:
        path = folder / name
        if not path.is_file():
            raise ApiError(
                503, "pages_not_built", "Pages absentes : lancez « npm run build » dans front."
            )
        return FileResponse(path, media_type="text/html", headers=HEADERS)

    @app.get("/", include_in_schema=False)
    def carte() -> FileResponse:
        return page("index.html")

    @app.get("/visite/{mission_id}", include_in_schema=False)
    def visite(mission_id: str) -> FileResponse:
        return page("visite.html")

    app.mount("/assets", StaticFiles(directory=folder / "assets", check_dir=False), name="assets")
