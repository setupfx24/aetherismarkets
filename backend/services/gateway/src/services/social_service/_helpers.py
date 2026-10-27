"""Social Trading Service — Leaderboard, copy trading, MAM/PAMM, followers."""
import json
import secrets
from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    MasterAccount, InvestorAllocation, CopyTrade,
    Position, PositionStatus,
    TradeHistory, Transaction,
)
from packages.common.src.copy_fees import apply_hwm_fee
from packages.common.src.row_locks import lock_user, lock_account
from packages.common.src.redis_client import redis_client
from packages.common.src.price_cache import price_cache
from packages.common.src.trading_service import calc_position_pnl, cross_rate_for


# ── Shared module-level constants (moved here in the 2026-10-27 split so
#    every submodule can import them from one place) ──────────────────────
_OPEN_POSITION_STATES = (PositionStatus.OPEN.value, PositionStatus.PARTIALLY_CLOSED.value)

# Master-eligibility thresholds — a user's lifetime platform trading must
# clear all three before they can become a copy-trade master.
MASTER_MIN_ACTIVE_DAYS = 30
MASTER_MIN_VOLUME_USD = Decimal("100000")
MASTER_MIN_TRADES = 100

# Copy-trade platform-fee network redistribution (XP_Reward slide 6):
# 50% of the platform take is split down the follower's 10-level referral
# chain by these per-level percentages.
COPY_TRADE_NETWORK_SHARE = Decimal("0.5")
COPY_TRADE_LEVEL_PCT = [
    Decimal("0.35"), Decimal("0.15"), Decimal("0.10"), Decimal("0.10"),
    Decimal("0.05"), Decimal("0.05"), Decimal("0.05"), Decimal("0.05"),
    Decimal("0.05"), Decimal("0.05"),
]


async def _live_open_pnl(pos, instrument) -> float:
    """Recompute an OPEN position's P&L from the CURRENT tick so a follower's
    copy P&L tracks the price in real time — the stored `pos.profit` only
    refreshes on a slow cadence, which made copy P&L lag the actual move and
    diverge between web and mobile. Currency-converted (via calc_position_pnl).
    Falls back to the stored profit when no live tick is cached."""
    try:
        tick_data = await price_cache.get(instrument.symbol)
        if tick_data:
            tick = json.loads(tick_data)
            sv = pos.side.value if hasattr(pos.side, "value") else str(pos.side)
            cp = Decimal(str(tick["bid"])) if sv == "buy" else Decimal(str(tick["ask"]))
            cs = instrument.contract_size or Decimal("100000")
            return float(calc_position_pnl(
                pos.side, pos.open_price, cp, pos.lots, cs, instrument=instrument,
                cross_rate=await cross_rate_for(instrument),
            ))
    except Exception:
        pass
    return float(pos.profit or 0)


async def _pool_value_with_floating(db: AsyncSession, pool_account) -> Decimal:
    """H-TRADE-2: value a PAMM pool at balance PLUS the live floating P&L of its
    open positions, so NAV for subscribe/redeem reflects true value. Using bare
    balance let a joiner buy units cheaply during an unrealised gain (or dear
    during a loss), diluting existing holders."""
    base = pool_account.balance or Decimal("0")
    pos_rows = (await db.execute(
        select(Position).where(
            Position.account_id == pool_account.id,
            Position.status == PositionStatus.OPEN,
        )
    )).scalars().all()
    floating = Decimal("0")
    for pos in pos_rows:
        inst = pos.instrument
        if not inst:
            continue
        floating += Decimal(str(await _live_open_pnl(pos, inst)))
    return base + floating


def _mask_email(email: str | None) -> str:
    """B3: masters see follower / investor emails masked (``jo***@gmail.com``)."""
    e = (email or "").strip()
    if "@" not in e:
        return "***" if e else ""
    local, _, domain = e.partition("@")
    keep = local[:2] if len(local) > 2 else local[:1]
    return f"{keep}***@{domain}"


def _display_name(first_name, last_name, email) -> str:
    """Full name when known, else the MASKED email (never the raw address)."""
    name = f"{first_name or ''} {last_name or ''}".strip()
    return name or _mask_email(email)


def _gen_investor_account_number(copy_type: str = "signal") -> str:
    """Generate a unique account number for an auto-created investor sub-account."""
    prefix = "CF"  # Copy Fund
    if copy_type in ("pamm", "mam"):
        prefix = "IF"  # Investment Fund
    return f"{prefix}{secrets.randbelow(90000000) + 10000000}"


