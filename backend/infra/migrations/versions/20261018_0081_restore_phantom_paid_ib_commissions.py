"""restore phantom-paid IB commissions to pending so audited flow can pay them

The pre-audit distribute_ib_commission writer (removed by the Oct 2026
hardening) marked IB commissions status='paid' and incremented
ib_profiles.total_earned unconditionally — but silently SKIPPED crediting a
Transaction row when the IB had no active live trading account. Result: for
that specific class of IBs, the UI showed "earned" money that never actually
reached a wallet.

Discovered on prod 2026-10-18 during the IB-commission accuracy audit:

  IB IBDLP3Z1BQ  (lokeshkgj@gmail.com)
    marked_paid       = $488.44  (across 19 ib_commissions rows)
    actually_credited = $0       (zero rows in transactions.type='ib_commission')
    live_accounts     = 0
    paid_at           = NULL on every row  ← phantom-paid signature

Only lokesh is affected; honey (IBVJW6N37Z) got the same code path but had
a live account so her $0.62 did credit.

The current audited flow:
  1. distribute_ib_commission() lands the row as status='pending' and
     bumps ib_profiles.pending_payout.
  2. Admin triggers approve_ib_payout() which locks the live account,
     writes a Transaction, flips status='paid' + sets paid_at.
     With no live account it refuses the payout (HTTP 400) — the operator
     is told to ask the IB to open an account first.

Restore the phantom-paid rows so they re-enter that flow:
  - IBCommission.status = 'paid' AND paid_at IS NULL  →  reset to 'pending'.
  - ib_profiles.total_earned      →  reduced by the restored amount.
  - ib_profiles.pending_payout    →  increased by the restored amount.

When the affected IB opens a live account, the admin presses "Approve payout"
on the IB page and gets a correctly audit-logged, idempotent credit.
"""

from alembic import op


revision = "0081"
down_revision = "0080"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Reclassify affected commission rows + reconcile the IB profile totals.
    # Precision matters: both honey and lokesh had rows marked
    # status='paid' AND paid_at IS NULL (the old writer never set paid_at),
    # so NULL alone can't distinguish them. honey has a matching Transaction
    # ledger entry for every dollar of her commissions — only IBs whose
    # ledger total is LESS than their marked-paid total have phantom-paid
    # rows. Those are the only IBs we touch.
    #
    # Idempotent: a second run finds no gap (phantom rows now 'pending',
    # pending_payout now matches the restored amount).
    op.execute(
        """
        WITH ib_gap AS (
            SELECT
                ibp.id AS ib_id,
                COALESCE(SUM(ic.amount) FILTER (WHERE ic.status='paid' AND ic.paid_at IS NULL), 0) AS phantom_paid,
                (SELECT COALESCE(SUM(t.amount), 0)
                   FROM transactions t
                  WHERE t.user_id = ibp.user_id
                    AND t.type = 'ib_commission') AS actually_credited
            FROM ib_profiles ibp
            LEFT JOIN ib_commissions ic ON ic.ib_id = ibp.id
            GROUP BY ibp.id, ibp.user_id
        ),
        bad_ibs AS (
            SELECT ib_id, phantom_paid - actually_credited AS gap
            FROM ib_gap
            WHERE phantom_paid > actually_credited + 0.01
        ),
        reset AS (
            UPDATE ib_commissions
            SET status = 'pending'
            WHERE status = 'paid'
              AND paid_at IS NULL
              AND ib_id IN (SELECT ib_id FROM bad_ibs)
            RETURNING ib_id, amount
        ),
        restored AS (
            SELECT ib_id, SUM(amount) AS amt FROM reset GROUP BY ib_id
        )
        UPDATE ib_profiles ibp
        SET
            total_earned   = GREATEST(COALESCE(ibp.total_earned, 0) - r.amt, 0),
            pending_payout = COALESCE(ibp.pending_payout, 0) + r.amt
        FROM restored r
        WHERE ibp.id = r.ib_id;
        """
    )


def downgrade() -> None:
    # Only flip back the IBs we touched — identified the same way as
    # upgrade: pending_payout > actually_credited AND phantom-paid rows
    # (status='pending', paid_at IS NULL) exist. Still can't manufacture
    # the missing Transaction row, so the historical phantom-paid shape
    # returns for those IBs only.
    op.execute(
        """
        WITH ib_gap AS (
            SELECT
                ibp.id AS ib_id,
                COALESCE(SUM(ic.amount) FILTER (WHERE ic.status='pending' AND ic.paid_at IS NULL), 0) AS to_restore,
                (SELECT COALESCE(SUM(t.amount), 0)
                   FROM transactions t
                  WHERE t.user_id = ibp.user_id
                    AND t.type = 'ib_commission') AS actually_credited,
                COALESCE(ibp.pending_payout, 0) AS cur_pending
            FROM ib_profiles ibp
            LEFT JOIN ib_commissions ic ON ic.ib_id = ibp.id
            GROUP BY ibp.id, ibp.user_id, ibp.pending_payout
        ),
        bad_ibs AS (
            SELECT ib_id, to_restore FROM ib_gap
            WHERE to_restore > 0 AND cur_pending >= to_restore - 0.01
        ),
        reset AS (
            UPDATE ib_commissions
            SET status = 'paid'
            WHERE status = 'pending'
              AND paid_at IS NULL
              AND ib_id IN (SELECT ib_id FROM bad_ibs)
            RETURNING ib_id, amount
        ),
        restored AS (
            SELECT ib_id, SUM(amount) AS amt FROM reset GROUP BY ib_id
        )
        UPDATE ib_profiles ibp
        SET
            total_earned   = COALESCE(ibp.total_earned, 0) + r.amt,
            pending_payout = GREATEST(COALESCE(ibp.pending_payout, 0) - r.amt, 0)
        FROM restored r
        WHERE ibp.id = r.ib_id;
        """
    )
