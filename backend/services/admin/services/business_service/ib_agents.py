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
    User, IBProfile, IBCommission, Referral,
    TradingAccount, Transaction,
)
from packages.common.src.admin_schemas import (
    IBProfileOut, PaginatedResponse,
    UpdateIBCommissionIn, RejectIBIn,
)
from packages.common.src.row_locks import lock_account
from dependencies import write_audit_log



async def list_ib_agents(page: int, per_page: int, db: AsyncSession):
    query = select(IBProfile).where(IBProfile.is_active == True)
    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    query = query.order_by(IBProfile.created_at.desc()).offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)
    profiles = result.scalars().all()

    items = []
    for p in profiles:
        user_q = await db.execute(select(User).where(User.id == p.user_id))
        user = user_q.scalar_one_or_none()

        ref_count_q = await db.execute(
            select(func.count(Referral.id)).where(Referral.ib_profile_id == p.id)
        )
        ref_count = ref_count_q.scalar() or 0

        items.append(IBProfileOut(
            id=str(p.id),
            user_id=str(p.user_id),
            referral_code=p.referral_code,
            parent_ib_id=str(p.parent_ib_id) if p.parent_ib_id else None,
            level=p.level or 1,
            commission_plan_id=str(p.commission_plan_id) if p.commission_plan_id else None,
            custom_commission_per_lot=float(p.custom_commission_per_lot) if p.custom_commission_per_lot else None,
            custom_commission_per_trade=float(p.custom_commission_per_trade) if p.custom_commission_per_trade else None,
            total_earned=float(p.total_earned or 0),
            pending_payout=float(p.pending_payout or 0),
            is_active=p.is_active,
            created_at=p.created_at,
            user_email=user.email if user else None,
            user_name=f"{user.first_name or ''} {user.last_name or ''}".strip() if user else None,
            referral_count=ref_count,
        ))

    return PaginatedResponse(items=items, total=total, page=page, per_page=per_page)


