"""rename premium-IB role sub_broker -> master_ib

The IB downline — where a user comes in under an IB and themselves becomes
an IB with better revenue share — was historically called "sub_broker" in
code and in the admin UI. That collides with the white-label TRUE sub-broker
concept (a tenant minted under another broker, with its own domain, run
through broker.sub_brokers permission and users.broker_ancestors).

To stop the confusion:
  users.role 'sub_broker'                                    -> 'master_ib'
  ib_applications.application_data->>'type' == 'sub_broker'  -> 'master_ib'
  users.role CHECK constraint: list master_ib instead of sub_broker.

The permission string 'sub_brokers.*' (plural) is NOT touched — that one
belongs to the white-label broker tenant admin section (/brokers) and is
unrelated.

Confirmed with the operator: no real users on master_ib yet, so a straight
rename is safe. Down-revision reverses it.
"""

from alembic import op


revision = "0077"
down_revision = "0076"
branch_labels = None
depends_on = None


_ROLES_NEW = "('user','admin','super_admin','ib','master_ib','master_trader','broker','employee','manager','support')"
_ROLES_OLD = "('user','admin','super_admin','ib','sub_broker','master_trader','broker')"


def upgrade() -> None:
    # ── 1. Data move ─────────────────────────────────────────────
    # Role rename on users.
    op.execute("UPDATE users SET role = 'master_ib' WHERE role = 'sub_broker'")
    # IBApplication type is stored inside the JSON column application_data.
    op.execute(
        "UPDATE ib_applications "
        "SET application_data = jsonb_set(application_data, '{type}', '\"master_ib\"') "
        "WHERE application_data->>'type' = 'sub_broker'"
    )

    # ── 2. Rebuild the users.role CHECK constraint ───────────────
    # The 0063 migration spelled the name 'users_role_check'. Drop defensively
    # (name may differ across branches) and recreate NOT VALID + VALIDATE so
    # the ALTER never blocks writes.
    op.execute("ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check")
    op.execute(
        f"ALTER TABLE users ADD CONSTRAINT users_role_check "
        f"CHECK (role IN {_ROLES_NEW}) NOT VALID"
    )
    op.execute("ALTER TABLE users VALIDATE CONSTRAINT users_role_check")


def downgrade() -> None:
    op.execute(
        "UPDATE ib_applications "
        "SET application_data = jsonb_set(application_data, '{type}', '\"sub_broker\"') "
        "WHERE application_data->>'type' = 'master_ib'"
    )
    op.execute("UPDATE users SET role = 'sub_broker' WHERE role = 'master_ib'")

    op.execute("ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check")
    op.execute(
        f"ALTER TABLE users ADD CONSTRAINT users_role_check "
        f"CHECK (role IN {_ROLES_OLD}) NOT VALID"
    )
    op.execute("ALTER TABLE users VALIDATE CONSTRAINT users_role_check")
