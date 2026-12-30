"""La file : une tâche à la fois, la plus ancienne d'abord.

Les états ne changent que par les fonctions de `vialo_api` (AD-15).
"""

import logging
import time
from datetime import UTC, datetime, timedelta

from vialo_api import publication, states
from vialo_api.db import Sessions
from vialo_api.storage import Storage

from .runners import Runner

MAX_DURATION = timedelta(hours=3)
log = logging.getLogger(__name__)


class Launcher:
    def __init__(
        self,
        sessions: Sessions,
        storage: Storage,
        runner: Runner,
        max_duration: timedelta = MAX_DURATION,
    ):
        self.sessions = sessions
        self.storage = storage
        self.runner = runner
        self.max_duration = max_duration

    def tick(self) -> bool:
        """Avance d'un pas : suit la tâche en cours, ou lance la suivante.

        Rend `False` quand il n'y a rien à faire.
        """
        task = states.running_task(self.sessions)
        if task is not None:
            self._follow(task)
            return True
        task = states.claim_next_task(self.sessions)
        if task is None:
            return False
        self._start(task)
        return True

    def _start(self, task: states.TaskInfo) -> None:
        log.info("Morceau %s : lancement du calcul", task.capture_id)
        try:
            job_id = self.runner.start(task.capture_id)
        except Exception as error:
            log.exception("Morceau %s : lancement impossible", task.capture_id)
            message = f"{type(error).__name__} : {error}"
            states.fail_task(self.sessions, task.id, "launch_failed", message)
            return
        states.set_job(self.sessions, task.id, job_id)

    def _follow(self, task: states.TaskInfo) -> None:
        # Sans `job_id`, le lanceur s'est arrêté pendant le lancement : report.json tranche.
        if task.job_id is not None:
            state, stage = self.runner.poll(task.job_id)
            if stage and stage != task.stage:
                states.set_stage(self.sessions, task.id, stage)
            if state in ("queued", "running"):
                if datetime.now(UTC) - task.started_at > self.max_duration:
                    self.runner.cancel(task.job_id)
                    message = "Le calcul a dépassé la durée maximale."
                    states.fail_task(self.sessions, task.id, "timeout", message)
                    log.warning("Morceau %s : arrêté, trop long", task.capture_id)
                return
        self.runner.fetch(task.capture_id)
        state = publication.close_task(self.sessions, self.storage, task.id)
        log.info("Morceau %s : tâche %s", task.capture_id, state)
        if state in ("succeeded", "rejected"):
            self.runner.cleanup(task.capture_id)

    def run(self, interval: float = 5.0, until_idle: bool = False) -> None:
        """Boucle sans fin, ou jusqu'à ce que la file soit vide."""
        while True:
            try:
                busy = self.tick()
            except Exception:  # un incident ne doit pas arrêter le lanceur
                log.exception("Incident, nouvel essai dans %s s", interval)
                busy = True
            if until_idle and not busy:
                return
            time.sleep(interval)
