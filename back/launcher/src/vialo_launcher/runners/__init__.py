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
        raise SettingsError("Le mode « runpod » n'est pas encore écrit.")
    raise SettingsError("VIALO_RUNNER doit valoir « fake » ou « local ».")
