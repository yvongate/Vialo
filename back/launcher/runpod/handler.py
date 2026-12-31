"""Enveloppe RunPod Serverless : lance vialo-worker sur le volume réseau.

Elle vit dans l'image de RunPod (voir le Dockerfile à côté), sans le code du serveur. Elle ne parle
au worker que par sa commande et ses fichiers (AD-1).

Entrée d'une tâche : {"capture_id": "<uuid>", "quality": "standard"}. Sortie : {"exit_code": n}.
La tâche se termine toujours normalement, même après un refus ou une panne : RunPod relance seul
une tâche qui échoue, et chaque relance se paie (AD-16).
"""

import asyncio
import contextlib
import os
import signal
import subprocess
import traceback
import uuid
from collections.abc import Callable
from pathlib import Path

VOLUME = Path("/runpod-volume")
WORKER_COMMAND = ["vialo-worker"]
# Suivie de : <pose|depth> <fichier de destination>.
DOWNLOAD_COMMAND = ["bash", "/worker/download_model.sh", "/venv"]
WEIGHTS = {"pose": "pose.pt", "depth": "depth.safetensors"}
# Dans l'ordre où le worker les enchaîne, et la trace que chacune laisse dans le travail.
STAGES = ("frames", "deblur", "poses", "depth", "splats", "export")
STAGE_MARKER = "stage.json"
INTERVAL_S = 5.0


def worker_arguments(folder: Path, weights: dict[str, Path], quality: str) -> list[str]:
    options = {
        "--input": folder / "input",
        "--output": folder / "output",
        "--work": folder / "work",
        "--save-dir": folder / "save",
        "--checkpoint": weights["pose"],
        "--depth-checkpoint": weights["depth"],
        "--quality": quality,
    }
    return [str(part) for pair in options.items() for part in pair]


def last_stage(work: Path) -> str | None:
    done = (name for name in reversed(STAGES) if (work / name / STAGE_MARKER).is_file())
    return next(done, None)


async def _run(command: list[str], while_running: Callable[[], None] = lambda: None) -> int:
    """Lance une commande, ses messages allant dans les journaux de RunPod."""
    process = await asyncio.create_subprocess_exec(
        *command, stdin=subprocess.DEVNULL, start_new_session=True
    )
    try:
        # Une pause sépare toujours la dernière annonce de la fin : elle part en arrière-plan.
        while process.returncode is None:
            while_running()
            await asyncio.sleep(INTERVAL_S)
        return process.returncode
    finally:
        if process.returncode is None:  # tâche annulée : le calcul ne doit pas continuer
            with contextlib.suppress(ProcessLookupError):
                if os.name == "posix":
                    os.killpg(process.pid, signal.SIGKILL)
                else:
                    process.kill()
            await process.wait()


async def _weights(folder: Path) -> dict[str, Path]:
    """Les poids restent sur le volume : ils ne sont téléchargés qu'une fois."""
    folder.mkdir(parents=True, exist_ok=True)
    paths = {model: folder / name for model, name in WEIGHTS.items()}
    for model, path in paths.items():
        if not path.is_file():
            code = await _run([*DOWNLOAD_COMMAND, model, str(path)])
            if code != 0 or not path.is_file():
                raise RuntimeError(f"Poids « {model} » non téléchargés (code {code}).")
    return paths


async def _compute(job: dict) -> int:
    capture_id = str(uuid.UUID(job["input"]["capture_id"]))  # sert de nom de dossier
    folder = VOLUME / "captures" / capture_id
    if not (folder / "input").is_dir():  # avant tout téléchargement, payé à la seconde
        raise RuntimeError("Vidéo absente : le volume réseau est-il attaché au point d'accès ?")
    weights = await _weights(VOLUME / "models")
    arguments = worker_arguments(folder, weights, job["input"].get("quality", "standard"))
    announced = None

    def announce() -> None:
        nonlocal announced
        stage = last_stage(folder / "work")
        if stage and stage != announced:
            import runpod  # présent dans l'image seulement

            runpod.serverless.progress_update(job, stage)
            announced = stage

    return await _run([*WORKER_COMMAND, *arguments], announce)


async def handler(job: dict) -> dict:
    try:
        return {"exit_code": await _compute(job)}
    except Exception as error:  # noqa: BLE001 - une tâche en échec serait relancée et payée
        traceback.print_exc()
        # Jamais de clé « error » : RunPod marquerait la tâche en échec.
        return {"exit_code": 1, "detail": f"{type(error).__name__} : {error}"}


def main() -> None:
    import runpod

    runpod.serverless.start({"handler": handler})


if __name__ == "__main__":
    main()
