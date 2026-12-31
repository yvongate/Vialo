"""Faux RunPod sur 127.0.0.1 : les trois appels REST, l'API S3 du volume et l'exécution des tâches.

Le volume réseau est un dossier. Une tâche lancée fait tourner la vraie enveloppe de
`back/launcher/runpod/`, comme le ferait RunPod avec son image. Aucun appel ne sort du PC.
"""

import asyncio
import importlib.util
import json
import threading
import types
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
from xml.sax.saxutils import escape

ENVELOPE = Path(__file__).parents[1] / "runpod" / "handler.py"
API_KEY = "cle-essai"
ENDPOINT = "point-acces"
VOLUME_ID = "volume-essai"
DATACENTER = "EU-RO-1"
S3_ACCESS_KEY = "user_essai"
# Petites pages, pour que la suite d'une liste soit toujours demandée.
PAGE = 2


def load_envelope() -> types.ModuleType:
    spec = importlib.util.spec_from_file_location("vialo_envelope", ENVELOPE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def settings() -> dict[str, str]:
    return {
        "VIALO_RUNNER": "runpod",
        "RUNPOD_API_KEY": API_KEY,
        "RUNPOD_ENDPOINT_ID": ENDPOINT,
        "RUNPOD_VOLUME_ID": VOLUME_ID,
        "RUNPOD_DATACENTER": DATACENTER,
        "RUNPOD_S3_ACCESS_KEY": S3_ACCESS_KEY,
        "RUNPOD_S3_SECRET_KEY": "rps_essai",
    }


class Job:
    def __init__(self, job_id: str, payload: dict):
        self.id = job_id
        self.payload = payload
        self.status = "IN_QUEUE"
        self.output = None
        self.future = None


class FakeRunPod:
    def __init__(self, volume: Path, envelope: types.ModuleType):
        self.volume = volume
        volume.mkdir()
        self.envelope = envelope
        self.jobs: dict[str, Job] = {}
        self.submitted: list[dict] = []
        self.cancelled: list[str] = []
        self.progress: list[str] = []
        self.execute = True  # False : aucun GPU libre, la tâche attend
        self.run_error = False
        self.deny_delete = False
        self._count = 0
        self._loop = asyncio.new_event_loop()
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), _Requests)
        self._server.cloud = self
        self.url = f"http://127.0.0.1:{self._server.server_address[1]}"
        for target in (self._loop.run_forever, self._server.serve_forever):
            threading.Thread(target=target, daemon=True).start()

    def sdk(self) -> types.ModuleType:
        """Le peu du paquet `runpod` que l'enveloppe utilise."""

        def progress_update(job: dict, progress: str) -> None:
            self.jobs[job["id"]].output = progress
            self.progress.append(progress)

        module = types.ModuleType("runpod")
        module.serverless = types.SimpleNamespace(progress_update=progress_update)
        return module

    def submit(self, body: dict) -> Job:
        self._count += 1
        job = Job(f"tache-{self._count}", body["input"])
        self.submitted.append(body)
        self.jobs[job.id] = job
        if self.execute:
            job.future = asyncio.run_coroutine_threadsafe(self._work(job), self._loop)
        return job

    async def _work(self, job: Job) -> None:
        job.status = "IN_PROGRESS"
        result = await self.envelope.handler({"id": job.id, "input": job.payload})
        job.output = result
        job.status = "FAILED" if "error" in result else "COMPLETED"

    def cancel(self, job_id: str) -> None:
        self.cancelled.append(job_id)
        job = self.jobs[job_id]
        job.status = "CANCELLED"
        if job.future is not None:
            job.future.cancel()

    def files(self, folder: str) -> list[str]:
        root = self.volume / folder
        return sorted(p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file())

    def close(self) -> None:
        for job in self.jobs.values():
            if job.future is not None and not job.future.done():
                job.future.cancel()
        # Laisse les annulations arrêter leurs processus avant d'arrêter la boucle.
        asyncio.run_coroutine_threadsafe(asyncio.sleep(0.2), self._loop).result(timeout=10)
        self._loop.call_soon_threadsafe(self._loop.stop)
        self._server.shutdown()
        self._server.server_close()


