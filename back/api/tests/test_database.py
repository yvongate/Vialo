"""Migrations et réglages."""

import shutil
import sqlite3
from contextlib import closing

import pytest
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine

from vialo_api import db, settings, states
from vialo_api.models import Base


def test_migrations_build_the_schema_of_the_models(storage, sessions):
    engine = create_engine(f"sqlite:///{storage.database.as_posix()}")
    with engine.connect() as connection:
        differences = compare_metadata(MigrationContext.configure(connection), Base.metadata)
    engine.dispose()

    assert differences == []
    with closing(sqlite3.connect(storage.database)) as base:
        assert base.execute("PRAGMA journal_mode").fetchone() == ("wal",)


def test_the_database_is_copied_before_a_new_migration(tmp_path, monkeypatch, storage, sessions):
    mission_id = states.create_trial_mission(sessions)
    db.open_database(storage)
    assert list(storage.root.glob("*.avant-*")) == []

    config = Config()
    config.set_main_option("script_location", str(db.MIGRATIONS).replace("%", "%%"))
    head = ScriptDirectory.from_config(config).get_current_head()
    migrations = tmp_path / "migrations"
    shutil.copytree(db.MIGRATIONS, migrations, ignore=shutil.ignore_patterns("__pycache__"))
    (migrations / "versions" / "9999_essai.py").write_text(
        "import sqlalchemy as sa\nfrom alembic import op\n"
        f"revision, down_revision = '9999', '{head}'\n"
        "branch_labels = depends_on = None\n"
        "def upgrade():\n"
        "    with op.batch_alter_table('mission', recreate='always') as table:\n"
        "        table.add_column(sa.Column('note', sa.String()))\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(db, "MIGRATIONS", migrations)

    db.open_database(storage)

    def columns(path):
        with closing(sqlite3.connect(path)) as base:
            names = [row[1] for row in base.execute("PRAGMA table_info(mission)")]
            ids = [row[0] for row in base.execute("SELECT id FROM mission")]
        return names, ids

    names, ids = columns(storage.database)
    assert "note" in names and ids == [mission_id]
    names, ids = columns(storage.root / "db.sqlite.avant-9999")
    assert "note" not in names and ids == [mission_id]


def test_a_database_from_before_the_accounts_keeps_its_streets_and_rules(tmp_path, storage):
    """La migration 0002 reconstruit la table des missions : rien ne doit s'y perdre."""
    migrations = tmp_path / "migrations"
    shutil.copytree(db.MIGRATIONS, migrations, ignore=shutil.ignore_patterns("__pycache__"))
    for later in ("0002_accounts.py", "0003_password_reset.py"):
        (migrations / "versions" / later).unlink()
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(db, "MIGRATIONS", migrations)
        db.open_database(storage)
    with closing(sqlite3.connect(storage.database)) as base, base:
        base.execute(
            "INSERT INTO mission (id, name, line_geojson, length_m, state)"
            " VALUES ('m', 'Rue A', '{}', 100, 'done')"
        )

    db.open_database(storage)

    with closing(sqlite3.connect(storage.database)) as base:
        row = base.execute("SELECT name, state, account_id FROM mission").fetchone()
        assert row == ("Rue A", "done", None)
        with pytest.raises(sqlite3.IntegrityError):
            base.execute("UPDATE mission SET state = 'perdue'")
    assert (storage.root / "db.sqlite.avant-0003").is_file()


def test_a_database_from_before_the_reset_codes_keeps_its_accounts(tmp_path, storage):
    migrations = tmp_path / "migrations"
    shutil.copytree(db.MIGRATIONS, migrations, ignore=shutil.ignore_patterns("__pycache__"))
    (migrations / "versions" / "0003_password_reset.py").unlink()
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(db, "MIGRATIONS", migrations)
        db.open_database(storage)
    with closing(sqlite3.connect(storage.database)) as base, base:
        base.execute("INSERT INTO account VALUES ('a', 'kofi.b', 'x', '2026-12-30 10:00:00')")
        base.execute("INSERT INTO session VALUES ('t', 'a', '2026-12-30 10:00:00')")

    db.open_database(storage)

    with closing(sqlite3.connect(storage.database)) as base:
        assert base.execute("SELECT pseudo FROM account").fetchall() == [("kofi.b",)]
        assert base.execute("SELECT token_hash FROM session").fetchall() == [("t",)]
        assert base.execute("SELECT COUNT(*) FROM password_reset").fetchone() == (0,)


def test_env_file_is_completed_by_the_environment(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text(
        '# réglages\nVIALO_RUNNER=fake\nexport VIALO_FAKE_SCENE="data/scenes/essai"\n'
        "VIALO_DATA_DIR=ailleurs\nVIDE=\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(settings, "ENV_FILE", env_file)

    env = settings.load_env({"VIALO_DATA_DIR": "data/autre"})

    assert env == {
        "VIALO_RUNNER": "fake",
        "VIALO_FAKE_SCENE": "data/scenes/essai",
        "VIALO_DATA_DIR": "data/autre",
    }
    assert settings.data_dir(env) == settings.PROJECT_ROOT / "data" / "autre"
    assert settings.data_dir({}) == settings.PROJECT_ROOT / "data" / "server"
    assert (settings.PROJECT_ROOT / "back" / "api" / "pyproject.toml").is_file()
