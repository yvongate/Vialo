"""Commande `vialo-api` : servir l'API, déposer une vidéo, donner un code de secours."""

import argparse
import json
import sys
from pathlib import Path

import uvicorn

from . import accounts, reception, schemas, states
from .app import create_app
from .db import open_database
from .models import Mission
from .settings import data_dir, load_env
from .storage import Storage

# Toutes les interfaces, pour le téléphone sur le Wi-Fi. L'application refuse ce qui ne vient pas
# du réseau local (`network.py`) : les scènes ne sont pas floutées (INV-1).
HOST = "0.0.0.0"
REFUSED_EXIT = 2


def serve(storage: Storage, port: int, host: str = HOST) -> None:
    uvicorn.run(create_app(storage), host=host, port=port)


def deposit(storage: Storage, args: argparse.Namespace) -> int:
    sessions = open_database(storage)
    try:
        mission_id, received = reception.deposit_videos(
            sessions,
            storage,
            args.videos,
            mission_id=args.mission,
            latitude=args.latitude,
            longitude=args.longitude,
            heading_deg=args.heading,
        )
    except states.StateError as error:
        print(f"{error.code} : {error.message}", file=sys.stderr)
        return 1
    with sessions.begin() as session:
        mission = schemas.mission_out(session, session.get_one(Mission, mission_id))
    result = {
        "mission": mission.model_dump(mode="json"),
        "captures": [capture.capture_id for capture in received],
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return REFUSED_EXIT if any(capture.refusal for capture in received) else 0


def reset_code(storage: Storage, pseudo: str) -> int:
    try:
        code, pseudo = accounts.create_reset_code(open_database(storage), pseudo)
    except states.StateError as error:
        print(f"{error.code} : {error.message}", file=sys.stderr)
        return 1
    print(f"Code de secours de {pseudo} : {code}")
    print("Il sert une fois, pendant 15 minutes, et remplace le code précédent.")
    return 0


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="vialo-api", description="Serveur de Vialo.")
    commands = parser.add_subparsers(dest="command", required=True)
    server = commands.add_parser("serve", help="servir l'API sur le réseau local")
    server.add_argument("--port", type=int, default=8000)
    server.add_argument("--host", default=HOST, help="127.0.0.1 : cette machine seule")
    drop = commands.add_parser("deposit", help="déposer la vidéo d'une mission")
    drop.add_argument(
        "videos", type=Path, nargs="+", help="MP4 ou MOV ; plusieurs : les morceaux dans l'ordre"
    )
    drop.add_argument("--mission", help="mission libre ; sans elle, une mission d'essai est créée")
    drop.add_argument("--latitude", type=float)
    drop.add_argument("--longitude", type=float)
    drop.add_argument("--heading", type=float, help="cap en degrés")
    forgot = commands.add_parser("reset-code", help="donner un code pour un mot de passe oublié")
    forgot.add_argument("pseudo")
    args = parser.parse_args(argv)
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    storage = Storage(data_dir(load_env()))
    if args.command == "serve":
        serve(storage, args.port, args.host)
    elif args.command == "reset-code":
        sys.exit(reset_code(storage, args.pseudo))
    else:
        sys.exit(deposit(storage, args))
