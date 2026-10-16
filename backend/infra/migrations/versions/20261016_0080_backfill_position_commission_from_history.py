"""align positions.commission with trade_history for pre-fix partial closes

Companion to 0079. The forward fix (commit 9532af2) decrements pos.commission
when pos.lots is reduced on a partial close, so every post-fix closed
position's commission already matches the final full-close trade_history row.
Pre-fix closed positions still hold the ORIGINAL whole-position commission on
the Position row — the API /api/v1/positions?status=closed returns that
inflated figure even though the trade_history rows are now correct.

Fix: for every CLOSED position with more than one trade_history row, set
positions.commission to the chronologically-last trade_history row's
commission (the remaining-share value). Single-history-row positions and
still-open positions are left untouched.

The forward writer invariants hold afterwards; this is strictly a one-shot
pre-fix cleanup."""

from alembic import op


revision = "0080"
down_revision = "0079"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        WITH last_row AS (
            SELECT DISTINCT ON (position_id)
                position_id, commission AS last_commission
            FROM trade_history
            WHERE position_id IS NOT NULL
            ORDER BY position_id, closed_at DESC
        ),
        multi AS (
            SELECT position_id FROM trade_history
            WHERE position_id IS NOT NULL
            GROUP BY position_id
            HAVING COUNT(*) > 1
        )
        UPDATE positions p
        SET commission = lr.last_commission
        FROM last_row lr
        JOIN multi m ON m.position_id = lr.position_id
        WHERE p.id = lr.position_id
          AND p.status = 'closed'
          AND ABS(p.commission - lr.last_commission) > 0.01;
        """
    )


def downgrade() -> None:
    # Can't recreate the historical inflated value without side storage, and
    # the inflated view is strictly wrong — nothing to put back. No-op.
    pass