async def _calculate_live_return(account_id: UUID) -> dict:
    equity_data = await redis_client.get(f"account_equity:{account_id}")
    if equity_data:
        return json.loads(equity_data)
    return {}


async def _allocation_trade_counts(
    allocation: InvestorAllocation, master: MasterAccount, copy_type: str, db: AsyncSession,
) -> tuple[int, int]:
    """(open_count, closed_count) of copied trades for one allocation.

    - signal/mam: counts the follower's own mirrored positions (CopyTrade rows).
    - pamm: there are no per-investor copies — the investor shares the master's
      pool — so we report the master's own open positions + closed-trade count.
    """
    if copy_type == "pamm":
        if not master.account_id:
            return 0, 0
        open_q = await db.execute(
            select(func.count()).where(
                Position.account_id == master.account_id,
                Position.status == "open",
            )
        )
        closed_q = await db.execute(
            select(func.count()).where(TradeHistory.account_id == master.account_id)
        )
        return int(open_q.scalar() or 0), int(closed_q.scalar() or 0)

    counts_q = await db.execute(
        select(CopyTrade.status, func.count())
        .where(CopyTrade.investor_allocation_id == allocation.id)
        .group_by(CopyTrade.status)
    )
    open_count = closed_count = 0
    for status_val, cnt in counts_q.all():
        if status_val == "open":
            open_count = int(cnt or 0)
        elif status_val == "closed":
            closed_count = int(cnt or 0)
    return open_count, closed_count


