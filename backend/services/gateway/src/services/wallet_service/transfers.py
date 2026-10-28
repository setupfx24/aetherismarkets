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

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    Transaction, TradingAccount,
)
from packages.common.src.money_guards import assert_transfer_out_allowed, spendable_main_wallet
from packages.common.src.row_locks import for_update, lock_user

logger = logging.getLogger("wallet_service")



def _require_active(account, label: str) -> None:
    """B2: transfers and withdrawals require an active account."""
    if not getattr(account, "is_active", False):
        raise HTTPException(status_code=409, detail=f"The {label} account is not active")


async def internal_wallet_transfer(req, user_id: UUID, db: AsyncSession) -> dict:
    if req.from_account_id == req.to_account_id:
        raise HTTPException(status_code=400, detail="Choose two different accounts")

    amt = Decimal(str(req.amount))

    # ── Concurrency: lock BOTH accounts in ascending UUID order ──────
    # Without the locks, two concurrent transfers from the same source
    # account both read the pre-debit balance, both pass the free-margin
    # check, and both deduct — the source overdraws into the negative.
    # We acquire the locks in ascending UUID order regardless of which
    # is the source / destination, so a second transfer in the opposite
    # direction can never deadlock with us (both processes will request
    # locks in the same canonical order). populate_existing (A2) so a
    # previously-loaded copy can't mask a concurrent debit.
    id_a, id_b = sorted([req.from_account_id, req.to_account_id])
    locked_q = await db.execute(
        for_update(select(TradingAccount).where(
            TradingAccount.id.in_([id_a, id_b]),
            TradingAccount.user_id == user_id,
            TradingAccount.is_demo == False,  # noqa: E712
        ).order_by(TradingAccount.id))
    )
    locked = {a.id: a for a in locked_q.scalars().all()}
    from_a = locked.get(req.from_account_id)
    to_a = locked.get(req.to_account_id)
    if not from_a or not to_a:
        raise HTTPException(status_code=404, detail="Account not found")
    _require_active(to_a, "destination")
    # B1/B2: active source, never a PAMM/MAM pool (investor capital) and
    # never an actively-copied CF/IF sub-account (use Stop Copy).
    await assert_transfer_out_allowed(db, from_a)

    free = (from_a.balance or Decimal("0")) - (from_a.margin_used or Decimal("0"))
    if free < amt:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Insufficient available balance on the source account. "
                f"Available: ${float(free):.2f} (${float(from_a.margin_used or 0):.2f} locked in open trades)."
            ),
        )

    from_a.balance = (from_a.balance or Decimal("0")) - amt
    from_a.equity = from_a.balance + (from_a.credit or Decimal("0"))
    from_a.free_margin = from_a.equity - (from_a.margin_used or Decimal("0"))

    to_a.balance = (to_a.balance or Decimal("0")) + amt
    to_a.equity = to_a.balance + (to_a.credit or Decimal("0"))
    to_a.free_margin = to_a.equity - (to_a.margin_used or Decimal("0"))

    db.add(Transaction(
        user_id=user_id, account_id=from_a.id, type="transfer",
        amount=-amt, balance_after=from_a.balance,
        description=f"Transfer to {to_a.account_number}",
    ))
    db.add(Transaction(
        user_id=user_id, account_id=to_a.id, type="transfer",
        amount=amt, balance_after=to_a.balance,
        description=f"Transfer from {from_a.account_number}",
    ))
    await db.commit()

    return {
        "message": "Transfer completed.",
        "from_balance": float(from_a.balance),
        "to_balance": float(to_a.balance),
    }


