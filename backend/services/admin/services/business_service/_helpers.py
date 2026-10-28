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
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    User, IBProfile, Referral,
    MasterAccount,
)



async def _build_ib_node(ib, db: AsyncSession, depth: int = 0) -> dict:
    if depth > 10:
        return {}
    user_q = await db.execute(select(User).where(User.id == ib.user_id))
    user = user_q.scalar_one_or_none()
    ref_count = (await db.execute(
        select(func.count(Referral.id)).where(Referral.ib_profile_id == ib.id)
    )).scalar() or 0
    children_q = await db.execute(
        select(IBProfile).where(IBProfile.parent_ib_id == ib.id, IBProfile.is_active == True))
    children = children_q.scalars().all()
    return {
        "id": str(ib.id), "user_id": str(ib.user_id),
        "email": user.email if user else "?",
        "name": f"{user.first_name or ''} {user.last_name or ''}".strip() if user else "?",
        "referral_code": ib.referral_code, "level": ib.level or 1,
        "total_earned": float(ib.total_earned or 0), "referral_count": ref_count,
        "children": [await _build_ib_node(c, db, depth + 1) for c in children],
    }


def _master_user_label(user: User | None) -> str:
    if not user:
        return ""
    name = f"{user.first_name or ''} {user.last_name or ''}".strip()
    return name or (user.email or "")


def _parse_bound(ts: str | None) -> datetime | None:
    """Accepts an ISO date (YYYY-MM-DD) or full ISO datetime; returns None on
    blank or malformed input so a bad query param doesn't 500 the page."""
    if not ts:
        return None
    try:
        if len(ts) == 10:
            return datetime.fromisoformat(ts + "T00:00:00")
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except (ValueError, TypeError):
        return None


async def _resolve_master_account_id(master_id: uuid.UUID, db: AsyncSession) -> tuple[uuid.UUID, uuid.UUID]:
    """Look up master → (user_id, account_id). 404 if the master row is gone
    or has never been bound to a trading account."""
    master = (await db.execute(
        select(MasterAccount).where(MasterAccount.id == master_id)
    )).scalar_one_or_none()
    if not master:
        raise HTTPException(status_code=404, detail="Master not found")
    if not master.account_id or not master.user_id:
        raise HTTPException(status_code=404, detail="Master has no trading account")
    return master.user_id, master.account_id

