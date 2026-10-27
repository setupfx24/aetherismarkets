"""Social Trading Service — Leaderboard, copy trading, MAM/PAMM, followers."""
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    MasterAccount, InvestorAllocation, TradingAccount, User, Instrument,
)

from ._helpers import _live_open_pnl


async def pamm_master_trades(
    allocation_id: UUID, user_id: UUID, db: AsyncSession,
) -> dict:
    """Return the PAMM master's open + closed trades, visible to the investor
    who owns this allocation. Each trade shows gross P&L (master's view) and
    the investor's proportional share based on their allocation ratio."""
    from packages.common.src.models import Position, TradeHistory

    alloc_q = await db.execute(
        select(InvestorAllocation).where(
            InvestorAllocation.id == allocation_id,
            InvestorAllocation.investor_user_id == user_id,
        )
    )
    allocation = alloc_q.scalar_one_or_none()
    if not allocation or allocation.copy_type != "pamm":
        raise HTTPException(status_code=404, detail="PAMM allocation not found")
    # B3: the master's live pool trades are visible only to CURRENT investors.
    if allocation.status != "active":
        raise HTTPException(status_code=403, detail="This PAMM investment is no longer active")

    master = await db.get(MasterAccount, allocation.master_id)
    if not master or not master.account_id:
        raise HTTPException(status_code=404, detail="Master account not found")

    total_units_q = await db.execute(
        select(func.coalesce(func.sum(InvestorAllocation.units), 0)).where(
            InvestorAllocation.master_id == master.id,
            InvestorAllocation.status == "active",
            InvestorAllocation.copy_type == "pamm",
        )
    )
    total_units = Decimal(str(total_units_q.scalar() or 0))
    my_units = allocation.units or Decimal("0")
    # Investor's pool ownership = their units / total units (NAV-based).
    ratio = float(my_units / total_units) if total_units > 0 else 0.0

    # Open positions on master's pool
    open_q = await db.execute(
        select(Position, Instrument)
        .join(Instrument, Position.instrument_id == Instrument.id)
        .where(
            Position.account_id == master.account_id,
            Position.status == "open",
        )
        .order_by(Position.created_at.desc())
    )
    open_trades = []
    for pos, inst in open_q.all():
        profit = await _live_open_pnl(pos, inst)
        open_trades.append({
            "id": str(pos.id),
            "symbol": inst.symbol,
            "side": pos.side.value if hasattr(pos.side, "value") else str(pos.side),
            "lots": float(pos.lots),
            "open_price": float(pos.open_price),
            "opened_at": pos.created_at.isoformat() if pos.created_at else None,
            "master_pnl": profit,
            "your_share": round(profit * ratio, 2),
            "status": "open",
        })

    # Closed trades from master's history
    closed_q = await db.execute(
        select(TradeHistory, Instrument)
        .join(Instrument, TradeHistory.instrument_id == Instrument.id)
        .where(TradeHistory.account_id == master.account_id)
        .order_by(TradeHistory.closed_at.desc())
        .limit(200)
    )
    closed_trades = []
    for th, inst in closed_q.all():
        profit = float(th.profit or 0)
        closed_trades.append({
            "id": str(th.id),
            "symbol": inst.symbol,
            "side": th.side.value if hasattr(th.side, "value") else str(th.side),
            "lots": float(th.lots),
            "open_price": float(th.open_price),
            "close_price": float(th.close_price),
            "opened_at": th.opened_at.isoformat() if th.opened_at else None,
            "closed_at": th.closed_at.isoformat() if th.closed_at else None,
            "master_pnl": profit,
            "your_share": round(profit * ratio, 2),
            # Hide 'admin' close-reason from investor view (matches
            # portfolio_service._public_close_reason). Investor sees
            # 'manual' if admin closed the master's trade.
            "close_reason": ("manual" if (th.close_reason or "").lower() == "admin"
                             else (th.close_reason or "manual")),
            "status": "closed",
        })

    return {
        "allocation_id": str(allocation_id),
        "copy_type": "pamm",
        "your_ratio_pct": round(ratio * 100, 4),
        "open_trades": open_trades,
        "closed_trades": closed_trades,
        "open_count": len(open_trades),
        "closed_count": len(closed_trades),
    }


