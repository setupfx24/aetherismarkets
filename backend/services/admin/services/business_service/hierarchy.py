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

from fastapi import HTTPException
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    User, IBProfile, Referral,
)
from dependencies import write_audit_log

from ._helpers import _build_ib_node


async def set_parent_ib(
    ib_id: uuid.UUID, parent_ib_id: uuid.UUID | None,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Admin assigns/changes the parent IB of an IB profile."""
    result = await db.execute(select(IBProfile).where(IBProfile.id == ib_id))
    ib = result.scalar_one_or_none()
    if not ib:
        raise HTTPException(status_code=404, detail="IB not found")

    old_parent = str(ib.parent_ib_id) if ib.parent_ib_id else None

    if parent_ib_id:
        if parent_ib_id == ib_id:
            raise HTTPException(status_code=400, detail="IB cannot be its own parent")
        parent_q = await db.execute(select(IBProfile).where(IBProfile.id == parent_ib_id))
        parent = parent_q.scalar_one_or_none()
        if not parent:
            raise HTTPException(status_code=404, detail="Parent IB not found")
        # Circular check
        check = parent
        for _ in range(20):
            if check.parent_ib_id is None:
                break
            if check.parent_ib_id == ib_id:
                raise HTTPException(status_code=400, detail="Circular hierarchy detected")
            chk_q = await db.execute(select(IBProfile).where(IBProfile.id == check.parent_ib_id))
            check = chk_q.scalar_one_or_none()
            if not check:
                break
        ib.parent_ib_id = parent_ib_id
        ib.level = (parent.level or 1) + 1
    else:
        ib.parent_ib_id = None
        ib.level = 1

    await write_audit_log(db, admin_id, "set_parent_ib", "ib_profile", ib_id,
        old_values={"parent_ib_id": old_parent},
        new_values={"parent_ib_id": str(parent_ib_id) if parent_ib_id else None},
        ip_address=ip_address)
    await db.commit()
    return {"message": "Parent IB updated", "ib_id": str(ib_id), "level": ib.level}


async def move_user_to_ib(
    user_id: uuid.UUID, new_ib_id: uuid.UUID,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Admin moves a trader from one IB to another."""
    ib_q = await db.execute(select(IBProfile).where(IBProfile.id == new_ib_id, IBProfile.is_active == True))
    new_ib = ib_q.scalar_one_or_none()
    if not new_ib:
        raise HTTPException(status_code=404, detail="Target IB not found")

    ref_q = await db.execute(select(Referral).where(Referral.referred_id == user_id))
    referral = ref_q.scalar_one_or_none()
    old_ib = str(referral.ib_profile_id) if referral and referral.ib_profile_id else None

    if referral:
        referral.ib_profile_id = new_ib.id
        referral.referrer_id = new_ib.user_id
    else:
        db.add(Referral(referrer_id=new_ib.user_id, referred_id=user_id, ib_profile_id=new_ib.id))

    await write_audit_log(db, admin_id, "move_user_to_ib", "referral", user_id,
        old_values={"ib_profile_id": old_ib},
        new_values={"ib_profile_id": str(new_ib.id)},
        ip_address=ip_address)
    await db.commit()
    return {"message": "User moved", "user_id": str(user_id), "new_ib_referral_code": new_ib.referral_code}


async def get_ib_tree(ib_id: uuid.UUID | None, db: AsyncSession) -> list[dict]:
    """Full IB hierarchy tree. ib_id=None returns all root IBs."""
    if ib_id:
        root_q = await db.execute(select(IBProfile).where(IBProfile.id == ib_id))
        root = root_q.scalar_one_or_none()
        return [await _build_ib_node(root, db)] if root else []
    roots_q = await db.execute(
        select(IBProfile).where(IBProfile.parent_ib_id.is_(None), IBProfile.is_active == True)
        .order_by(IBProfile.created_at))
    return [await _build_ib_node(r, db) for r in roots_q.scalars().all()]


async def get_unassigned_users(page: int, per_page: int, db: AsyncSession) -> dict:
    """Users who are not referred under any active IB."""
    from sqlalchemy import not_
    subq = select(Referral.referred_id).where(Referral.ib_profile_id.isnot(None)).scalar_subquery()
    query = select(User).where(
        User.role.notin_(["ib", "master_ib", "admin", "super_admin", "employee"]),
        not_(User.id.in_(subq)),
    )
    total = (await db.execute(select(func.count()).select_from(query.subquery()))).scalar() or 0
    result = await db.execute(
        query.order_by(User.created_at.desc()).offset((page - 1) * per_page).limit(per_page)
    )
    items = []
    for u in result.scalars().all():
        items.append({
            "user_id": str(u.id),
            "email": u.email,
            "name": f"{u.first_name or ''} {u.last_name or ''}".strip(),
            "created_at": u.created_at.isoformat() if u.created_at else None,
        })
    return {"items": items, "total": total, "page": page, "per_page": per_page}

