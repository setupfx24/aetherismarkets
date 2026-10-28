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
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    IBCommissionPlan,
)
from packages.common.src.admin_schemas import (
    MLMConfigOut, MLMConfigIn, IBCommissionPlanOut, IBCommissionPlanIn,
)
from dependencies import write_audit_log



async def list_commission_plans(db: AsyncSession) -> dict:
    result = await db.execute(select(IBCommissionPlan).order_by(IBCommissionPlan.is_default.desc(), IBCommissionPlan.created_at.desc()))
    plans = result.scalars().all()
    items = [IBCommissionPlanOut(
        id=str(p.id),
        name=p.name,
        is_default=p.is_default,
        commission_per_lot=float(p.commission_per_lot or 0),
        commission_per_trade=float(p.commission_per_trade or 0),
        spread_share_pct=float(p.spread_share_pct or 0),
        cpa_per_deposit=float(p.cpa_per_deposit or 0),
        mlm_levels=p.mlm_levels or 5,
        mlm_distribution=p.mlm_distribution or [40, 25, 15, 10, 10],
        created_at=p.created_at,
    ) for p in plans]
    return {"items": items}


async def create_commission_plan(
    body: IBCommissionPlanIn, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    if body.is_default:
        result = await db.execute(select(IBCommissionPlan).where(IBCommissionPlan.is_default == True))
        existing_default = result.scalar_one_or_none()
        if existing_default:
            existing_default.is_default = False

    plan = IBCommissionPlan(
        name=body.name,
        is_default=body.is_default,
        commission_per_lot=body.commission_per_lot,
        commission_per_trade=body.commission_per_trade,
        spread_share_pct=body.spread_share_pct,
        cpa_per_deposit=body.cpa_per_deposit,
        mlm_levels=body.mlm_levels,
        mlm_distribution=body.mlm_distribution,
    )
    db.add(plan)

    await write_audit_log(
        db, admin_id, "create_commission_plan", "ib_commission_plan", plan.id,
        new_values={"name": body.name, "is_default": body.is_default},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Commission plan created successfully", "id": str(plan.id)}


async def update_commission_plan(
    plan_id: uuid.UUID, body: IBCommissionPlanIn,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    result = await db.execute(select(IBCommissionPlan).where(IBCommissionPlan.id == plan_id))
    plan = result.scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail="Commission plan not found")

    if body.is_default and not plan.is_default:
        existing_q = await db.execute(select(IBCommissionPlan).where(IBCommissionPlan.is_default == True))
        existing_default = existing_q.scalar_one_or_none()
        if existing_default:
            existing_default.is_default = False

    plan.name = body.name
    plan.is_default = body.is_default
    plan.commission_per_lot = body.commission_per_lot
    plan.commission_per_trade = body.commission_per_trade
    plan.spread_share_pct = body.spread_share_pct
    plan.cpa_per_deposit = body.cpa_per_deposit
    plan.mlm_levels = body.mlm_levels
    plan.mlm_distribution = body.mlm_distribution

    await write_audit_log(
        db, admin_id, "update_commission_plan", "ib_commission_plan", plan_id,
        new_values={"name": body.name, "is_default": body.is_default},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Commission plan updated successfully"}


async def delete_commission_plan(
    plan_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    result = await db.execute(select(IBCommissionPlan).where(IBCommissionPlan.id == plan_id))
    plan = result.scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail="Commission plan not found")

    if plan.is_default:
        raise HTTPException(status_code=400, detail="Cannot delete default commission plan")

    await db.delete(plan)
    await write_audit_log(
        db, admin_id, "delete_commission_plan", "ib_commission_plan", plan_id,
        old_values={"name": plan.name},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Commission plan deleted successfully"}


async def get_mlm_config(db: AsyncSession):
    """Returns the DEFAULT commission plan's MLM distribution.

    Migrated 2026-10-20 (migration 0084) from the old SystemSetting-based
    global config into a per-plan model (industry standard: one plan owns
    rates + MLM + CPA together). The API shape is unchanged so the Plans
    manager page's "default" view still works; callers just see the
    default plan's list now.
    """
    plan_q = await db.execute(
        select(IBCommissionPlan).where(IBCommissionPlan.is_default == True)
    )
    plan = plan_q.scalar_one_or_none()
    if plan and plan.mlm_distribution:
        raw = plan.mlm_distribution
        try:
            dist = [int(x) for x in raw] if isinstance(raw, list) else [40, 25, 15, 10, 10]
        except (TypeError, ValueError):
            dist = [40, 25, 15, 10, 10]
    else:
        dist = [40, 25, 15, 10, 10]
    return MLMConfigOut(mlm_levels=len(dist), mlm_distribution=dist)


async def update_mlm_config(
    body: MLMConfigIn, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Updates the DEFAULT commission plan's MLM distribution.

    If no default plan exists yet, create one so legacy callers of this
    endpoint still succeed on a fresh install.
    """
    plan_q = await db.execute(
        select(IBCommissionPlan).where(IBCommissionPlan.is_default == True)
    )
    plan = plan_q.scalar_one_or_none()
    if plan is None:
        plan = IBCommissionPlan(
            name="Default Plan",
            is_default=True,
            commission_per_lot=0,
            commission_per_trade=0,
            spread_share_pct=0,
            cpa_per_deposit=0,
            mlm_levels=body.mlm_levels,
            mlm_distribution=body.mlm_distribution,
        )
        db.add(plan)
    else:
        plan.mlm_levels = body.mlm_levels
        plan.mlm_distribution = body.mlm_distribution

    await write_audit_log(
        db, admin_id, "update_default_plan_mlm", "ib_commission_plan",
        plan.id if plan.id else None,
        new_values={"mlm_levels": body.mlm_levels, "mlm_distribution": body.mlm_distribution},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "MLM config updated"}

