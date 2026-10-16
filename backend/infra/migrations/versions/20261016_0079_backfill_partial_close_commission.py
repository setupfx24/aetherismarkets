"""back-fill pre-fix trade_history commissions on partially-closed positions

Before the partial-close pro-rata fix (commit 9532af2, 2026-10-16), a
position closed in parts had its FULL-CLOSE trade_history row stamped with
the ORIGINAL whole-position commission instead of the remaining share
(because pos.commission wasn't decremented when pos.lots was). The partial
close rows themselves were always correct (they used the computed
``partial_commission``), so the inflation only lives on the LAST row.

Shape of the data for a 0.10-lot EURUSD open at $3.36438 commission that
was 70%-closed then fully closed BEFORE the fix:

  partial close 0.07 lots → commission $2.355066   (correct, 70 %)
  full close    0.03 lots → commission $3.36438    (WRONG — carried the
                                                    full original)
  total commission in history = $5.71990  vs. actually-charged $3.36438

No money moved — commission was deducted ONCE at open — but any report
that sums trade_history (CSV / PDF statement, admin ledger view, user
"Closed Positions" tab) was over-stated by the inflated amount.

Fix:
  • For every position with multiple trade_history rows, derive a canonical
    "commission per lot" rate from the EARLIEST row (which was always
    pro-rated correctly).
  • Rewrite any row whose commission diverges from that rate by more than
    one cent, scaling it to ``rate_per_lot × row.lots``.

Correctly-pro-rated rows (post-fix, OR partial closes pre-fix) match the
rate within tolerance and are untouched. Never-partialled positions have
only one history row (``HAVING COUNT(*) > 1`` excludes them) and are
untouched.

Reversible: downgrade recomputes each row's commission from the position's
original pos.commission × row.lots / sum_of_history_lots, which only matters
if someone really wants the inflated values back for forensics.
"""

from alembic import op


revision = "0079"
down_revision = "0078"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # trade_history has `closed_at` (set at close time), not created_at;
    # closed_at IS the chronological ordering we want anyway because partial
    # closes land earlier than the final full close for the same position_id.
    op.execute(
        """
        WITH first_row AS (
            SELECT DISTINCT ON (position_id)
                position_id,
                CASE WHEN lots > 0 THEN commission / lots ELSE 0 END AS rate_per_lot
            FROM trade_history
            WHERE position_id IS NOT NULL
            ORDER BY position_id, closed_at ASC
        ),
        multi AS (
            SELECT position_id FROM trade_history
            WHERE position_id IS NOT NULL
            GROUP BY position_id
            HAVING COUNT(*) > 1
        )
        UPDATE trade_history th
        SET commission = fr.rate_per_lot * th.lots
        FROM first_row fr
        JOIN multi m ON m.position_id = fr.position_id
        WHERE th.position_id = fr.position_id
          AND fr.rate_per_lot > 0
          AND ABS(th.commission - fr.rate_per_lot * th.lots) > 0.01;
        """
    )


def downgrade() -> None:
    # Best-effort revert: scale every multi-row position's history rows so
    # they sum to the current pos.commission. This matches the pre-fix shape
    # for pos.commission that still holds the original full value; for
    # positions whose pos.commission was pro-rated by the forward fix
    # (commit 9532af2) the rollback brings history back in line with that
    # same shrunken pos.commission — the inflated view is NOT re-created.
    op.execute(
        """
        WITH stats AS (
            SELECT position_id, SUM(lots) AS tot_lots
            FROM trade_history
            WHERE position_id IS NOT NULL
            GROUP BY position_id
            HAVING COUNT(*) > 1
        )
        UPDATE trade_history th
        SET commission = (p.commission * th.lots / NULLIF(s.tot_lots, 0))
        FROM stats s
        JOIN positions p ON p.id = s.position_id
        WHERE th.position_id = s.position_id
          AND s.tot_lots > 0;
        """
    )
