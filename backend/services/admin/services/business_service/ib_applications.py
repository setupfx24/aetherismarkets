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
    IBCommissionPlan,
)
from packages.common.src.admin_schemas import (
    IBApplicationOut, PaginatedResponse,
)
from dependencies import write_audit_log



async def list_ib_applications(
    page: int, per_page: int, status_filter: str | None, db: AsyncSession,
):
    query = select(IBApplication)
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
        items.append(IBApplicationOut(
            id=str(app.id),
            user_id=str(app.user_id),
            status=app.status,
            application_data=app.application_data,
            approved_by=str(app.approved_by) if app.approved_by else None,
            approved_at=app.approved_at,
            created_at=app.created_at,
            user_email=user.email if user else None,
            user_name=f"{user.first_name or ''} {user.last_name or ''}".strip() if user else None,
        ))

    return PaginatedResponse(items=items, total=total, page=page, per_page=per_page)


async def approve_ib_application(
    app_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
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
        user.role = "ib"

    referral_code = "IB" + "".join(secrets.choice(string.ascii_uppercase + string.digits) for _ in range(8))

    default_plan_q = await db.execute(
        select(IBCommissionPlan).where(IBCommissionPlan.is_default == True)
    )
    default_plan = default_plan_q.scalar_one_or_none()

    # Auto-detect parent IB: if this user was referred by an IB, link as child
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

    profile = IBProfile(
        user_id=app.user_id,
        referral_code=referral_code,
        level=parent_level + 1,
        parent_ib_id=parent_ib_id,
        commission_plan_id=default_plan.id if default_plan else None,
    )
    db.add(profile)

    await write_audit_log(
        db, admin_id, "approve_ib_application", "ib_application", app_id,
        new_values={"status": "approved", "referral_code": referral_code},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "IB application approved", "referral_code": referral_code}


async def reject_ib_application(
    app_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    result = await db.execute(select(IBApplication).where(IBApplication.id == app_id))
    app = result.scalar_one_or_none()
    if not app:
        raise HTTPException(status_code=404, detail="Application not found")
    if app.status != "pending":
        raise HTTPException(status_code=400, detail="Application is not pending")

    app.status = "rejected"
    app.approved_by = admin_id
    app.approved_at = datetime.utcnow()

    await write_audit_log(
        db, admin_id, "reject_ib_application", "ib_application", app_id,
        new_values={"status": "rejected"},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "IB application rejected"}

