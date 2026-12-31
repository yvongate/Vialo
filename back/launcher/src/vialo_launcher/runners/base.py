"""Les opérations que chaque mode du lanceur offre (AD-10)."""

import shutil
from datetime import timedelta
from typing import Literal, Protocol

from vialo_api.storage import Storage

# Au-delà, un calcul est arrêté.
MAX_DURATION = timedelta(hours=3)

# « queued », « running », « finished » (voir report.json) ou « lost » (calcul introuvable).
JobState = Literal["queued", "running", "finished", "lost"]


class Runner(Protocol):
    def start(self, capture_id: str) -> str:
        """Lance le calcul et rend un `job_id` qui permet de le retrouver après un arrêt."""

    def poll(self, job_id: str) -> tuple[JobState, str | None]:
        """État du calcul et dernière étape terminée."""

    def fetch(self, capture_id: str) -> None:
        """Rapporte `output/` sur le serveur."""

    def cancel(self, job_id: str) -> None:
        """Arrête le calcul."""

    def cleanup(self, capture_id: str) -> None:
        """Efface les fichiers de calcul. La vidéo et les résultats restent."""


def remove_compute_files(storage: Storage, capture_id: str) -> None:
    for folder in (storage.work(capture_id), storage.save(capture_id)):
        shutil.rmtree(folder, ignore_errors=True)
