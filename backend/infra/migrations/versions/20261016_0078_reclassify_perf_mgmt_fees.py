"""reclassify historical copy-trade perf / PAMM mgmt fees out of ib_commission

Audit on 2026-10-16 (end-to-end platform test) surfaced that the Transaction
ledger had 13 rows marked ``type='ib_commission'``, of which 99.99 % were
actually copy-trade or PAMM performance / management fees mis-labelled by
the writers in copy_engine, social_service and stats_engine.

That left the user-facing transaction history and admin filter showing
"IB Commission" for income that is nothing of the sort. Analytics already
grouped these three types together under master-earnings, so the aggregate
numbers were right — but every row-level view (CSV / PDF export, user
history, admin ledger) was misleading.

Writers were also fixed in the same commit so new rows land in the right
bucket. This migration:
  • Reclassifies historical rows by their description text.
  • Leaves genuine IB payouts ("IB payout released ..." + "IB commission L1
    ..." + "IB commission L2 ...") as ``ib_commission``.
  • Idempotent: a second run matches nothing.

Confirmed with the operator — no real users on the ledger, these are the
test history.
"""

from alembic import op


revision = "0078"
down_revision = "0077"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Copy-trade performance fee (gateway/copy_engine.py)
    op.execute(
        "UPDATE transactions SET type='performance_fee' "
        "WHERE type='ib_commission' AND description='Performance fee earned from copy trade'"
    )
    # PAMM manager performance fee (admin/social_service.py distribute_pamm_profit)
    op.execute(
        "UPDATE transactions SET type='performance_fee' "
        "WHERE type='ib_commission' AND description='PAMM manager performance fee earnings'"
    )
    # PAMM annual management fee (gateway/engines/stats_engine.py)
    op.execute(
        "UPDATE transactions SET type='management_fee' "
        "WHERE type='ib_commission' "
        "AND description LIKE 'Management fee earned from investor allocation%'"
    )


def downgrade() -> None:
    # Flat rollback — pushes every reclassified row back to ib_commission.
    op.execute(
        "UPDATE transactions SET type='ib_commission' "
        "WHERE type='performance_fee' AND description IN ("
        "'Performance fee earned from copy trade', "
        "'PAMM manager performance fee earnings')"
    )
    op.execute(
        "UPDATE transactions SET type='ib_commission' "
        "WHERE type='management_fee' "
        "AND description LIKE 'Management fee earned from investor allocation%'"
    )
