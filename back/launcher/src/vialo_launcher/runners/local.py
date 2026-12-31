"""Mode `local` : la commande `vialo-worker` sur la machine du serveur (Linux avec GPU)."""

import subprocess
from pathlib import Path

from vialo_api.formats import MANIFEST_FILE, REPORT_FILE, STAGES
from vialo_api.storage import Storage

from .. import processes
from .base import JobState, remove_compute_files

WORKER_COMMAND = "vialo-worker"
# Trace de chaque étape terminée, dans work/<étape>/.
STAGE_MARKER = "stage.json"
LOG_FILE = "worker.log"


class LocalRunner:
    def __init__(
        self,
        storage: Storage,
        command: list[str],
        checkpoint: Path,
        depth_checkpoint: Path,
    ):
        self.storage = storage
        self.command = command
        self.checkpoint = checkpoint
        self.depth_checkpoint = depth_checkpoint
        self._children: dict[int, subprocess.Popen] = {}

    def arguments(self, capture_id: str) -> list[str]:
        storage = self.storage
        options = {
            "--input": storage.input(capture_id),
            "--output": storage.output(capture_id),
            "--work": storage.work(capture_id),
            "--save-dir": storage.save(capture_id),
            "--checkpoint": self.checkpoint,
            "--depth-checkpoint": self.depth_checkpoint,
        }
        return [*self.command, *(str(part) for pair in options.items() for part in pair)]

    def start(self, capture_id: str) -> str:
        for folder in (self.storage.output, self.storage.work, self.storage.save):
            folder(capture_id).mkdir(parents=True, exist_ok=True)
        # Un ancien résultat ne doit pas passer pour celui de ce lancement (AD-16).
        for name in (REPORT_FILE, MANIFEST_FILE):
            (self.storage.output(capture_id) / name).unlink(missing_ok=True)
        with (self.storage.capture(capture_id) / LOG_FILE).open("ab") as log:
            child = subprocess.Popen(
                self.arguments(capture_id),
                stdin=subprocess.DEVNULL,
                stdout=log,
                stderr=subprocess.STDOUT,
                **processes.detached(),
            )
        self._children[child.pid] = child
        return f"local:{capture_id}:{child.pid}:{processes.start_mark(child.pid) or ''}"

    def _running_pid(self, job_id: str) -> int | None:
        """Numéro du processus du calcul s'il tourne encore."""
        mode, _, rest = job_id.partition(":")
        if mode != "local":
            return None
        _, pid, mark = rest.split(":", 2)
        pid = int(pid)
        child = self._children.get(pid)
        if child is not None:
            return pid if child.poll() is None else None
        return pid if mark and processes.start_mark(pid) == mark else None

    def _stage(self, capture_id: str) -> str | None:
        work = self.storage.work(capture_id)
        done = (name for name in reversed(STAGES) if (work / name / STAGE_MARKER).is_file())
        return next(done, None)

    def poll(self, job_id: str) -> tuple[JobState, str | None]:
        capture_id = job_id.split(":")[1]
        stage = self._stage(capture_id)
        # Tant que le processus vit, report.json peut être en cours d'écriture.
        if self._running_pid(job_id) is not None:
            return "running", stage
        done = (self.storage.output(capture_id) / REPORT_FILE).is_file()
        return ("finished" if done else "lost"), stage

    def fetch(self, capture_id: str) -> None:
        pass  # output/ est déjà sur le serveur

    def cancel(self, job_id: str) -> None:
        pid = self._running_pid(job_id)
        if pid is None:
            return
        processes.kill_tree(pid)
        if child := self._children.get(pid):
            child.wait(timeout=60)

    def cleanup(self, capture_id: str) -> None:
        remove_compute_files(self.storage, capture_id)