async def _lock_user_allocation(db: AsyncSession, allocation_id: UUID, user_id: UUID):
    """Lock the user row, then the allocation row (owned by that user)."""
    user = await lock_user(db, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    allocation = (await db.execute(
        select(InvestorAllocation).where(
            InvestorAllocation.id == allocation_id,
            InvestorAllocation.investor_user_id == user_id,
        ).with_for_update().execution_options(populate_existing=True)
    )).scalar_one_or_none()
    return user, allocation


async def _assert_only_copied_exposure(db: AsyncSession, allocation, inv_acct) -> None:
    """Refuse while the follower sub-account has open positions that are not
    mirrored copies of this allocation, or any pending order."""
    if inv_acct is None:
        return
    from packages.common.src.models import Order, OrderStatus
    copied_ids = select(CopyTrade.investor_position_id).where(
        CopyTrade.investor_allocation_id == allocation.id,
        CopyTrade.investor_position_id.isnot(None),
    )
    foreign = (await db.execute(
        select(Position.id).where(
            Position.account_id == inv_acct.id,
            Position.status.in_(_OPEN_POSITION_STATES),
            Position.id.notin_(copied_ids),
        ).limit(1)
    )).scalar_one_or_none()
    if foreign is not None:
        raise HTTPException(
            status_code=409,
            detail="This copy account has open positions that were not copied from the "
                   "master. Close them before stopping.",
        )
    pending = (await db.execute(
        select(Order.id).where(
            Order.account_id == inv_acct.id,
            Order.status.in_((OrderStatus.PENDING.value, OrderStatus.PARTIALLY_FILLED.value)),
        ).limit(1)
    )).scalar_one_or_none()
    if pending is not None:
        raise HTTPException(
            status_code=409,
            detail="This copy account has pending orders. Cancel them before stopping.",
        )


def _status_value(v):
    return getattr(v, "value", v)


async def _close_allocation_copies(
    db: AsyncSession, allocation, master, inv_acct, close_reason: str,
) -> tuple[Decimal, int]:
    """Close every open mirrored position of `allocation` at the live quote.
    All prices are resolved FIRST; if any copied position has no fresh price
    nothing is mutated and 409 is raised. Returns (net P&L, positions closed)."""
    from packages.common.src.redis_client import is_tick_stale
    from packages.common.src.trading_service import quote_to_account_pnl

    open_copies = (await db.execute(
        select(CopyTrade).where(
            CopyTrade.investor_allocation_id == allocation.id,
            CopyTrade.status == "open",
        )
    )).scalars().all()

    plan = []  # (copy, position|None, close_price|None)
    for copy in open_copies:
        investor_pos = await db.get(Position, copy.investor_position_id) if copy.investor_position_id else None
        if (
            not investor_pos
            or _status_value(investor_pos.status) not in _OPEN_POSITION_STATES
            or not investor_pos.instrument
        ):
            plan.append((copy, None, None))
            continue
        tick_data = await price_cache.get(investor_pos.instrument.symbol)
        tick = json.loads(tick_data) if tick_data else None
        if not tick or is_tick_stale(tick):
            raise HTTPException(
                status_code=409,
                detail=f"No live price for {investor_pos.instrument.symbol} right now — "
                       "copied positions can't be closed. Please try again shortly.",
            )
        side_val = investor_pos.side.value if hasattr(investor_pos.side, "value") else str(investor_pos.side)
        close_price = Decimal(str(tick["bid"])) if side_val == "buy" else Decimal(str(tick["ask"]))
        plan.append((copy, investor_pos, close_price))

    total_pnl = Decimal("0")
    closed = 0
    now = datetime.now(timezone.utc)
    for copy, investor_pos, close_price in plan:
        if investor_pos is None:
            copy.status = "closed"
            continue
        instrument = investor_pos.instrument
        side_val = investor_pos.side.value if hasattr(investor_pos.side, "value") else str(investor_pos.side)
        contract_size = instrument.contract_size or Decimal("100000")
        if side_val == "buy":
            gross = (close_price - investor_pos.open_price) * investor_pos.lots * contract_size
        else:
            gross = (investor_pos.open_price - close_price) * investor_pos.lots * contract_size
        gross = quote_to_account_pnl(
            gross,
            getattr(instrument, "base_currency", None),
            getattr(instrument, "quote_currency", None),
            close_price,
            symbol=getattr(instrument, "symbol", None),
            cross_rate=await cross_rate_for(instrument),
        )
        perf_fee = Decimal("0")
        if master:
            perf_fee = apply_hwm_fee(allocation, gross, master.performance_fee_pct or Decimal("0"))
        net = gross - perf_fee
        total_pnl += net
        if inv_acct is not None:
            inv_acct.balance = (inv_acct.balance or Decimal("0")) + net

        investor_pos.status = PositionStatus.CLOSED.value
        investor_pos.close_price = close_price
        investor_pos.profit = net
        investor_pos.closed_at = now
        db.add(TradeHistory(
            position_id=investor_pos.id, account_id=investor_pos.account_id,
            instrument_id=investor_pos.instrument_id, side=investor_pos.side,
            lots=investor_pos.lots, open_price=investor_pos.open_price,
            close_price=close_price, swap=investor_pos.swap or Decimal("0"),
            commission=investor_pos.commission or Decimal("0"), profit=net,
            close_reason=close_reason, opened_at=investor_pos.created_at,
            closed_at=now,
        ))
        copy.status = "closed"
        closed += 1
    return total_pnl, closed


async def _unwind_copy_allocation(
    db: AsyncSession, user, allocation, *, close_reason: str, final_status: str,
    description: str,
) -> dict:
    """Shared body of stop_copy and the MAM withdrawal (caller holds the user +
    allocation locks and has validated the allocation)."""
    master = (await db.execute(
        select(MasterAccount).where(MasterAccount.id == allocation.master_id)
    )).scalar_one_or_none()

    inv_acct = (
        await lock_account(db, allocation.investor_account_id)
        if allocation.investor_account_id else None
    )
    await _assert_only_copied_exposure(db, allocation, inv_acct)

    total_pnl, positions_closed = await _close_allocation_copies(
        db, allocation, master, inv_acct, close_reason,
    )

    if inv_acct is not None:
        # Available cash only: realised balance (bonus `credit` excluded),
        # never negative. Every position is closed at this point, so no margin
        # is in use.
        return_amount = inv_acct.balance or Decimal("0")
        if return_amount < 0:
            return_amount = Decimal("0")
        inv_acct.balance = Decimal("0")
        inv_acct.equity = getattr(inv_acct, "credit", None) or Decimal("0")
        inv_acct.free_margin = inv_acct.equity
        inv_acct.margin_used = Decimal("0")
        inv_acct.is_active = False
    else:
        # Legacy allocation without a dedicated sub-account.
        return_amount = (allocation.allocation_amount or Decimal("0")) + total_pnl
        if return_amount < 0:
            return_amount = Decimal("0")

    user.main_wallet_balance = (user.main_wallet_balance or Decimal("0")) + return_amount
    db.add(Transaction(
        user_id=user.id, account_id=None, type="deposit",
        amount=return_amount,
        balance_after=user.main_wallet_balance,
        description=description,
    ))

    allocation.status = final_status
    allocation.total_profit = (allocation.total_profit or Decimal("0")) + total_pnl
    if master and master.followers_count and master.followers_count > 0:
        master.followers_count -= 1

    await db.commit()
    return {
        "positions_closed": positions_closed,
        "returned_to_wallet": float(return_amount),
        "total_pnl": float(total_pnl),
        "total_profit": float(allocation.total_profit or 0),
        "wallet_balance": float(user.main_wallet_balance),
    }