async def copy_allocation_trades(
    allocation_id: UUID, user_id: UUID, db: AsyncSession,
) -> dict:
    """Per-subscription copy-trade history for the follower who owns this
    allocation. Works for every copy type:

    - pamm  → delegates to pamm_master_trades (master pool + your_share).
    - signal/mam → the follower's OWN mirrored positions on their copy
      sub-account (open Positions + closed TradeHistory rows).
    """
    from packages.common.src.models import Position, TradeHistory

    alloc_q = await db.execute(
        select(InvestorAllocation).where(
            InvestorAllocation.id == allocation_id,
            InvestorAllocation.investor_user_id == user_id,
        )
    )
    allocation = alloc_q.scalar_one_or_none()
    if not allocation:
        raise HTTPException(status_code=404, detail="Copy subscription not found")

    ctype = (allocation.copy_type or "signal").lower()
    if ctype == "pamm":
        return await pamm_master_trades(allocation_id, user_id, db)

    acct_id = allocation.investor_account_id

    open_q = await db.execute(
        select(Position, Instrument)
        .join(Instrument, Position.instrument_id == Instrument.id)
        .where(Position.account_id == acct_id, Position.status == "open")
        .order_by(Position.created_at.desc())
    )
    open_trades = []
    for pos, inst in open_q.all():
        open_trades.append({
            "id": str(pos.id),
            "symbol": inst.symbol,
            "side": pos.side.value if hasattr(pos.side, "value") else str(pos.side),
            "lots": float(pos.lots),
            "open_price": float(pos.open_price),
            "opened_at": pos.created_at.isoformat() if pos.created_at else None,
            "pnl": await _live_open_pnl(pos, inst),
            "status": "open",
        })

    closed_q = await db.execute(
        select(TradeHistory, Instrument)
        .join(Instrument, TradeHistory.instrument_id == Instrument.id)
        .where(TradeHistory.account_id == acct_id)
        .order_by(TradeHistory.closed_at.desc())
        .limit(200)
    )
    closed_trades = []
    for th, inst in closed_q.all():
        closed_trades.append({
            "id": str(th.id),
            "symbol": inst.symbol,
            "side": th.side.value if hasattr(th.side, "value") else str(th.side),
            "lots": float(th.lots),
            "open_price": float(th.open_price),
            "close_price": float(th.close_price),
            "opened_at": th.opened_at.isoformat() if th.opened_at else None,
            "closed_at": th.closed_at.isoformat() if th.closed_at else None,
            "pnl": float(th.profit or 0),
            "close_reason": ("manual" if (th.close_reason or "").lower() == "admin"
                             else (th.close_reason or "manual")),
            "status": "closed",
        })

    return {
        "allocation_id": str(allocation_id),
        "copy_type": ctype,
        "open_trades": open_trades,
        "closed_trades": closed_trades,
        "open_count": len(open_trades),
        "closed_count": len(closed_trades),
    }


