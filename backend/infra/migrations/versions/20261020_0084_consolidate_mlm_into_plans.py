"""consolidate global MLM config into the default commission plan

Operator ask (2026-10-20): "industry standard me kaise hota hai plan ye
batao fir usi ko follow karenge".

Before this migration the admin had TWO places to configure MLM:
  1. SystemSetting("mlm_distribution")   — a single global list
  2. IBCommissionPlan.mlm_distribution    — per-plan JSON list

The engine (packages/common/src/ib_commission.py) preferred the plan's
list, then fell back to the SystemSetting, then to the hardcoded default
[40, 25, 15, 10, 10]. Two sources, overlap, admin confusion.

Industry standard (XM / Exness / FBS / IC Markets / cTrader partner
panels): one "Commission Plan" owns everything — rates, CPA, AND its
own MLM distribution. No separate global MLM knob.

This migration migrates to that model safely:

  - If the default plan (is_default=true) exists and has an empty /
    missing mlm_distribution, copy whatever is in the SystemSetting into
    it. That value becomes "the global default" naturally — new IBs are
    assigned the default plan, so unless they're moved, they inherit it.
  - Leave the SystemSetting rows in place for one release. The engine
    stops reading them in this same push, but keeping the rows means an
    emergency rollback deploy still finds the old value where it expects.
    A later cleanup migration can drop the SystemSetting keys.
  - If no default plan exists yet (fresh install), do nothing — the
    first plan the admin creates will carry its own MLM distribution.
"""

from alembic import op


revision = "0084"
down_revision = "0083"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Pull the current global MLM list (if any) and the default plan's
    # id in one shot, then conditionally copy into the plan when the
    # plan's own list is empty / null.
    op.execute(
        """
        WITH src AS (
          SELECT value AS dist
          FROM system_settings
          WHERE key = 'mlm_distribution'
          LIMIT 1
        ),
        dst AS (
          SELECT id, mlm_distribution
          FROM ib_commission_plans
          WHERE is_default = TRUE
          LIMIT 1
        )
        UPDATE ib_commission_plans p
        SET mlm_distribution = (SELECT dist FROM src)
        FROM dst
        WHERE p.id = dst.id
          AND (SELECT dist FROM src) IS NOT NULL
          AND (
            dst.mlm_distribution IS NULL
            OR jsonb_typeof(dst.mlm_distribution) <> 'array'
            OR jsonb_array_length(dst.mlm_distribution) = 0
          );
        """
    )


def downgrade() -> None:
    # No destructive downgrade — the SystemSetting rows were not touched
    # and the plan's mlm_distribution was only updated when it was
    # empty, so there is nothing to "un-set" that wasn't already blank.
    pass
