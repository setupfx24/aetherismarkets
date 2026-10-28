"""Admin Business Service — IB applications, agents, commission plans, MLM config, Master IBs.

Terminology (post-migration 0077):
  IB         — basic Introducing Broker tier (role='ib').
  Master IB  — premium IB tier (role='master_ib'). Historically called
               "sub_broker" — the admin UI, routes and functions were
               renamed to end the collision with the white-label TRUE
               sub-broker tenant concept, which lives in broker_service /
               /brokers / broker.sub_brokers permission (unchanged).
"""
import uuid
from decimal import Decimal
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    User, MasterAccount, InvestorAllocation, CopyTrade,
    TradingAccount, Position, PositionStatus, TradeHistory, Transaction,
    Instrument,
)
from dependencies import write_audit_log

from ._helpers import _master_user_label, _parse_bound, _resolve_master_account_id


async def list_masters(page: int, per_page: int, db: AsyncSession) -> dict:
    """List all copy-trade masters (signal_provider, pamm, mamm) with stats."""
    count_q = await db.execute(select(func.count(MasterAccount.id)))
    total = count_q.scalar() or 0

    result = await db.execute(
        select(MasterAccount, User.first_name, User.last_name, User.email)
        .join(User, MasterAccount.user_id == User.id)
        .order_by(MasterAccount.created_at.desc())
        .offset((page - 1) * per_page).limit(per_page)
    )
    rows = result.all()

    items = []
    for master, first_name, last_name, email in rows:
        active_q = await db.execute(
            select(func.count()).select_from(InvestorAllocation).where(
                InvestorAllocation.master_id == master.id,
                InvestorAllocation.status == "active",
            )
        )
        active_allocations = active_q.scalar() or 0

        pool_q = await db.execute(
            select(func.coalesce(func.sum(InvestorAllocation.allocation_amount), 0)).where(
                InvestorAllocation.master_id == master.id,
                InvestorAllocation.status == "active",
            )
        )
        total_aum = float(pool_q.scalar() or 0)

        items.append({
            "id": str(master.id),
            "user_id": str(master.user_id),
            "account_id": str(master.account_id) if master.account_id else None,
            "provider_name": f"{first_name or ''} {last_name or ''}".strip() or email,
            "email": email,
            "master_type": master.master_type or "signal_provider",
            "status": master.status,
            "active_followers": active_allocations,
            "total_aum": total_aum,
            "total_return_pct": float(master.total_return_pct or 0),
            "performance_fee_pct": float(master.performance_fee_pct or 0),
            "created_at": master.created_at.isoformat() if master.created_at else None,
        })

    return {
        "items": items, "total": total, "page": page, "per_page": per_page,
        "pages": (total + per_page - 1) // per_page if total else 0,
    }


