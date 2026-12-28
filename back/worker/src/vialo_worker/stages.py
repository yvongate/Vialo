"""Exécution d'étapes reprenables (AD-4)."""

import hashlib
import json
import shutil
import time
from collections.abc import Callable
from pathlib import Path

from .contracts import StageReport

MARKER = "stage.json"


def file_digest(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def stage_key(name: str, version: int, settings: dict, upstream: str) -> str:
    """Change dès que le code de l'étape, ses réglages ou ses entrées changent."""
    payload = json.dumps([name, version, settings, upstream], sort_keys=True)
    return hashlib.sha256(payload.encode()).hexdigest()


def run_stage(
    work: Path, name: str, key: str, body: Callable[[Path], dict]
) -> tuple[Path, StageReport]:
    """Lance `body(dossier)` ou réutilise son résultat si la clé est identique.

    Le dossier final n'apparaît qu'une fois complet, grâce au renommage.
    """
    final = work / name
    start = time.perf_counter()
    try:
        marker = json.loads((final / MARKER).read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        marker = None
    if marker and marker["key"] == key:
        return final, StageReport(name=name, reused=True, **marker["report"])

    partial = work / f".{name}.partial"
    shutil.rmtree(partial, ignore_errors=True)
    partial.mkdir(parents=True)
    metrics = body(partial)
    # La durée est gardée : une étape réutilisée affiche ce qu'elle a coûté.
    report = {"seconds": round(time.perf_counter() - start, 3), "metrics": metrics}
    marker_text = json.dumps({"key": key, "report": report}, indent=2)
    (partial / MARKER).write_text(marker_text, encoding="utf-8")
    if final.exists():
        shutil.rmtree(final)
    partial.rename(final)
    return final, StageReport(name=name, reused=False, **report)
