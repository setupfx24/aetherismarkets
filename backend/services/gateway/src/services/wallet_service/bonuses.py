"""Wallet Service — Deposits, withdrawals, transfers, wallet summary.

Concurrency / lock-order rule
-----------------------------
Every balance-mutating path in this module MUST acquire row locks in
this canonical order, ascending. Locks taken out of order will deadlock
under concurrent traffic (process A waits for B's User row while B
waits for A's TradingAccount row).

    1. User                  (the higher-level row — holds main_wallet_balance)
    2. TradingAccount        (when two are involved, by ascending UUID)
    3. Deposit / Withdrawal  (the per-transaction row — innermost)

If a path only mutates a TradingAccount (e.g. give_credit), still skip
the User lock — the rule is "every lock you take, you take in this
order", not "always lock every row". Skipping is fine; reordering is not.

When in doubt, mirror
`services/admin/services/deposit_service.approve_deposit` — the
canonical reference (Deposit → User → tagged TradingAccount, all with
`with_for_update()`).

Hardening (spec A1/A2/A5, B1/B2):
  * every lock goes through ``row_locks.for_update`` / ``lock_user`` /
    ``lock_account`` so it refreshes stale identity-map copies
    (``populate_existing``);
  * gateway credits go through ``money_tx`` with a ledger idempotency key;
  * main-wallet debits are capped at ``money_guards.spendable_main_wallet``
    (balance − outstanding bonus);
  * withdrawal / transfer-out sources must be active and must not be a
    managed (PAMM/MAM) pool."""
import logging
from decimal import Decimal
from uuid import UUID
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    User,
    UserBonus,
)
from packages.common.src.money_tx import (
    post_ledger_entry,
)
from packages.common.src.row_locks import for_update

logger = logging.getLogger("wallet_service")



async def release_bonuses_after_trade(
    *,
    user_id: UUID,
    traded_lots: Decimal,
    is_demo_account: bool,
    db: AsyncSession,
    position_id: UUID | None = None,
) -> None:
    """Apply newly-traded lots toward each active user_bonus and release
    those that meet their wagering requirement.

    Lot accounting (FIFO): traded lots are consumed by the OLDEST active
    bonus first; once that bonus's `lots_required` is reached, the
    remainder flows to the next-oldest.

    A4 — release ONLY flips the status. The bonus amount was already added
    to `main_wallet_balance` when it was granted (bonus_service.
    apply_deposit_bonus); while 'active' it is excluded from the spendable
    balance (money_guards.spendable_main_wallet). Releasing simply stops
    excluding it. Crediting it again here paid every bonus twice. A
    zero-amount `bonus_release` marker row (ledger key
    ``bonus_release:{user_bonus_id}``) keeps the event in the history.

    Real accounts only — demo trades do NOT count toward wagering
    (otherwise users could trade demo to release real bonus money).

    Caller MUST be inside an open DB transaction. This function only
    flushes; it does not commit. It takes no User lock (the close path
    already holds account locks; locking the user after them would invert
    the canonical lock order).
    """
    if is_demo_account:
        return
    if traded_lots <= 0:
        return

    q = await db.execute(
        for_update(
            select(UserBonus)
            .where(UserBonus.user_id == user_id, UserBonus.status == "active")
            .order_by(UserBonus.created_at.asc())
        )
    )
    active = list(q.scalars().all())
    if not active:
        return

    remaining = Decimal(str(traded_lots))
    released = []
    for bonus in active:
        if remaining <= 0:
            break
        required = Decimal(str(bonus.lots_required or 0))
        already = Decimal(str(bonus.lots_traded or 0))
        needed = max(Decimal("0"), required - already)
        # Lots_required==0 is a no-wagering bonus — release immediately
        # without consuming any of the traded volume.
        if required <= 0:
            consume = Decimal("0")
        elif remaining >= needed:
            consume = needed
        else:
            consume = remaining

        bonus.lots_traded = already + consume
        remaining -= consume

        if bonus.lots_traded >= required:
            bonus.status = "released"
            bonus.released_at = datetime.utcnow()
            released.append(bonus)

    if released:
        balance_now = (await db.execute(
            select(User.main_wallet_balance).where(User.id == user_id)
        )).scalar()
        for bonus in released:
            await post_ledger_entry(
                db,
                idempotency_key=f"bonus_release:{bonus.id}",
                user_id=user_id,
                type="bonus_release",
                amount=Decimal("0"),
                balance_after=balance_now,
                reference_id=bonus.id,
                description=(
                    f"Bonus released — wagering requirement met; "
                    f"${Decimal(str(bonus.amount or 0)):.2f} is now withdrawable"
                ),
            )

    # Cashback — per-trade rebate for every active 'cashback' offer. Only
    # fires when we were given the closed position id (so the per-position
    # idempotency key can prevent double-grant on retries / partial closes).
    if position_id is not None:
        try:
            from packages.common.src.bonus_service import apply_cashback_bonus
            user_row = (await db.execute(
                for_update(select(User).where(User.id == user_id))
            )).scalar_one_or_none()
            if user_row is not None:
                await apply_cashback_bonus(
                    db, user_row,
                    position_id=position_id,
                    lots_closed=Decimal(str(traded_lots)),
                )
        except Exception as _cb_exc:
            logger.debug("cashback after close failed: %s", _cb_exc)
    await db.flush()