async def copy_trade_history(
    user_id: UUID,
    db: AsyncSession,
    account_id: str | None = None,
    symbol: str | None = None,
    status_filter: str | None = None,
) -> dict:
    """Aggregated copy-trade history across ALL of the follower's subscriptions.

    Returns every mirrored trade (open + closed) the user has, tagged with the
    master/provider it came from and the destination account, plus the list of
    accounts and symbols present so the UI can offer account-wise and
    trade-wise (symbol) filters. Covers signal/mam (the follower's own copy
    sub-accounts) and pamm (the shared master pool, with the investor's share).
    """
    from packages.common.src.models import Position, TradeHistory

    rows = (await db.execute(
        select(InvestorAllocation, MasterAccount, User.first_name, User.last_name)
        .join(MasterAccount, InvestorAllocation.master_id == MasterAccount.id)
        .join(User, MasterAccount.user_id == User.id)
        .where(InvestorAllocation.investor_user_id == user_id)
        .order_by(InvestorAllocation.created_at.desc())
    )).all()

    # account_number lookup for signal/mam copy sub-accounts
    acct_ids = {a.investor_account_id for a, *_ in rows if a.investor_account_id}
    acct_map: dict = {}
    if acct_ids:
        ar = await db.execute(
            select(TradingAccount.id, TradingAccount.account_number)
            .where(TradingAccount.id.in_(acct_ids))
        )
        acct_map = {aid: num for aid, num in ar.all()}

    items: list[dict] = []
    accounts: dict[str, dict] = {}   # account_key -> filter descriptor
    symbols: set[str] = set()
    pamm_total_cache: dict = {}       # master_id -> total active pamm allocation
    seen_pamm_masters: set = set()    # avoid duplicating a shared pool's trades

    for alloc, master, fn, ln in rows:
        ctype = (alloc.copy_type or "signal").lower()
        provider_name = f"{fn or ''} {ln or ''}".strip() or "Master"

        if ctype == "pamm":
            # B3: the master's pool trades are visible only while the investor
            # holds an ACTIVE allocation (a withdrawn investor keeps their own
            # ledger, not a live feed of the master's book).
            if not master.account_id or master.id in seen_pamm_masters or alloc.status != "active":
                continue
            seen_pamm_masters.add(master.id)
            if master.id not in pamm_total_cache:
                tot_q = await db.execute(
                    select(func.coalesce(func.sum(InvestorAllocation.units), 0)).where(
                        InvestorAllocation.master_id == master.id,
                        InvestorAllocation.status == "active",
                        InvestorAllocation.copy_type == "pamm",
                    )
                )
                pamm_total_cache[master.id] = Decimal(str(tot_q.scalar() or 0))
            total_units = pamm_total_cache[master.id]
            my_units = alloc.units or Decimal("0")
            # NAV-based ownership share of the pool.
            ratio = float(my_units / total_units) if total_units > 0 else 0.0
            src_account_id = master.account_id
            acct_key = f"pamm:{master.id}"
            account_number = f"PAMM · {provider_name}"
            is_pamm = True
        else:
            src_account_id = alloc.investor_account_id
            if not src_account_id:
                continue
            account_number = acct_map.get(src_account_id) or "—"
            acct_key = str(src_account_id)
            ratio = 1.0
            is_pamm = False

        accounts.setdefault(acct_key, {
            "account_key": acct_key,
            "account_number": account_number,
            "master_name": provider_name,
            "copy_type": ctype,
        })

        open_q = await db.execute(
            select(Position, Instrument)
            .join(Instrument, Position.instrument_id == Instrument.id)
            .where(Position.account_id == src_account_id, Position.status == "open")
            .order_by(Position.created_at.desc())
        )
        for pos, inst in open_q.all():
            profit = await _live_open_pnl(pos, inst)
            symbols.add(inst.symbol)
            items.append({
                "id": str(pos.id),
                "allocation_id": str(alloc.id),
                "account_key": acct_key,
                "account_number": account_number,
                "provider_name": provider_name,
                "copy_type": ctype,
                "symbol": inst.symbol,
                "side": pos.side.value if hasattr(pos.side, "value") else str(pos.side),
                "lots": float(pos.lots),
                "open_price": float(pos.open_price),
                "close_price": None,
                "opened_at": pos.created_at.isoformat() if pos.created_at else None,
                "closed_at": None,
                "pnl": round(profit * ratio, 2) if is_pamm else profit,
                "close_reason": None,
                "status": "open",
            })

        closed_q = await db.execute(
            select(TradeHistory, Instrument)
            .join(Instrument, TradeHistory.instrument_id == Instrument.id)
            .where(TradeHistory.account_id == src_account_id)
            .order_by(TradeHistory.closed_at.desc())
            .limit(200)
        )
        for th, inst in closed_q.all():
            profit = float(th.profit or 0)
            symbols.add(inst.symbol)
            items.append({
                "id": str(th.id),
                "allocation_id": str(alloc.id),
                "account_key": acct_key,
                "account_number": account_number,
                "provider_name": provider_name,
                "copy_type": ctype,
                "symbol": inst.symbol,
                "side": th.side.value if hasattr(th.side, "value") else str(th.side),
                "lots": float(th.lots),
                "open_price": float(th.open_price),
                "close_price": float(th.close_price),
                "opened_at": th.opened_at.isoformat() if th.opened_at else None,
                "closed_at": th.closed_at.isoformat() if th.closed_at else None,
                "pnl": round(profit * ratio, 2) if is_pamm else profit,
                # Hide internal 'admin' close-reason from the investor view.
                "close_reason": ("manual" if (th.close_reason or "").lower() == "admin"
                                 else (th.close_reason or "manual")),
                "status": "closed",
            })

    # newest first — closed_at for closed trades, opened_at otherwise
    items.sort(key=lambda it: (it.get("closed_at") or it.get("opened_at") or ""), reverse=True)

    # optional server-side filters (the UI also filters client-side)
    if account_id and account_id != "all":
        items = [it for it in items if it["account_key"] == account_id]
    if symbol and symbol != "all":
        items = [it for it in items if it["symbol"] == symbol]
    if status_filter in ("open", "closed"):
        items = [it for it in items if it["status"] == status_filter]

    return {
        "items": items,
        "accounts": list(accounts.values()),
        "symbols": sorted(symbols),
        "open_count": sum(1 for it in items if it["status"] == "open"),
        "closed_count": sum(1 for it in items if it["status"] == "closed"),
        "total": len(items),
        "total_pnl": round(sum(it["pnl"] for it in items), 2),
    }

