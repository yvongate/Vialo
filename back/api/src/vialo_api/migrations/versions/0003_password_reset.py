"""password_reset (E06)."""

import sqlalchemy as sa
from alembic import op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "password_reset",
        sa.Column("account_id", sa.String(36), nullable=False),
        sa.Column("code_hash", sa.String(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("failed_attempts", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("account_id", name="pk_password_reset"),
        sa.ForeignKeyConstraint(
            ["account_id"],
            ["account.id"],
            name="fk_password_reset_account_id_account",
            ondelete="CASCADE",
        ),
    )
