"""Ouverture de la base SQLite, partagée par l'API, ses commandes et le lanceur (AD-15)."""

import logging
import sqlite3
from contextlib import closing
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from .storage import Storage

MIGRATIONS = Path(__file__).parent / "migrations"
Sessions = sessionmaker[Session]
# Ses messages à chaque ouverture ne disent rien à la personne.
logging.getLogger("alembic").setLevel(logging.WARNING)


def _engine(path: Path, foreign_keys: bool) -> Engine:
    engine = create_engine(f"sqlite:///{path.as_posix()}", connect_args={"timeout": 30})

    @event.listens_for(engine, "connect")
    def configure(connection, _record):
        connection.isolation_level = None  # les transactions sont ouvertes par `begin` ci-dessous
        with closing(connection.cursor()) as cursor:
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute(f"PRAGMA foreign_keys={'ON' if foreign_keys else 'OFF'}")

    @event.listens_for(engine, "begin")
    def begin(connection):
        # Le verrou d'écriture est pris d'emblée : ce qu'une fonction lit pour décider d'un état
        # ne peut pas changer avant qu'elle écrive, même avec l'API et le lanceur ensemble.
        connection.exec_driver_sql("BEGIN IMMEDIATE")

    return engine


def _migrate(path: Path) -> None:
    config = Config()
    config.set_main_option("script_location", str(MIGRATIONS).replace("%", "%%"))
    head = ScriptDirectory.from_config(config).get_current_head()
    existed = path.exists()
    # Sans clés étrangères : une migration peut alors reconstruire une table référencée.
    engine = _engine(path, foreign_keys=False)
    try:
        with engine.begin() as connection:
            current = MigrationContext.configure(connection).get_current_revision()
            if current == head:
                return
            if existed and current is not None:
                backup = path.with_name(f"{path.name}.avant-{head}")
                with (
                    closing(sqlite3.connect(path)) as source,
                    closing(sqlite3.connect(backup)) as copy,
                ):
                    source.backup(copy)
            config.attributes["connection"] = connection
            command.upgrade(config, "head")
    finally:
        engine.dispose()


def open_database(storage: Storage) -> Sessions:
    """Crée ou met à jour la base, puis rend la fabrique de sessions.

    Usage : `with sessions.begin() as session:` — une transaction, validée à la sortie du bloc.
    """
    storage.root.mkdir(parents=True, exist_ok=True)
    _migrate(storage.database)
    return sessionmaker(_engine(storage.database, foreign_keys=True), expire_on_commit=False)
