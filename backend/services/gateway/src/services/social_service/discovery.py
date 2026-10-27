"""Social Trading Service — Leaderboard, copy trading, MAM/PAMM, followers."""
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select, func, or_
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    MasterAccount, InvestorAllocation, User, TradeHistory,
)

from .trades import copy_allocation_trades


async def list_leaderboard(
    sort_by: str, page: int, per_page: int, user_id: UUID, db: AsyncSession,
) -> dict:
    count_result = await db.execute(
        select(func.count()).select_from(MasterAccount).where(
            MasterAccount.status == "approved",
            or_(
                MasterAccount.master_type == "signal_provider",
                MasterAccount.master_type.is_(None),
                MasterAccount.master_type == "",
            ),
        )
    )
    total = count_result.scalar()

    query = (
        select(MasterAccount, User.first_name, User.last_name)
        .join(User, MasterAccount.user_id == User.id)
        .where(
            MasterAccount.status == "approved",
            or_(
                MasterAccount.master_type == "signal_provider",
                MasterAccount.master_type.is_(None),
                MasterAccount.master_type == "",
            ),
        )
        .order_by(getattr(MasterAccount, sort_by).desc())
        .offset((page - 1) * per_page)
        .limit(per_page)
    )
    result = await db.execute(query)
    rows = result.all()

    items = []
    for master, first_name, last_name in rows:
        is_copying = False
        alloc_result = await db.execute(
            select(InvestorAllocation).where(
                InvestorAllocation.master_id == master.id,
                InvestorAllocation.investor_user_id == user_id,
                InvestorAllocation.status == "active",
            )
        )
        if alloc_result.scalar_one_or_none():
            is_copying = True

        # Real follower count = count of ACTIVE allocations (excludes closed/paused/etc)
        real_followers_q = await db.execute(
            select(func.count()).select_from(InvestorAllocation).where(
                InvestorAllocation.master_id == master.id,
                InvestorAllocation.status == "active",
            )
        )
        real_followers = real_followers_q.scalar() or 0

        # Real trade stats straight from trade_history — the raw numbers a
        # follower can sanity-check the ROI against.
        from packages.common.src.models import TradeHistory as _TH
        from sqlalchemy import case as _case
        tstats = (
            await db.execute(
                select(
                    func.count(),
                    func.coalesce(func.sum(_case((_TH.profit > 0, 1), else_=0)), 0),
                    func.coalesce(func.sum(_TH.profit), 0),
                ).where(_TH.account_id == master.account_id)
            )
        ).one()
        total_trades = int(tstats[0] or 0)
        wins = int(tstats[1] or 0)
        win_rate = (wins / total_trades * 100) if total_trades else 0.0

        items.append({
            "id": str(master.id),
            "user_id": str(master.user_id),
            "provider_name": f"{first_name or ''} {last_name or ''}".strip(),
            "total_return_pct": float(master.total_return_pct),
            "max_drawdown_pct": float(master.max_drawdown_pct),
            "sharpe_ratio": float(master.sharpe_ratio),
            "win_rate": round(win_rate, 2),
            "total_trades": total_trades,
            "total_profit_usd": round(float(tstats[2] or 0), 2),
            "followers_count": real_followers,
            "performance_fee_pct": float(master.performance_fee_pct),
            "min_investment": float(master.min_investment),
            "description": master.description,
            "strategy_info": getattr(master, "strategy_info", None),
            "created_at": master.created_at.isoformat() if master.created_at else None,
            "is_copying": is_copying,
        })

    return {
        "items": items, "total": total, "page": page, "per_page": per_page,
        "pages": (total + per_page - 1) // per_page if total else 0,
    }


