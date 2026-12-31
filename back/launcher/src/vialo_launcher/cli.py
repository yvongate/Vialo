"""Commande `vialo-launcher` : faire avancer la file, relancer un morceau en panne."""

import argparse
import logging
import sys

from vialo_api import states
from vialo_api.db import open_database
from vialo_api.settings import SettingsError, data_dir, load_env
from vialo_api.storage import Storage

from . import processes
from .loop import Launcher
from .runners import make_runner


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="vialo-launcher", description="Lanceur de Vialo.")
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("run", help="traiter la file (Ctrl+C pour arrêter)")
    run.add_argument("--until-idle", action="store_true", help="s'arrêter quand la file est vide")
    run.add_argument("--interval", type=float, default=5.0, help="secondes entre deux suivis")
    retry = commands.add_parser("retry", help="relancer un morceau en panne")
    retry.add_argument("capture_id")
    args = parser.parse_args(argv)
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")

    env = load_env()
    storage = Storage(data_dir(env))
    if args.command == "retry":
        try:
            task_id = states.retry_capture(open_database(storage), args.capture_id)
        except states.StateError as error:
            sys.exit(f"{error.code} : {error.message}")
        print(f"Nouvelle tâche : {task_id}")
        return

    try:
        runner = make_runner(env, storage)
    except SettingsError as error:
        sys.exit(str(error))
    launcher = Launcher(open_database(storage), storage, runner)
    # Deux lanceurs sur la même file se saboteraient : deux calculs payants.
    with processes.exclusive_lock(storage.root / "launcher.lock") as is_alone:
        if not is_alone:
            sys.exit("Un lanceur traite déjà ces données : arrêtez-le, ou laissez-le faire.")
        try:
            launcher.run(args.interval, args.until_idle)
        except KeyboardInterrupt:
            print(
                "Lanceur arrêté. Un calcul en cours continue et sera repris au prochain lancement."
            )
