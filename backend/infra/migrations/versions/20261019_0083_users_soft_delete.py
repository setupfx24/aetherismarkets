"""users soft-delete: deleted_at column + partial unique email index

Operator ask (2026-10-19): the admin "Delete user" button hard-deletes the
row plus every related record (trades, deposits, positions, KYC, etc.).
That makes the user vanish from the Dashboard total AND the Users-page
total simultaneously — so there is nothing to audit afterwards and no way
to restore a user that was deleted by mistake.

Soft-delete model (added here):
  users.deleted_at TIMESTAMPTZ NULL
    NULL     → active user, counted everywhere.
    non-NULL → deleted; hidden from Users page, hidden from Dashboard,
               refused on login, visible on a new "Deleted Users" admin
               page where super_admin can either Restore or Permanently
               delete (the old nuclear path).

Email uniqueness: the existing index ``ux_users_email_lower`` enforces one
row per lower(email) across the whole table. If a user is soft-deleted
and later tries to re-register with the same email, the new signup would
collide. Options:
  (A) Keep the hard uniqueness — a deleted email is permanently reserved.
      Admin must permanently-delete the old row before the email can be
      re-used. Simplest, matches most compliance regimes.
  (B) Partial unique index WHERE deleted_at IS NULL — allows re-registration
      after soft-delete, but orphans the old row's email string from the
      namespace. Riskier (if the same person signs up again under a slightly
      different flow, you can end up with two distinct accounts "for" one
      email — easy to confuse).

Picking (A) by default: the migration keeps the full-table unique index on
lower(email) and simply adds the deleted_at column. If the operator ever
wants (B), swap the index to the partial form in a follow-up migration.
"""

from alembic import op
import sqlalchemy as sa


revision = "0083"
down_revision = "0082"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "deleted_at",
            sa.DateTime(timezone=True),
            nullable=True,
        ),
    )
    # Fast "find non-deleted users" scans (login, list, lookup) stay fast.
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_users_not_deleted
            ON users (deleted_at)
            WHERE deleted_at IS NULL;
        """
    )
    # Fast "find deleted users" page scans too.
    op.execute(
        """
        CREATE INDEX IF NOT EXISTS ix_users_deleted
            ON users (deleted_at DESC)
            WHERE deleted_at IS NOT NULL;
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_users_deleted;")
    op.execute("DROP INDEX IF EXISTS ix_users_not_deleted;")
    op.drop_column("users", "deleted_at")
