"""Mode `runpod` : calcul loué sur RunPod Serverless.

Le lanceur dépose l'entrée sur le volume réseau par l'API compatible S3, lance la tâche, la suit et
reprend les résultats. Il fait tous les appels : RunPod n'appelle jamais le serveur (AD-10).

Sur le volume : captures/<capture_id>/{input,output,work,save}. L'enveloppe rangée dans
`back/launcher/runpod/` y lance vialo-worker.
"""

import json
import logging
import urllib.error
import urllib.request
from collections.abc import Iterator

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from vialo_api.formats import MANIFEST_FILE, REPORT_FILE, STAGES
from vialo_api.storage import Storage

from .base import MAX_DURATION, JobState, remove_compute_files

API_URL = "https://api.runpod.ai/v2"
S3_URL = "https://s3api-{datacenter}.runpod.io/"
QUALITY = "standard"
# Durée de vie d'une tâche chez RunPod, attente comprise.
TTL_MS = 24 * 60 * 60 * 1000
ENDED = ("COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT")
log = logging.getLogger(__name__)


def _prefix(capture_id: str) -> str:
    return f"captures/{capture_id}/"


def _remote_id(job_id: str) -> str | None:
    """Numéro de la tâche chez RunPod, ou `None` pour un calcul lancé dans un autre mode."""
    mode, _, remote = job_id.partition(":")
    return remote if mode == "runpod" else None


class RunPodRunner:
    def __init__(
        self,
        storage: Storage,
        api_key: str,
        endpoint_id: str,
        volume_id: str,
        datacenter: str,
        s3_access_key: str,
        s3_secret_key: str,
    ):
        self.storage = storage
        self.api_key = api_key
        self.endpoint = f"{API_URL}/{endpoint_id}"
        self.volume_id = volume_id
        self.s3 = boto3.session.Session().client(
            "s3",
            endpoint_url=S3_URL.format(datacenter=datacenter.lower()),
            region_name=datacenter.upper(),
            aws_access_key_id=s3_access_key,
            aws_secret_access_key=s3_secret_key,
            config=Config(
                signature_version="s3v4",
                s3={"addressing_style": "path"},
                retries={"mode": "standard", "max_attempts": 5},
                # RunPod peut être long à assembler une vidéo envoyée en plusieurs parties.
                read_timeout=600,
                # Les sommes de contrôle que boto3 ajoute de lui-même sont propres à AWS.
                request_checksum_calculation="when_required",
                response_checksum_validation="when_required",
            ),
        )

    # --- Les opérations du lanceur ---

    def start(self, capture_id: str) -> str:
        self._forget_results(capture_id)
        prefix = _prefix(capture_id)
        # Un ancien résultat ne doit pas passer pour celui de ce lancement (AD-16).
        for name in (REPORT_FILE, MANIFEST_FILE):
            self._delete(f"{prefix}output/{name}")
        for path in sorted(self.storage.input(capture_id).iterdir()):
            if path.suffix != ".part":
                self.s3.upload_file(str(path), self.volume_id, f"{prefix}input/{path.name}")
        # Une seule tentative : la répéter pourrait lancer deux calculs payants.
        answer = self._call(
            "run",
            {
                "input": {"capture_id": capture_id, "quality": QUALITY},
                "policy": {
                    "executionTimeout": int(MAX_DURATION.total_seconds() * 1000),
                    "ttl": TTL_MS,
                },
            },
        )
        return f"runpod:{answer['id']}"

    def poll(self, job_id: str) -> tuple[JobState, str | None]:
        remote = _remote_id(job_id)
        if remote is None:
            return "lost", None
        try:
            answer = self._call(f"status/{remote}")
        except urllib.error.HTTPError as error:
            if error.code == 404:  # RunPod oublie une tâche 30 minutes après sa fin
                return "lost", None
            raise
        status, output = answer.get("status"), answer.get("output")
        if status == "IN_QUEUE":
            return "queued", None
        if status in ENDED:
            if status != "COMPLETED" or (isinstance(output, dict) and output.get("exit_code") == 1):
                detail = answer.get("error") or output
                log.warning("RunPod : tâche %s, %s : %s", remote, status, detail)
            return "finished", None
        if status != "IN_PROGRESS":  # la durée maximale s'applique toujours
            log.warning("RunPod : état inattendu de la tâche %s : %r", remote, status)
        return "running", output if output in STAGES else None

    def fetch(self, capture_id: str) -> None:
        output = self.storage.output(capture_id)
        self._forget_results(capture_id)
        base = f"{_prefix(capture_id)}output/"
        for item in self._objects(base):
            key = item["Key"]
            # RunPod liste aussi les dossiers ; un fichier vide ne sert à rien.
            if key.endswith("/") or not item["Size"]:
                continue
            target = output / key.removeprefix(base)
            if not target.resolve().is_relative_to(output.resolve()):
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            self.s3.download_file(self.volume_id, key, str(target))

    def cancel(self, job_id: str) -> None:
        remote = _remote_id(job_id)
        if remote is None:
            return
        try:
            self._call(f"cancel/{remote}", method="POST")
        except urllib.error.HTTPError as error:
            if error.code != 404:
                raise

    def cleanup(self, capture_id: str) -> None:
        """Efface tout le morceau du volume : la vidéo et les résultats sont sur le serveur."""
        remove_compute_files(self.storage, capture_id)
        prefix = _prefix(capture_id)
        try:
            keys = [item["Key"] for item in self._objects(prefix)]
            # Les plus profonds d'abord : un dossier ne s'efface que vide.
            keys.sort(key=lambda key: key.rstrip("/").count("/"), reverse=True)
            left = []
            for key in keys:
                try:
                    self._delete(key)
                except ClientError:
                    left.append(key)
        except (BotoCoreError, ClientError):
            log.warning("Volume RunPod : impossible d'effacer %s", prefix, exc_info=True)
            return
        if left:
            log.warning("Volume RunPod : %d éléments restent sous %s", len(left), prefix)

    # --- Appels à RunPod ---

    def _call(self, path: str, body: dict | None = None, method: str | None = None) -> dict:
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(
            f"{self.endpoint}/{path}",
            data=data,
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
                # Le nom par défaut de Python est souvent refusé par les protections des sites.
                "User-Agent": "vialo-launcher",
            },
            method=method,
        )
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.load(response)

    def _forget_results(self, capture_id: str) -> None:
        """Retire du serveur les résultats d'un calcul précédent."""
        output = self.storage.output(capture_id)
        output.mkdir(parents=True, exist_ok=True)
        for name in (REPORT_FILE, MANIFEST_FILE):
            (output / name).unlink(missing_ok=True)

    def _objects(self, prefix: str) -> Iterator[dict]:
        pages = self.s3.get_paginator("list_objects_v2")
        for page in pages.paginate(Bucket=self.volume_id, Prefix=prefix):
            yield from page.get("Contents", [])

    def _delete(self, key: str) -> None:
        try:
            self.s3.delete_object(Bucket=self.volume_id, Key=key)
        except ClientError as error:
            if error.response["Error"]["Code"] not in ("404", "NoSuchKey"):
                raise
