"""Clôture d'une tâche d'après `report.json` (AD-16) et publication de la scène."""

import shutil
from pathlib import Path

from PIL import Image
from pydantic import ValidationError

from . import states
from .db import Sessions
from .formats import (
    MANIFEST_FILE,
    PREVIEWS_DIR,
    REPORT_FILE,
    SCENE_FILE,
    SceneManifest,
    WorkerReport,
)
from .models import new_id
from .storage import Storage

PREVIEW_PHOTO = "preview.jpg"


def read_report(output: Path) -> WorkerReport | None:
    """`None` si `report.json` manque ou ne se lit pas."""
    try:
        return WorkerReport.model_validate_json((output / REPORT_FILE).read_bytes())
    except (OSError, ValidationError):
        return None


def _usable_result(output: Path, capture_id: str) -> bool:
    try:
        manifest = SceneManifest.model_validate_json((output / MANIFEST_FILE).read_bytes())
        return str(manifest.capture_id) == capture_id and (output / SCENE_FILE).stat().st_size > 0
    except (OSError, ValidationError):
        return False


def write_preview(previews: Path, destination: Path) -> bool:
    """Photo de la rue : la vue de gauche (l'image filmée) d'un aperçu de trois vues."""
    for preview in sorted(previews.glob("*.jpg")):
        try:
            with Image.open(preview) as image:
                width, height = image.size
                if width % 3:
                    continue
                left = image.crop((0, 0, width // 3, height)).convert("RGB")
                left.save(destination, "JPEG", quality=85)
            return True
        except Exception:  # noqa: BLE001 - photo facultative : un aperçu abîmé ne bloque rien
            destination.unlink(missing_ok=True)
    return False


def _publish(sessions: Sessions, storage: Storage, task: states.TaskInfo) -> None:
    output = storage.output(task.capture_id)
    scene_id = new_id()
    scene = storage.scene(scene_id)
    partial = scene.with_name(f"{scene_id}.part")
    partial.mkdir(parents=True)
    published = False
    try:
        for name in (MANIFEST_FILE, SCENE_FILE):
            shutil.copyfile(output / name, partial / name)
        write_preview(output / PREVIEWS_DIR, partial / PREVIEW_PHOTO)
        partial.rename(scene)
        published = states.publish_scene(sessions, task.id, scene_id)
    finally:
        if not published:
            shutil.rmtree(partial, ignore_errors=True)
            shutil.rmtree(scene, ignore_errors=True)


def close_task(sessions: Sessions, storage: Storage, task_id: str) -> str:
    """Termine une tâche en cours d'après les fichiers de `output/` et rend son état final."""
    task = states.get_task(sessions, task_id)
    if task.state != "running":
        return task.state
    output = storage.output(task.capture_id)
    report = read_report(output)
    if report is None:
        states.fail_task(sessions, task.id, "no_report", "report.json manque ou est illisible.")
    elif report.capture_id is not None and str(report.capture_id) != task.capture_id:
        states.fail_task(sessions, task.id, "wrong_report", "report.json vise un autre morceau.")
    elif report.status == "rejected":
        message = report.message or "La vidéo ne convient pas."
        states.reject_task(sessions, task.id, report.code or "rejected", message)
    elif report.status != "succeeded":
        message = report.message or "Le calcul ne s'est pas terminé."
        states.fail_task(sessions, task.id, report.code or report.status, message)
    elif not _usable_result(output, task.capture_id):
        message = "Le calcul annonce un succès, mais la scène est absente ou incomplète."
        states.fail_task(sessions, task.id, "incomplete_result", message)
    else:
        _publish(sessions, storage, task)
    return states.get_task(sessions, task.id).state
