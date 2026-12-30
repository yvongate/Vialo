"""Tables du serveur. Une capture est un « morceau » de vidéo du PRD.

Toute modification passe par une nouvelle migration dans `migrations/versions/`.
"""

from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    MetaData,
    String,
    TypeDecorator,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

MISSION_STATES = ("free", "reserved", "computing", "done")
TASK_STATES = ("queued", "running", "succeeded", "rejected", "failed")
DIRECTIONS = ("out", "back")


def new_id() -> str:
    return str(uuid4())


def now() -> datetime:
    return datetime.now(UTC)


class UTCDateTime(TypeDecorator):
    """SQLite ne garde pas le fuseau : on range de l'UTC et on le rend à la lecture."""

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value, dialect):
        return None if value is None else value.astimezone(UTC).replace(tzinfo=None)

    def process_result_value(self, value, dialect):
        return None if value is None else value.replace(tzinfo=UTC)


def _one_of(column: str, values: tuple[str, ...]) -> str:
    listed = ", ".join(f"'{value}'" for value in values)
    return f"{column} IN ({listed})"


class Base(DeclarativeBase):
    # Des noms stables, pour que les migrations suivantes puissent désigner les contraintes.
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(column_0_label)s",
            "uq": "uq_%(table_name)s_%(column_0_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
            "pk": "pk_%(table_name)s",
        }
    )


class Mission(Base):
    __tablename__ = "mission"
    __table_args__ = (CheckConstraint(_one_of("state", MISSION_STATES), name="state"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    name: Mapped[str]
    line_geojson: Mapped[str]
    length_m: Mapped[float]
    state: Mapped[str] = mapped_column(default="free")
    reservation_id: Mapped[str | None] = mapped_column(String(36))
    reservation_token_hash: Mapped[str | None]


class Capture(Base):
    __tablename__ = "capture"
    __table_args__ = (
        UniqueConstraint("reservation_id", "direction", "position"),
        CheckConstraint(_one_of("direction", DIRECTIONS), name="direction"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    mission_id: Mapped[str] = mapped_column(ForeignKey("mission.id"), index=True)
    reservation_id: Mapped[str] = mapped_column(String(36))
    direction: Mapped[str]
    position: Mapped[int]
    segment_count: Mapped[int]
    latitude: Mapped[float | None]
    longitude: Mapped[float | None]
    heading_deg: Mapped[float | None]
    received_at: Mapped[datetime] = mapped_column(UTCDateTime, default=now)
    # La scène pointe vers la capture et inversement : `use_alter` casse le cycle.
    active_scene_id: Mapped[str | None] = mapped_column(ForeignKey("scene.id", use_alter=True))


class Task(Base):
    __tablename__ = "task"
    __table_args__ = (
        CheckConstraint(_one_of("state", TASK_STATES), name="state"),
        Index("ix_task_state_created_at", "state", "created_at"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    capture_id: Mapped[str] = mapped_column(ForeignKey("capture.id"), index=True)
    state: Mapped[str] = mapped_column(default="queued")
    stage: Mapped[str | None]
    code: Mapped[str | None]
    message: Mapped[str | None]
    job_id: Mapped[str | None]
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=now)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class Scene(Base):
    """Jamais modifiée : une reconstruction crée une nouvelle scène (AD-6)."""

    __tablename__ = "scene"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    capture_id: Mapped[str] = mapped_column(ForeignKey("capture.id"), index=True)
    task_id: Mapped[str] = mapped_column(ForeignKey("task.id"))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=now)
