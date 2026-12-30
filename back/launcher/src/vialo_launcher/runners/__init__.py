"""Choix du mode d'après les réglages."""

import os
import shlex
from collections.abc import Mapping
from pathlib import Path

from vialo_api.settings import SettingsError, resolve_path
from vialo_api.storage import Storage

from .base import Runner
from .fake import FakeRunner
from .local import WORKER_COMMAND, LocalRunner
from .runpod import RunPodRunner

__all__ = ["Runner", "make_runner", "split_command"]


def split_command(line: str) -> list[str]:
    if os.name != "nt":
        return shlex.split(line)
    # Sous Windows, les « \ » des chemins ne sont pas des échappements.
    return [part.strip('"') for part in shlex.split(line, posix=False)]


def _required(env: Mapping[str, str], name: str) -> str:
    if not env.get(name):
        raise SettingsError(f"Le mode « {env['VIALO_RUNNER']} » demande le réglage {name}.")
    return env[name]


def _weights(env: Mapping[str, str], name: str) -> Path:
    return resolve_path(_required(env, name))


def make_runner(env: Mapping[str, str], storage: Storage) -> Runner:
    mode = env.get("VIALO_RUNNER")
    if mode == "fake":
        return FakeRunner(storage, resolve_path(_required(env, "VIALO_FAKE_SCENE")))
    if mode == "local":
        return LocalRunner(
            storage,
            split_command(env.get("VIALO_WORKER_COMMAND") or WORKER_COMMAND),
            _weights(env, "VIALO_CHECKPOINT"),
            _weights(env, "VIALO_DEPTH_CHECKPOINT"),
        )
    if mode == "runpod":
        return RunPodRunner(
            storage,
            api_key=_required(env, "RUNPOD_API_KEY"),
            endpoint_id=_required(env, "RUNPOD_ENDPOINT_ID"),
            volume_id=_required(env, "RUNPOD_VOLUME_ID"),
            datacenter=_required(env, "RUNPOD_DATACENTER"),
            s3_access_key=_required(env, "RUNPOD_S3_ACCESS_KEY"),
            s3_secret_key=_required(env, "RUNPOD_S3_SECRET_KEY"),
        )
    raise SettingsError("VIALO_RUNNER doit valoir « fake », « local » ou « runpod ».")