async def delete_master(
    master_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Safely delete a copy-trade master. Flow:
      1. Close all open positions on master trading account (at open price, 0 pnl).
      2. Sweep master's trading account balance → master user's main wallet.
      3. For each active follower allocation:
         - Close open positions on investor copy account.
         - Refund investor copy account balance → follower's main wallet.
         - Mark allocation status = 'closed'.
      4. Close all open CopyTrade rows for this master.
      5. Delete the MasterAccount row.
    """
    master_q = await db.execute(select(MasterAccount).where(MasterAccount.id == master_id))
    master = master_q.scalar_one_or_none()
    if not master:
        raise HTTPException(status_code=404, detail="Master not found")

    master_acct = await db.get(TradingAccount, master.account_id) if master.account_id else None
    master_user = await db.get(User, master.user_id)
    master_sweep = Decimal("0")

    if master_acct:
        # Close open positions on master account
        master_open_q = await db.execute(
            select(Position).where(
                Position.account_id == master_acct.id,
                Position.status == PositionStatus.OPEN.value,
            )
        )
        for pos in master_open_q.scalars().all():
            pos.status = PositionStatus.CLOSED.value
            pos.close_price = pos.open_price
            pos.profit = Decimal("0")
            pos.closed_at = datetime.utcnow()

        master_sweep = (master_acct.balance or Decimal("0")) + (master_acct.credit or Decimal("0"))
        if master_user and master_sweep > 0:
            master_user.main_wallet_balance = (
                master_user.main_wallet_balance or Decimal("0")
            ) + master_sweep
            db.add(Transaction(
                user_id=master_user.id,
                account_id=master_acct.id,
                type="transfer",
                amount=master_sweep,
                balance_after=master_user.main_wallet_balance,
                description="Master account closed by admin — funds returned to main wallet",
            ))
        master_acct.balance = Decimal("0")
        master_acct.credit = Decimal("0")
        master_acct.equity = Decimal("0")
        master_acct.free_margin = Decimal("0")
        master_acct.margin_used = Decimal("0")
        # Deactivate the deleted master's trading account so it disappears from
        # the user's accounts list. Re-applying as master creates a fresh
        # CT/PM/MM trading account automatically.
        master_acct.is_active = False

    # Refund each follower
    allocs_q = await db.execute(
        select(InvestorAllocation).where(
            InvestorAllocation.master_id == master_id,
            InvestorAllocation.status == "active",
        )
    )
    follower_count = 0
    total_refunded = Decimal("0")
    for alloc in allocs_q.scalars().all():
        follower_count += 1
        investor = await db.get(User, alloc.investor_user_id)
        investor_acct = await db.get(TradingAccount, alloc.investor_account_id) if alloc.investor_account_id else None

        if investor_acct:
            inv_open_q = await db.execute(
                select(Position).where(
                    Position.account_id == investor_acct.id,
                    Position.status == PositionStatus.OPEN.value,
                )
            )
            for pos in inv_open_q.scalars().all():
                pos.status = PositionStatus.CLOSED.value
                pos.close_price = pos.open_price
                pos.profit = Decimal("0")
                pos.closed_at = datetime.utcnow()

        refund_amount = Decimal("0")
        if investor_acct:
            refund_amount = (investor_acct.balance or Decimal("0")) + (investor_acct.credit or Decimal("0"))
            investor_acct.balance = Decimal("0")
            investor_acct.credit = Decimal("0")
            investor_acct.equity = Decimal("0")
            investor_acct.free_margin = Decimal("0")
            investor_acct.margin_used = Decimal("0")
            investor_acct.is_active = False

        if investor and refund_amount > 0:
            investor.main_wallet_balance = (
                investor.main_wallet_balance or Decimal("0")
            ) + refund_amount
            total_refunded += refund_amount
            # Use "transfer" type (already in DB CHECK constraint) to avoid
            # migration headaches on existing deployments.
            db.add(Transaction(
                user_id=investor.id,
                account_id=investor_acct.id if investor_acct else None,
                type="transfer",
                amount=refund_amount,
                balance_after=investor.main_wallet_balance,
                description="Master deleted by admin — copy trade refund to main wallet",
            ))

        alloc.status = "closed"

    # Close open CopyTrade rows for this master
    copy_trades_q = await db.execute(
        select(CopyTrade)
        .join(InvestorAllocation, CopyTrade.investor_allocation_id == InvestorAllocation.id)
        .where(
            InvestorAllocation.master_id == master_id,
            CopyTrade.status == "open",
        )
    )
    for ct in copy_trades_q.scalars().all():
        ct.status = "closed"

    # Don't hard-delete the MasterAccount row — FK constraints from
    # investor_allocations & copy_trades prevent it. Mark as 'rejected' instead.
    # This preserves history (closed allocations still viewable) and allows the
    # user to re-apply as a master from scratch (become_provider filters out
    # non-approved rows).
    master_email = master_user.email if master_user else "unknown"
    master.status = "rejected"
    master.followers_count = 0

    await write_audit_log(
        db, admin_id, "delete_master", "master_account", master_id,
        new_values={
            "master_email": master_email,
            "master_sweep": float(master_sweep),
            "followers_refunded": follower_count,
            "total_refunded_to_followers": float(total_refunded),
        },
        ip_address=ip_address,
    )
    await db.commit()

    return {
        "message": f"Master deleted — {follower_count} follower(s) refunded",
        "master_sweep": float(master_sweep),
        "followers_refunded": follower_count,
        "total_refunded_to_followers": float(total_refunded),
    }


async def get_master_detail(master_id: uuid.UUID, db: AsyncSession) -> dict:
    """Overview card for one copy-trade master — identity, account snapshot,
    and lifetime stats used across the detail tabs."""
    master = (await db.execute(
        select(MasterAccount).where(MasterAccount.id == master_id)
    )).scalar_one_or_none()
    if not master:
        raise HTTPException(status_code=404, detail="Master not found")

    user = await db.get(User, master.user_id) if master.user_id else None
    acct = await db.get(TradingAccount, master.account_id) if master.account_id else None

    active_followers = (await db.execute(
        select(func.count()).select_from(InvestorAllocation).where(
            InvestorAllocation.master_id == master_id,
            InvestorAllocation.status == "active",
        )
    )).scalar() or 0
    total_followers = (await db.execute(
        select(func.count()).select_from(InvestorAllocation).where(
            InvestorAllocation.master_id == master_id,
        )
    )).scalar() or 0
    total_aum = float((await db.execute(
        select(func.coalesce(func.sum(InvestorAllocation.allocation_amount), 0)).where(
            InvestorAllocation.master_id == master_id,
            InvestorAllocation.status == "active",
        )
    )).scalar() or 0)
    follower_gross_pnl = float((await db.execute(
        select(func.coalesce(func.sum(InvestorAllocation.gross_pnl_cum), 0)).where(
            InvestorAllocation.master_id == master_id,
        )
    )).scalar() or 0)

    open_trades = 0
    closed_trades = 0
    master_lifetime_pnl = 0.0
    if acct:
        open_trades = (await db.execute(
            select(func.count()).select_from(Position).where(
                Position.account_id == acct.id,
                Position.status == PositionStatus.OPEN.value,
            )
        )).scalar() or 0
        closed_trades = (await db.execute(
            select(func.count()).select_from(TradeHistory).where(
                TradeHistory.account_id == acct.id,
            )
        )).scalar() or 0
        master_lifetime_pnl = float((await db.execute(
            select(func.coalesce(func.sum(TradeHistory.profit), 0)).where(
                TradeHistory.account_id == acct.id,
            )
        )).scalar() or 0)

    perf_fees = 0.0
    mgmt_fees = 0.0
    if acct and master.user_id:
        perf_fees = float((await db.execute(
            select(func.coalesce(func.sum(Transaction.amount), 0)).where(
                Transaction.user_id == master.user_id,
                Transaction.account_id == acct.id,
                Transaction.type == "performance_fee",
            )
        )).scalar() or 0)
        mgmt_fees = float((await db.execute(
            select(func.coalesce(func.sum(Transaction.amount), 0)).where(
                Transaction.user_id == master.user_id,
                Transaction.account_id == acct.id,
                Transaction.type == "management_fee",
            )
        )).scalar() or 0)

    return {
        "master": {
            "id": str(master.id),
            "user_id": str(master.user_id) if master.user_id else None,
            "provider_name": _master_user_label(user),
            "email": user.email if user else None,
            "master_type": master.master_type or "signal_provider",
            "status": master.status,
            "performance_fee_pct": float(master.performance_fee_pct or 0),
            "management_fee_pct": float(master.management_fee_pct or 0),
            "admin_commission_pct": float(master.admin_commission_pct or 0),
            "min_investment": float(master.min_investment or 0),
            "max_investors": int(master.max_investors or 0),
            "description": master.description,
            "created_at": master.created_at.isoformat() if master.created_at else None,
        },
        "account": {
            "id": str(acct.id),
            "account_number": acct.account_number,
            "balance": float(acct.balance or 0),
            "equity": float(acct.equity or 0),
            "credit": float(acct.credit or 0),
            "free_margin": float(acct.free_margin or 0),
            "margin_used": float(acct.margin_used or 0),
            "leverage": int(acct.leverage or 0),
            "is_active": bool(acct.is_active),
        } if acct else None,
        "stats": {
            "active_followers": active_followers,
            "total_followers_ever": total_followers,
            "total_aum": total_aum,
            "follower_gross_pnl_cum": follower_gross_pnl,
            "open_trades": open_trades,
            "closed_trades": closed_trades,
            "master_lifetime_pnl": master_lifetime_pnl,
            "total_performance_fees": perf_fees,
            "total_management_fees": mgmt_fees,
            "total_fees_earned": float(master.total_fee_earned or 0),
            "max_drawdown_pct": float(master.max_drawdown_pct or 0),
            "total_return_pct": float(master.total_return_pct or 0),
        },
    }


async def get_master_trades(
    master_id: uuid.UUID, from_: str | None, to: str | None,
    page: int, per_page: int, db: AsyncSession,
) -> dict:
    """Closed trades on the master's trading account, newest first, optionally
    bounded by closed_at date range for the admin's period lens."""
    _, acct_id = await _resolve_master_account_id(master_id, db)
    conds = [TradeHistory.account_id == acct_id]
    start = _parse_bound(from_)
    end = _parse_bound(to)
    if start:
        conds.append(TradeHistory.closed_at >= start)
    if end:
        conds.append(TradeHistory.closed_at <= end)

    total = (await db.execute(
        select(func.count()).select_from(TradeHistory).where(*conds)
    )).scalar() or 0
    sum_profit = float((await db.execute(
        select(func.coalesce(func.sum(TradeHistory.profit), 0)).where(*conds)
    )).scalar() or 0)
    sum_lots = float((await db.execute(
        select(func.coalesce(func.sum(TradeHistory.lots), 0)).where(*conds)
    )).scalar() or 0)

    rows = (await db.execute(
        select(TradeHistory, Instrument.symbol)
        .outerjoin(Instrument, TradeHistory.instrument_id == Instrument.id)
        .where(*conds)
        .order_by(TradeHistory.closed_at.desc())
        .offset((page - 1) * per_page).limit(per_page)
    )).all()

    items = []
    for t, symbol in rows:
        side = t.side.value if hasattr(t.side, "value") else str(t.side)
        items.append({
            "id": str(t.id),
            "symbol": symbol or "?",
            "side": side,
            "lots": float(t.lots or 0),
            "open_price": float(t.open_price or 0),
            "close_price": float(t.close_price or 0),
            "profit": float(t.profit or 0),
            "swap": float(t.swap or 0),
            "commission": float(t.commission or 0),
            "close_reason": t.close_reason,
            "opened_at": t.opened_at.isoformat() if t.opened_at else None,
            "closed_at": t.closed_at.isoformat() if t.closed_at else None,
        })

    return {
        "items": items, "total": total, "page": page, "per_page": per_page,
        "pages": (total + per_page - 1) // per_page if total else 0,
        "summary": {"total_profit": sum_profit, "total_lots": sum_lots},
    }


async def get_master_commissions(
    master_id: uuid.UUID, from_: str | None, to: str | None,
    fee_type: str | None, page: int, per_page: int, db: AsyncSession,
) -> dict:
    """Commission ledger: performance_fee + management_fee transactions
    credited to the master's trading account, within an optional date window."""
    user_id, acct_id = await _resolve_master_account_id(master_id, db)
    conds = [
        Transaction.user_id == user_id,
        Transaction.account_id == acct_id,
        Transaction.type.in_(("performance_fee", "management_fee")),
    ]
    if fee_type in ("performance_fee", "management_fee"):
        conds.append(Transaction.type == fee_type)
    start = _parse_bound(from_)
    end = _parse_bound(to)
    if start:
        conds.append(Transaction.created_at >= start)
    if end:
        conds.append(Transaction.created_at <= end)

    total = (await db.execute(
        select(func.count()).select_from(Transaction).where(*conds)
    )).scalar() or 0
    sum_amount = float((await db.execute(
        select(func.coalesce(func.sum(Transaction.amount), 0)).where(*conds)
    )).scalar() or 0)
    perf_amount = float((await db.execute(
        select(func.coalesce(func.sum(Transaction.amount), 0)).where(
            *conds, Transaction.type == "performance_fee",
        )
    )).scalar() or 0)
    mgmt_amount = float((await db.execute(
        select(func.coalesce(func.sum(Transaction.amount), 0)).where(
            *conds, Transaction.type == "management_fee",
        )
    )).scalar() or 0)

    rows = (await db.execute(
        select(Transaction).where(*conds)
        .order_by(Transaction.created_at.desc())
        .offset((page - 1) * per_page).limit(per_page)
    )).scalars().all()

    # Resolve each fee back to the follower (via position → account → user)
    # so the admin can see "whose trade paid this fee." Fees that pre-date the
    # back-reference, or ones whose position has been purged, show as "—".
    follower_cache: dict[uuid.UUID, str] = {}

    async def _follower_label(ref_id):
        if not ref_id:
            return None
        if ref_id in follower_cache:
            return follower_cache[ref_id]
        pos = await db.get(Position, ref_id)
        label = None
        if pos and pos.account_id:
            inv_acct = await db.get(TradingAccount, pos.account_id)
            if inv_acct and inv_acct.user_id:
                inv_user = await db.get(User, inv_acct.user_id)
                label = _master_user_label(inv_user) or (inv_user.email if inv_user else None)
        follower_cache[ref_id] = label
        return label

    items = []
    for tx in rows:
        items.append({
            "id": str(tx.id),
            "type": tx.type,
            "amount": float(tx.amount or 0),
            "balance_after": float(tx.balance_after or 0) if tx.balance_after is not None else None,
            "description": tx.description,
            "reference_id": str(tx.reference_id) if tx.reference_id else None,
            "follower": await _follower_label(tx.reference_id),
            "created_at": tx.created_at.isoformat() if tx.created_at else None,
        })

    return {
        "items": items, "total": total, "page": page, "per_page": per_page,
        "pages": (total + per_page - 1) // per_page if total else 0,
        "summary": {
            "total": sum_amount,
            "performance_fee": perf_amount,
            "management_fee": mgmt_amount,
        },
    }


async def get_master_followers(
    master_id: uuid.UUID, status_filter: str | None,
    page: int, per_page: int, db: AsyncSession,
) -> dict:
    """Allocations for one master — all statuses by default so the admin can
    see closed-out followers as well as current pool members."""
    # 404 if the master row itself has vanished.
    exists = (await db.execute(
        select(MasterAccount.id).where(MasterAccount.id == master_id)
    )).scalar_one_or_none()
    if not exists:
        raise HTTPException(status_code=404, detail="Master not found")

    conds = [InvestorAllocation.master_id == master_id]
    if status_filter in ("active", "closed", "paused"):
        conds.append(InvestorAllocation.status == status_filter)

    total = (await db.execute(
        select(func.count()).select_from(InvestorAllocation).where(*conds)
    )).scalar() or 0

    rows = (await db.execute(
        select(InvestorAllocation, User.first_name, User.last_name, User.email)
        .outerjoin(User, InvestorAllocation.investor_user_id == User.id)
        .where(*conds)
        .order_by(InvestorAllocation.created_at.desc())
        .offset((page - 1) * per_page).limit(per_page)
    )).all()

    items = []
    for alloc, first_name, last_name, email in rows:
        display = f"{first_name or ''} {last_name or ''}".strip() or email or ""
        items.append({
            "id": str(alloc.id),
            "investor_user_id": str(alloc.investor_user_id) if alloc.investor_user_id else None,
            "investor_name": display,
            "investor_email": email,
            "copy_type": alloc.copy_type,
            "status": alloc.status,
            "allocation_amount": float(alloc.allocation_amount or 0),
            "units": float(alloc.units or 0),
            "total_profit": float(alloc.total_profit or 0),
            "gross_pnl_cum": float(alloc.gross_pnl_cum or 0),
            "hwm_profit": float(alloc.hwm_profit or 0),
            "last_distribution_at": alloc.last_distribution_at.isoformat() if alloc.last_distribution_at else None,
            "created_at": alloc.created_at.isoformat() if alloc.created_at else None,
        })

    return {
        "items": items, "total": total, "page": page, "per_page": per_page,
        "pages": (total + per_page - 1) // per_page if total else 0,
    }

