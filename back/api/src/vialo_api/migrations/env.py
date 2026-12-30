"""Lancé par Alembic depuis `vialo_api.db` : la connexion est fournie par l'appelant."""

from alembic import context

from vialo_api.models import Base

context.configure(
    connection=context.config.attributes["connection"],
    target_metadata=Base.metadata,
    render_as_batch=True,  # SQLite ne sait pas modifier une table en place
)

with context.begin_transaction():
    context.run_migrations()