class _Requests(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args) -> None:
        pass

    def _send(self, status: int, body: bytes = b"", headers: dict | None = None) -> None:
        self.send_response(status)
        headers = {"Content-Length": str(len(body))} | (headers or {})
        for name, value in headers.items():
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status: int, value: dict) -> None:
        self._send(status, json.dumps(value).encode(), {"Content-Type": "application/json"})

    def _s3_error(self, status: int, code: str) -> None:
        body = f"<Error><Code>{code}</Code><Message>{code}</Message></Error>".encode()
        self._send(status, b"" if self.command == "HEAD" else body)

    def _route(self) -> None:
        cloud = self.server.cloud
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        url = urlsplit(self.path)
        parts = unquote(url.path).lstrip("/").split("/")
        if parts[0] == "v2":
            self._rest(cloud, parts[1:], body)
            return
        scope = f"Credential={S3_ACCESS_KEY}/"
        authorization = self.headers.get("Authorization", "")
        if scope not in authorization or f"/{DATACENTER}/s3/" not in authorization:
            self._s3_error(403, "AccessDenied")
        elif parts[0] != VOLUME_ID:
            self._s3_error(404, "NoSuchBucket")
        else:
            self._s3(cloud, "/".join(parts[1:]), parse_qs(url.query), body)

    def _rest(self, cloud: FakeRunPod, parts: list[str], body: bytes) -> None:
        if self.headers.get("Authorization") != f"Bearer {API_KEY}" or parts[0] != ENDPOINT:
            self._json(401, {"error": "unauthorized"})
            return
        action, job_id = parts[1], parts[2] if len(parts) > 2 else None
        if action == "run" and cloud.run_error:
            cloud.submitted.append(json.loads(body))
            self._json(500, {"error": "boum"})
        elif action == "run":
            job = cloud.submit(json.loads(body))
            self._json(200, {"id": job.id, "status": "IN_QUEUE"})
        elif job_id not in cloud.jobs:
            self._json(404, {"error": "not found"})
        elif action == "cancel":
            cloud.cancel(job_id)
            self._json(200, {"id": job_id, "status": "CANCELLED"})
        else:
            job = cloud.jobs[job_id]
            answer = {"id": job.id, "status": job.status}
            if job.output is not None:
                answer["output"] = job.output
            self._json(200, answer)

    def _s3(self, cloud: FakeRunPod, key: str, query: dict, body: bytes) -> None:
        path = cloud.volume / key
        if self.command == "GET" and not key:
            self._list(cloud, query)
        elif self.command == "PUT":
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)
            self._send(200, headers={"ETag": '"essai"'})
        elif self.command == "DELETE":
            if cloud.deny_delete:
                self._s3_error(403, "AccessDenied")
                return
            if path.is_file():
                path.unlink()
            elif path.is_dir() and not any(path.iterdir()):
                path.rmdir()
            self._send(204)
        elif not path.is_file():
            self._s3_error(404, "NoSuchKey")
        else:
            content = path.read_bytes()
            headers = {"ETag": '"essai"', "Last-Modified": "Thu, 01 Jan 2026 00:00:00 GMT"}
            headers["Content-Length"] = str(len(content))
            self._send(200, content, headers)

    def _list(self, cloud: FakeRunPod, query: dict) -> None:
        prefix = query.get("prefix", [""])[0]
        after = query.get("continuation-token", [""])[0]
        entries = {}
        for path in cloud.volume.rglob("*"):
            # Comme RunPod, les dossiers vides apparaissent dans la liste.
            if path.is_file() or not any(path.iterdir()):
                name = path.relative_to(cloud.volume).as_posix()
                entries[name] = path.stat().st_size if path.is_file() else 0
        keys = sorted(k for k in entries if k.startswith(prefix) and k > after)
        page, truncated = keys[:PAGE], len(keys) > PAGE
        xml = "".join(
            f"<Contents><Key>{escape(key)}</Key><Size>{entries[key]}</Size></Contents>"
            for key in page
        )
        if truncated:
            xml += f"<NextContinuationToken>{escape(page[-1])}</NextContinuationToken>"
        xml += f"<IsTruncated>{str(truncated).lower()}</IsTruncated>"
        namespace = "http://s3.amazonaws.com/doc/2006-03-01/"
        self._send(200, f'<ListBucketResult xmlns="{namespace}">{xml}</ListBucketResult>'.encode())

    do_GET = do_HEAD = do_PUT = do_POST = do_DELETE = _route
