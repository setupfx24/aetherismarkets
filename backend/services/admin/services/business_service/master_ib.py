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
import secrets
import string
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    User, IBApplication, IBProfile, Referral,
)
from packages.common.src.admin_schemas import (
    PaginatedResponse,
)
from dependencies import write_audit_log



async def list_master_ib_applications(
    page: int, per_page: int, status_filter: str | None, db: AsyncSession,
):
    """List pending/approved/rejected Master IB (premium-tier) applications."""
    query = select(IBApplication).where(
        IBApplication.application_data["type"].as_string() == "master_ib"
    )
    if status_filter:
        query = query.where(IBApplication.status == status_filter)

    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    query = query.order_by(IBApplication.created_at.desc()).offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)
    apps = result.scalars().all()

    items = []
    for app in apps:
        user_q = await db.execute(select(User).where(User.id == app.user_id))
        user = user_q.scalar_one_or_none()
        items.append({
            "id": str(app.id),
            "user_id": str(app.user_id),
            "user_name": f"{user.first_name or ''} {user.last_name or ''}".strip() if user else None,
            "user_email": user.email if user else None,
            "status": app.status,
            "company_name": (app.application_data or {}).get("company_name"),
            "created_at": app.created_at.isoformat() if app.created_at else None,
        })

    return PaginatedResponse(items=items, total=total, page=page, per_page=per_page)


async def approve_master_ib(
    app_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Approve a Master IB (premium-tier) application."""
    result = await db.execute(select(IBApplication).where(IBApplication.id == app_id))
    app = result.scalar_one_or_none()
    if not app:
        raise HTTPException(status_code=404, detail="Application not found")
    if app.status != "pending":
        raise HTTPException(status_code=400, detail="Application is not pending")

    app.status = "approved"
    app.approved_by = admin_id
    app.approved_at = datetime.utcnow()

    user_q = await db.execute(select(User).where(User.id == app.user_id))
    user = user_q.scalar_one_or_none()
    if user:
        user.role = "master_ib"

    # Auto-detect parent IB — same as approve_ib_application. Without this a
    # Master IB who was themselves referred by an IB became a root node, so
    # their referrer earned no upline commission and the Master IB never
    # appeared in the referrer's tree. Link them into the chain.
    parent_ib_id = None
    parent_level = 0
    referral_q = await db.execute(
        select(Referral).where(Referral.referred_id == app.user_id)
    )
    referral = referral_q.scalar_one_or_none()
    if referral and referral.ib_profile_id:
        parent_q = await db.execute(
            select(IBProfile).where(IBProfile.id == referral.ib_profile_id, IBProfile.is_active == True)
        )
        parent_ib = parent_q.scalar_one_or_none()
        if parent_ib:
            parent_ib_id = parent_ib.id
            parent_level = parent_ib.level or 1

    referral_code = "MI" + "".join(secrets.choice(string.ascii_uppercase + string.digits) for _ in range(8))
    profile = IBProfile(
        user_id=app.user_id,
        referral_code=referral_code,
        level=parent_level + 1,
        parent_ib_id=parent_ib_id,
    )
    db.add(profile)

    await write_audit_log(
        db, admin_id, "approve_master_ib", "ib_application", app_id,
        new_values={"status": "approved", "referral_code": referral_code},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Master IB approved", "referral_code": referral_code}


async def reject_master_ib(
    app_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Reject a Master IB (premium-tier) application."""
    result = await db.execute(select(IBApplication).where(IBApplication.id == app_id))
    app = result.scalar_one_or_none()
    if not app:
        raise HTTPException(status_code=404, detail="Application not found")
    if app.status != "pending":
        raise HTTPException(status_code=400, detail="Not pending")

    app.status = "rejected"
    app.approved_by = admin_id
    app.approved_at = datetime.utcnow()

    await write_audit_log(
        db, admin_id, "reject_master_ib", "ib_application", app_id,
        new_values={"status": "rejected"},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Master IB rejected"}


async def list_master_ibs(page: int, per_page: int, db: AsyncSession):
    """List all active Master IB users."""
    query = select(User).where(User.role == "master_ib", User.status == "active")
    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    query = query.order_by(User.created_at.desc()).offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)
    users = result.scalars().all()

    items = []
    for u in users:
        profile_q = await db.execute(select(IBProfile).where(IBProfile.user_id == u.id))
        profile = profile_q.scalar_one_or_none()

        ref_count = 0
        total_earned = 0.0
        if profile:
            rc = await db.execute(select(func.count(Referral.id)).where(Referral.ib_profile_id == profile.id))
            ref_count = rc.scalar() or 0
            total_earned = float(profile.total_earned or 0)

        items.append({
            "id": str(u.id),
            "user_id": str(u.id),
            # IBProfile id so the frontend can link straight to the per-IB
            # commission endpoint (/business/ib/agents/{profile_id}/commissions)
            # which is keyed on IBProfile.id, not User.id.
            "profile_id": str(profile.id) if profile else None,
            "user_name": f"{u.first_name or ''} {u.last_name or ''}".strip(),
            "user_email": u.email,
            "referral_code": profile.referral_code if profile else "—",
            "clients_count": ref_count,
            "total_earned": total_earned,
            "created_at": u.created_at.isoformat() if u.created_at else None,
        })

    return PaginatedResponse(items=items, total=total, page=page, per_page=per_page)

