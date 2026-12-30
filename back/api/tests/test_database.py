"""Migrations et réglages."""

import shutil
import sqlite3
from contextlib import closing

from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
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

    migrations = tmp_path / "migrations"
    shutil.copytree(db.MIGRATIONS, migrations, ignore=shutil.ignore_patterns("__pycache__"))
    (migrations / "versions" / "9999_essai.py").write_text(
        "import sqlalchemy as sa\nfrom alembic import op\n"
        "revision, down_revision = '9999', '0001'\n"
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
