"""mission, capture, task, scene."""

import sqlalchemy as sa
from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "mission",
        sa.Column("id", sa.String(36), nullable=False),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("line_geojson", sa.String(), nullable=False),
        sa.Column("length_m", sa.Double(), nullable=False),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("reservation_id", sa.String(36), nullable=True),
        sa.Column("reservation_token_hash", sa.String(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_mission"),
        sa.CheckConstraint(
            "state IN ('free', 'reserved', 'computing', 'done')", name=op.f("ck_mission_state")
        ),
    )
    op.create_table(
        "capture",
        sa.Column("id", sa.String(36), nullable=False),
        sa.Column("mission_id", sa.String(36), nullable=False),
        sa.Column("reservation_id", sa.String(36), nullable=False),
        sa.Column("direction", sa.String(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("segment_count", sa.Integer(), nullable=False),
        sa.Column("latitude", sa.Double(), nullable=True),
        sa.Column("longitude", sa.Double(), nullable=True),
        sa.Column("heading_deg", sa.Double(), nullable=True),
        sa.Column("received_at", sa.DateTime(), nullable=False),
        sa.Column("active_scene_id", sa.String(36), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_capture"),
        sa.ForeignKeyConstraint(
            ["mission_id"], ["mission.id"], name="fk_capture_mission_id_mission"
        ),
        sa.ForeignKeyConstraint(
            ["active_scene_id"], ["scene.id"], name="fk_capture_active_scene_id_scene"
        ),
        sa.UniqueConstraint(
            "reservation_id", "direction", "position", name="uq_capture_reservation_id"
        ),
        sa.CheckConstraint("direction IN ('out', 'back')", name=op.f("ck_capture_direction")),
    )
    op.create_index("ix_capture_mission_id", "capture", ["mission_id"])
    op.create_table(
        "task",
        sa.Column("id", sa.String(36), nullable=False),
        sa.Column("capture_id", sa.String(36), nullable=False),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("stage", sa.String(), nullable=True),
        sa.Column("code", sa.String(), nullable=True),
        sa.Column("message", sa.String(), nullable=True),
        sa.Column("job_id", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("started_at", sa.DateTime(), nullable=True),
        sa.Column("finished_at", sa.DateTime(), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_task"),
        sa.ForeignKeyConstraint(["capture_id"], ["capture.id"], name="fk_task_capture_id_capture"),
        sa.CheckConstraint(
            "state IN ('queued', 'running', 'succeeded', 'rejected', 'failed')",
            name=op.f("ck_task_state"),
        ),
    )
    op.create_index("ix_task_capture_id", "task", ["capture_id"])
    op.create_index("ix_task_state_created_at", "task", ["state", "created_at"])
    op.create_table(
        "scene",
        sa.Column("id", sa.String(36), nullable=False),
        sa.Column("capture_id", sa.String(36), nullable=False),
        sa.Column("task_id", sa.String(36), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_scene"),
        sa.ForeignKeyConstraint(["capture_id"], ["capture.id"], name="fk_scene_capture_id_capture"),
        sa.ForeignKeyConstraint(["task_id"], ["task.id"], name="fk_scene_task_id_task"),
    )
    op.create_index("ix_scene_capture_id", "scene", ["capture_id"])