async def transfer_trading_to_main(req, user_id: UUID, db: AsyncSession) -> dict:
    amt = Decimal(str(req.amount))

    # ── Concurrency: lock User first, then TradingAccount ───────────
    # Canonical order (User → TradingAccount). Without locks, two
    # concurrent transfers from the same trading account both read the
    # pre-debit balance, both pass the free-margin check, and both
    # deduct — the trading account overdraws and main_wallet over-credits.
    user_row = await lock_user(db, user_id)
    if not user_row:
        raise HTTPException(status_code=404, detail="User not found")

    acc_q = await db.execute(
        for_update(select(TradingAccount).where(
            TradingAccount.id == req.from_account_id,
            TradingAccount.user_id == user_id,
            TradingAccount.is_demo == False,  # noqa: E712
        ))
    )
    account = acc_q.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Trading account not found")
    # B1/B2: active source, never a managed pool, never an actively-copied
    # sub-account.
    await assert_transfer_out_allowed(db, account)

    free = (account.balance or Decimal("0")) - (account.margin_used or Decimal("0"))
    if free < amt:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Insufficient available balance on this trading account. "
                f"Available: ${float(free):.2f} (${float(account.margin_used or 0):.2f} locked in open trades)."
            ),
        )

    account.balance = (account.balance or Decimal("0")) - amt
    account.equity = account.balance + (account.credit or Decimal("0"))
    account.free_margin = account.equity - (account.margin_used or Decimal("0"))

    user_row.main_wallet_balance = (user_row.main_wallet_balance or Decimal("0")) + amt

    db.add(Transaction(
        user_id=user_id, account_id=account.id, type="transfer",
        amount=-amt, balance_after=account.balance,
        description="Transfer to main wallet",
    ))
    db.add(Transaction(
        user_id=user_id, account_id=None, type="transfer",
        amount=amt, balance_after=user_row.main_wallet_balance,
        description=f"From trading account {account.account_number}",
    ))
    await db.commit()

    return {
        "message": "Funds moved to main wallet.",
        "main_wallet_balance": float(user_row.main_wallet_balance),
        "trading_balance": float(account.balance),
    }


async def transfer_main_to_trading(req, user_id: UUID, db: AsyncSession) -> dict:
    amt = Decimal(str(req.amount))

    # ── Concurrency: lock User first (canonical order), then TradingAccount.
    # Without the User lock, two concurrent transfers of the available
    # main_wallet balance both read the pre-debit value and both deduct,
    # overdrawing main_wallet into the negative.
    user_row = await lock_user(db, user_id)
    if not user_row:
        raise HTTPException(status_code=404, detail="User not found")

    # A5 / H-MONEY-2: bonus credit is non-withdrawable, and moving it to a
    # trading account would launder it into withdrawable balance (trading
    # withdrawals ignore bonus). Only the spendable main balance may move.
    main_bal = user_row.main_wallet_balance or Decimal("0")
    available = await spendable_main_wallet(db, user_row)
    if available < amt:
        raise HTTPException(
            status_code=400,
            detail=f"Insufficient transferable main wallet balance. Available: ${float(available):.2f}",
        )

    acc_q = await db.execute(
        for_update(select(TradingAccount).where(
            TradingAccount.id == req.to_account_id,
            TradingAccount.user_id == user_id,
            TradingAccount.is_demo == False,  # noqa: E712
        ))
    )
    account = acc_q.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Trading account not found")
    _require_active(account, "destination")

    user_row.main_wallet_balance = main_bal - amt
    account.balance = (account.balance or Decimal("0")) + amt
    account.equity = account.balance + (account.credit or Decimal("0"))
    account.free_margin = account.equity - (account.margin_used or Decimal("0"))

    db.add(Transaction(
        user_id=user_id, account_id=None, type="transfer",
        amount=-amt, balance_after=user_row.main_wallet_balance,
        description=f"To trading account {account.account_number}",
    ))
    db.add(Transaction(
        user_id=user_id, account_id=account.id, type="transfer",
        amount=amt, balance_after=account.balance,
        description="Transfer from main wallet",
    ))
    await db.commit()

    return {
        "message": "Funds moved to trading account.",
        "main_wallet_balance": float(user_row.main_wallet_balance),
        "trading_balance": float(account.balance),
    }

