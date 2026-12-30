"""Les fichiers d'une scène publiée. Les scènes ne sont pas floutées : local seulement (INV-1)."""

from fastapi import APIRouter
from fastapi.responses import FileResponse

from ..errors import not_found
from ..models import Scene
from .deps import SessionsDep, StorageDep, known_id

router = APIRouter(prefix="/api/scenes")

# Rien d'autre n'est servi.
FILES = {
    "manifest.json": "application/json",
    "scene.spz": "application/octet-stream",
    "preview.jpg": "image/jpeg",
}


@router.get("/{scene_id}/{file}")
def get_scene_file(scene_id: str, file: str, sessions: SessionsDep, storage: StorageDep):
    scene_id = known_id(scene_id)
    if file not in FILES:
        raise not_found()
    with sessions.begin() as session:
        if session.get(Scene, scene_id) is None:
            raise not_found()
    path = storage.scene(scene_id) / file
    if not path.is_file():
        raise not_found()
    return FileResponse(path, media_type=FILES[file])
