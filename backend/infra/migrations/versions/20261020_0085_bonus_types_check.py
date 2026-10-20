"""widen bonus_offers_bonus_type_check for no_deposit + cashback

The DB check constraint on bonus_offers.bonus_type was created with a
hardcoded allow-list of {deposit, welcome, volume, custom}. The admin UI
has long shown "No Deposit" and "Cashback" as options and migration
20261020 wired working engine hooks for both — but the CHECK rejected
every insert, so no admin could actually save a no_deposit / cashback
offer. This migration swaps the allow-list for the four live types.

'volume' and 'custom' are kept so historical rows (if any ever existed)
pass the new check without a conditional backfill.
"""

from alembic import op


revision = "0085"
down_revision = "0084"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE bonus_offers DROP CONSTRAINT IF EXISTS bonus_offers_bonus_type_check")
    op.execute(
        "ALTER TABLE bonus_offers ADD CONSTRAINT bonus_offers_bonus_type_check "
        "CHECK (bonus_type IN ('deposit', 'welcome', 'no_deposit', 'cashback', 'volume', 'custom'))"
    )


def downgrade() -> None:
    # Reverting would reject every no_deposit / cashback row that landed
    # after this migration ran. Downgrade is deliberately non-destructive —
    # it drops the check but doesn't re-apply the narrower one.
    op.execute("ALTER TABLE bonus_offers DROP CONSTRAINT IF EXISTS bonus_offers_bonus_type_check")