async def get_provider_detail(
    provider_id: UUID, user_id: UUID, db: AsyncSession,
) -> dict:
    result = await db.execute(
        select(MasterAccount, User.first_name, User.last_name)
        .join(User, MasterAccount.user_id == User.id)
        .where(MasterAccount.id == provider_id, MasterAccount.status == "approved")
    )
    row = result.one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Provider not found")

    master, first_name, last_name = row

    investor_count = await db.execute(
        select(func.count()).select_from(InvestorAllocation).where(
            InvestorAllocation.master_id == master.id,
            InvestorAllocation.status == "active",
        )
    )
    active_investors = investor_count.scalar()

    trades_result = await db.execute(
        select(func.count(), func.sum(TradeHistory.profit)).where(
            TradeHistory.account_id == master.account_id,
        )
    )
    trades_row = trades_result.one()
    total_trades = trades_row[0] or 0
    total_profit = float(trades_row[1] or 0)

    win_count_result = await db.execute(
        select(func.count()).where(
            TradeHistory.account_id == master.account_id,
            TradeHistory.profit > 0,
        )
    )
    wins = win_count_result.scalar()
    win_rate = (wins / total_trades * 100) if total_trades > 0 else 0

    monthly_result = await db.execute(
        select(
            func.date_trunc("month", TradeHistory.closed_at).label("month"),
            func.sum(TradeHistory.profit).label("profit"),
        )
        .where(TradeHistory.account_id == master.account_id)
        .group_by("month")
        .order_by("month")
    )
    monthly_breakdown = [
        {"month": str(r.month), "profit": float(r.profit)}
        for r in monthly_result.all()
    ]

    is_copying = False
    alloc_result = await db.execute(
        select(InvestorAllocation).where(
            InvestorAllocation.master_id == master.id,
            InvestorAllocation.investor_user_id == user_id,
            InvestorAllocation.status == "active",
        )
    )
    if alloc_result.scalar_one_or_none():
        is_copying = True

    return {
        "id": str(master.id),
        "user_id": str(master.user_id),
        "is_self": master.user_id == user_id,  # your own master → UI hides Copy
        "provider_name": f"{first_name or ''} {last_name or ''}".strip(),
        "total_return_pct": float(master.total_return_pct),
        "max_drawdown_pct": float(master.max_drawdown_pct),
        "sharpe_ratio": float(master.sharpe_ratio),
        "followers_count": active_investors,  # actual count from allocations, not stale counter
        "active_investors": active_investors,
        "performance_fee_pct": float(master.performance_fee_pct),
        "management_fee_pct": float(master.management_fee_pct),
        "min_investment": float(master.min_investment),
        "max_investors": master.max_investors,
        "description": master.description,
        "strategy_info": getattr(master, "strategy_info", None),
        "total_trades": total_trades,
        "total_profit": total_profit,
        "win_rate": round(win_rate, 2),
        "monthly_breakdown": monthly_breakdown,
        "is_copying": is_copying,
        "created_at": master.created_at.isoformat() if master.created_at else None,
    }


async def provider_activity(provider_id: UUID, user_id: UUID, db: AsyncSession) -> dict:
    """The master's OPEN positions + closed trade history on their account,
    limited to what happened AFTER the requesting user started copying (so a
    follower sees exactly the trades they're mirroring). Requires an active
    allocation — only copiers can see a provider's live activity."""
    master = (await db.execute(
        select(MasterAccount).where(MasterAccount.id == provider_id)
    )).scalar_one_or_none()
    if not master:
        raise HTTPException(status_code=404, detail="Provider not found")

    alloc = (await db.execute(
        select(InvestorAllocation)
        .where(
            InvestorAllocation.master_id == master.id,
            InvestorAllocation.investor_user_id == user_id,
            InvestorAllocation.status == "active",
        )
        .order_by(InvestorAllocation.created_at.asc())
    )).scalars().first()
    if not alloc:
        return {"is_copying": False, "open_positions": [], "history": [], "since": None}

    since = alloc.created_at

    # Return the follower's OWN copy trades (their mirrored positions + closed
    # history), NOT the master's raw trades. This delegates to the exact same
    # investor-facing data the website's copy-trades view uses, so the P&L
    # VALUES and the open/close TIMESTAMPS match across web and mobile.
    #
    # Previously this read the master's account directly and returned the
    # master's profit with the master's timestamps — which disagreed with the
    # website in both value (master lots vs your lots) and timing (the master's
    # open/close times vs your copy's), the mismatch the user reported.
    trades = await copy_allocation_trades(alloc.id, user_id, db)

    def _investor_pnl(t: dict) -> float:
        # pamm rows carry the investor's `your_share`; signal/mam carry `pnl`.
        share = t.get("your_share")
        return float(share if share is not None else (t.get("pnl") or 0))

    open_positions = [
        {
            "id": t["id"],
            "symbol": t["symbol"],
            "side": t["side"],
            "lots": t["lots"],
            "open_price": t["open_price"],
            "profit": _investor_pnl(t),
            "opened_at": t.get("opened_at"),
        }
        for t in trades.get("open_trades", [])
    ]
    history = [
        {
            "id": t["id"],
            "symbol": t["symbol"],
            "side": t["side"],
            "lots": t["lots"],
            "open_price": t["open_price"],
            "close_price": t.get("close_price"),
            "profit": _investor_pnl(t),
            "commission": float(t.get("commission", 0) or 0),
            "swap": float(t.get("swap", 0) or 0),
            "closed_at": t.get("closed_at"),
        }
        for t in trades.get("closed_trades", [])
    ]

    return {
        "is_copying": True,
        "since": since.isoformat() if since else None,
        "open_positions": open_positions,
        "history": history,
    }