async def update_ib_commission(
    agent_id: uuid.UUID, body: UpdateIBCommissionIn,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    result = await db.execute(select(IBProfile).where(IBProfile.id == agent_id))
    profile = result.scalar_one_or_none()
    if not profile:
        raise HTTPException(status_code=404, detail="IB profile not found")

    old_values = {
        "commission_plan_id": str(profile.commission_plan_id) if profile.commission_plan_id else None,
        "custom_commission_per_lot": float(profile.custom_commission_per_lot) if profile.custom_commission_per_lot else None,
        "custom_commission_per_trade": float(profile.custom_commission_per_trade) if profile.custom_commission_per_trade else None,
    }

    if body.commission_plan_id and body.commission_plan_id not in ('default', 'custom', 'null', ''):
        try:
            profile.commission_plan_id = uuid.UUID(body.commission_plan_id)
        except (ValueError, AttributeError):
            raise HTTPException(status_code=400, detail=f"Invalid commission plan ID: {body.commission_plan_id}")
        profile.custom_commission_per_lot = None
        profile.custom_commission_per_trade = None
    else:
        profile.commission_plan_id = None
        if body.custom_commission_per_lot is not None:
            profile.custom_commission_per_lot = body.custom_commission_per_lot
        if body.custom_commission_per_trade is not None:
            profile.custom_commission_per_trade = body.custom_commission_per_trade

    new_values = {
        "commission_plan_id": str(profile.commission_plan_id) if profile.commission_plan_id else None,
        "custom_commission_per_lot": float(profile.custom_commission_per_lot) if profile.custom_commission_per_lot else None,
        "custom_commission_per_trade": float(profile.custom_commission_per_trade) if profile.custom_commission_per_trade else None,
    }

    await write_audit_log(
        db, admin_id, "update_ib_commission", "ib_profile", agent_id,
        old_values=old_values, new_values=new_values,
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "IB commission updated successfully"}


async def reject_active_ib(
    agent_id: uuid.UUID, body: RejectIBIn,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    result = await db.execute(select(IBProfile).where(IBProfile.id == agent_id))
    profile = result.scalar_one_or_none()
    if not profile:
        raise HTTPException(status_code=404, detail="IB profile not found")

    profile.is_active = False
    profile.rejection_reason = body.reason
    profile.rejected_at = datetime.utcnow()
    profile.rejected_by = admin_id

    user_q = await db.execute(select(User).where(User.id == profile.user_id))
    user = user_q.scalar_one_or_none()
    if user and user.role == "ib":
        user.role = "user"

    await write_audit_log(
        db, admin_id, "reject_active_ib", "ib_profile", agent_id,
        new_values={"is_active": False, "reason": body.reason},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "IB rejected successfully"}


async def get_ib_referrals(ib_id: uuid.UUID, page: int, per_page: int, db: AsyncSession) -> dict:
    """Traders referred by a specific IB with commission data."""
    total = (await db.execute(
        select(func.count(Referral.id)).where(Referral.ib_profile_id == ib_id)
    )).scalar() or 0
    refs = await db.execute(
        select(Referral).where(Referral.ib_profile_id == ib_id)
        .order_by(Referral.created_at.desc()).offset((page - 1) * per_page).limit(per_page))
    items = []
    for r in refs.scalars().all():
        user_q = await db.execute(select(User).where(User.id == r.referred_id))
        user = user_q.scalar_one_or_none()
        if not user:
            continue
        from packages.common.src.models import Position, TradingAccount
        trade_count = (await db.execute(
            select(func.count(Position.id)).join(TradingAccount, Position.account_id == TradingAccount.id)
            .where(TradingAccount.user_id == user.id)
        )).scalar() or 0
        comm = (await db.execute(
            select(func.coalesce(func.sum(IBCommission.amount), 0))
            .where(IBCommission.ib_id == ib_id, IBCommission.source_user_id == user.id)
        )).scalar() or 0
        items.append({
            "user_id": str(user.id), "email": user.email,
            "name": f"{user.first_name or ''} {user.last_name or ''}".strip(),
            "trades": trade_count, "commission_generated": float(comm),
            "joined_at": user.created_at.isoformat() if user.created_at else None,
        })
    return {"referrals": items, "total": total, "page": page}


async def get_ib_commissions(
    ib_id: uuid.UUID, page: int, per_page: int, status_filter: str | None, db: AsyncSession,
    from_: str | None = None, to: str | None = None,
) -> dict:
    """Per-IB commission history. Each row is one IBCommission payout (one MLM-level slice
    of one trade). Joined with the source trader's email so admins can see who generated it.

    `from_` / `to` are ISO date (YYYY-MM-DD) or datetime strings; they bound
    IBCommission.created_at so admin can pull a report for one month,
    quarter etc. Blank or malformed values are ignored so the page never
    500s on a bad query param — same tolerance pattern used elsewhere."""
    query = select(IBCommission).where(IBCommission.ib_id == ib_id)
    if status_filter:
        query = query.where(IBCommission.status == status_filter)

    def _parse_bound(ts):
        if not ts:
            return None
        try:
            return datetime.fromisoformat(ts + "T00:00:00") if len(ts) == 10 else datetime.fromisoformat(ts.replace("Z", "+00:00"))
        except (ValueError, TypeError):
            return None

    start = _parse_bound(from_)
    end = _parse_bound(to)
    if start:
        query = query.where(IBCommission.created_at >= start)
    if end:
        query = query.where(IBCommission.created_at <= end)

    total = (await db.execute(
        select(func.count()).select_from(query.subquery())
    )).scalar() or 0

    # Pull the IB row once for header totals so the UI can show context without a second call.
    ib_row = (await db.execute(
        select(IBProfile, User.email, User.first_name, User.last_name)
        .join(User, IBProfile.user_id == User.id)
        .where(IBProfile.id == ib_id)
    )).first()
    ib_meta = None
    if ib_row:
        ib, email, fn, ln = ib_row
        ib_meta = {
            "id": str(ib.id),
            "user_email": email,
            "user_name": f"{fn or ''} {ln or ''}".strip(),
            "referral_code": ib.referral_code,
            "total_earned": float(ib.total_earned or 0),
        }

    rows = (await db.execute(
        query.order_by(IBCommission.created_at.desc())
        .offset((page - 1) * per_page).limit(per_page)
    )).scalars().all()

    # Batch-fetch the source trader emails so we don't N+1 the user lookup.
    src_ids = list({c.source_user_id for c in rows if c.source_user_id})
    src_map: dict[uuid.UUID, dict] = {}
    if src_ids:
        for u in (await db.execute(
            select(User.id, User.email, User.first_name, User.last_name).where(User.id.in_(src_ids))
        )).all():
            src_map[u.id] = {"email": u.email, "name": f"{u.first_name or ''} {u.last_name or ''}".strip()}

    items = []
    for c in rows:
        src = src_map.get(c.source_user_id, {})
        items.append({
            "id": str(c.id),
            "source_user_id": str(c.source_user_id) if c.source_user_id else None,
            "source_user_email": src.get("email"),
            "source_user_name": src.get("name"),
            "source_trade_id": str(c.source_trade_id) if c.source_trade_id else None,
            "commission_type": c.commission_type,
            "amount": float(c.amount or 0),
            "mlm_level": c.mlm_level,
            "status": c.status,
            "created_at": c.created_at.isoformat() if c.created_at else None,
        })

    return {
        "items": items, "total": total, "page": page, "per_page": per_page,
        "ib": ib_meta,
    }


async def list_pending_ib_payouts(page: int, per_page: int, db: AsyncSession) -> dict:
    """IBs with something waiting to be released, largest owed first."""
    base = (
        select(IBProfile, User.email, User.first_name, User.last_name)
        .join(User, IBProfile.user_id == User.id)
        .where(IBProfile.pending_payout > 0)
    )
    total = (await db.execute(select(func.count()).select_from(base.subquery()))).scalar() or 0
    rows = (await db.execute(
        base.order_by(IBProfile.pending_payout.desc())
        .offset((page - 1) * per_page).limit(per_page)
    )).all()

    items = []
    for ib, email, fn, ln in rows:
        pending_count = (await db.execute(
            select(func.count()).select_from(
                select(IBCommission.id).where(
                    IBCommission.ib_id == ib.id, IBCommission.status == "pending"
                ).subquery()
            )
        )).scalar() or 0
        items.append({
            "ib_id": str(ib.id),
            "user_email": email,
            "user_name": f"{fn or ''} {ln or ''}".strip(),
            "referral_code": ib.referral_code,
            "pending_payout": float(ib.pending_payout or 0),
            "pending_count": pending_count,
            "total_earned": float(ib.total_earned or 0),
        })
    return {"items": items, "total": total, "page": page, "per_page": per_page}


async def approve_ib_payout(
    ib_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Release everything pending for one IB into their live trading account."""
    ib = (await db.execute(
        select(IBProfile).where(IBProfile.id == ib_id).with_for_update()
        .execution_options(populate_existing=True)
    )).scalar_one_or_none()
    if not ib:
        raise HTTPException(status_code=404, detail="IB not found")

    pending = (await db.execute(
        select(IBCommission).where(
            IBCommission.ib_id == ib_id, IBCommission.status == "pending"
        ).with_for_update().execution_options(populate_existing=True)
    )).scalars().all()
    if not pending:
        raise HTTPException(status_code=400, detail="Nothing pending for this IB")

    # Sum the rows rather than trusting pending_payout: the rows are the ledger,
    # the column is a running convenience total. If they ever disagree the rows win.
    amount = sum((Decimal(str(c.amount or 0)) for c in pending), Decimal("0"))
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Pending total is zero")

    account_id = (await db.execute(
        select(TradingAccount.id).where(
            TradingAccount.user_id == ib.user_id,
            TradingAccount.is_demo == False,  # noqa: E712
            TradingAccount.is_active == True,  # noqa: E712
        ).order_by(TradingAccount.created_at.asc()).limit(1)
    )).scalar_one_or_none()
    # Lock the account row (fresh from the DB) before crediting it — an unlocked
    # read-modify-write here raced every concurrent trade close / transfer on
    # the same account and could silently drop the payout or the other change.
    account = await lock_account(db, account_id) if account_id else None
    if not account:
        raise HTTPException(
            status_code=400,
            detail="IB has no active live trading account to credit",
        )

    account.balance = (account.balance or Decimal("0")) + amount
    account.equity = account.balance + (account.credit or Decimal("0"))
    account.free_margin = account.equity - (account.margin_used or Decimal("0"))

    db.add(Transaction(
        user_id=ib.user_id,
        account_id=account.id,
        type="ib_commission",
        amount=amount,
        balance_after=account.balance,
        description=f"IB payout released — {len(pending)} commission(s)",
        created_by=admin_id,
    ))

    now = datetime.utcnow()
    for c in pending:
        c.status = "paid"
        c.paid_at = now

    ib.total_earned = (ib.total_earned or Decimal("0")) + amount
    # Recomputed from the ledger, not decremented, so it cannot drift.
    ib.pending_payout = Decimal("0")

    await write_audit_log(
        db, admin_id=admin_id, action="ib_payout_approved",
        entity_type="ib_profile", entity_id=ib_id,
        new_values={"amount": float(amount), "commissions": len(pending)},
        ip_address=ip_address,
    )
    await db.commit()
    return {
        "success": True,
        "ib_id": str(ib_id),
        "amount": float(amount),
        "commissions_paid": len(pending),
        "account_number": account.account_number,
    }


async def reject_ib_payout(
    ib_id: uuid.UUID, reason: str | None, admin_id: uuid.UUID,
    ip_address: str | None, db: AsyncSession,
) -> dict:
    """Void everything pending for one IB. Nothing is credited."""
    ib = (await db.execute(
        select(IBProfile).where(IBProfile.id == ib_id).with_for_update()
        .execution_options(populate_existing=True)
    )).scalar_one_or_none()
    if not ib:
        raise HTTPException(status_code=404, detail="IB not found")

    pending = (await db.execute(
        select(IBCommission).where(
            IBCommission.ib_id == ib_id, IBCommission.status == "pending"
        ).with_for_update().execution_options(populate_existing=True)
    )).scalars().all()
    if not pending:
        raise HTTPException(status_code=400, detail="Nothing pending for this IB")

    amount = sum((Decimal(str(c.amount or 0)) for c in pending), Decimal("0"))
    for c in pending:
        c.status = "rejected"
    ib.pending_payout = Decimal("0")

    await write_audit_log(
        db, admin_id=admin_id, action="ib_payout_rejected",
        entity_type="ib_profile", entity_id=ib_id,
        new_values={"amount": float(amount), "commissions": len(pending), "reason": reason},
        ip_address=ip_address,
    )
    await db.commit()
    return {"success": True, "ib_id": str(ib_id), "voided": float(amount), "commissions": len(pending)}

