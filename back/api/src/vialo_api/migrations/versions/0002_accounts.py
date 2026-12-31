"""account, session, et la colonne mission.account_id (E06)."""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "account",
        sa.Column("id", sa.String(36), nullable=False),
        sa.Column("pseudo", sa.String(20, collation="NOCASE"), nullable=False),
        sa.Column("password_hash", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_account"),
        sa.UniqueConstraint("pseudo", name="uq_account_pseudo"),
    )
    op.create_table(
        "session",
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("account_id", sa.String(36), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("token_hash", name="pk_session"),
        sa.ForeignKeyConstraint(
            ["account_id"],
            ["account.id"],
            name="fk_session_account_id_account",
            ondelete="CASCADE",
        ),
    )
    op.create_index("ix_session_account_id", "session", ["account_id"])
    with op.batch_alter_table("mission") as table:
        table.add_column(sa.Column("account_id", sa.String(36), nullable=True))
        table.create_foreign_key(
            "fk_mission_account_id_account",
            "account",
            ["account_id"],
            ["id"],
            ondelete="SET NULL",
        )
