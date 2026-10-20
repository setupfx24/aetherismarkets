import uuid

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.database import get_db
from dependencies import require_permission
from packages.common.src.models import User
from packages.common.src.admin_schemas import (
    MLMConfigIn, UpdateIBCommissionIn, RejectIBIn, IBCommissionPlanIn,
)
from services import business_service

router = APIRouter(prefix="/business", tags=["Business"])


@router.get("/ib/applications")
async def list_ib_applications(
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    status_filter: str = Query(None, alias="status"),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.list_ib_applications(
        page=page, per_page=per_page, status_filter=status_filter, db=db,
    )


@router.post("/ib/applications/{app_id}/approve")
async def approve_ib_application(
    app_id: uuid.UUID,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.approve_ib_application(
        app_id=app_id, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.post("/ib/applications/{app_id}/reject")
async def reject_ib_application(
    app_id: uuid.UUID,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.reject_ib_application(
        app_id=app_id, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.get("/ib/agents")
async def list_ib_agents(
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.list_ib_agents(page=page, per_page=per_page, db=db)


@router.put("/ib/agents/{agent_id}/commission")
async def update_ib_commission(
    agent_id: uuid.UUID,
    body: UpdateIBCommissionIn,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.update_ib_commission(
        agent_id=agent_id, body=body, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.post("/ib/agents/{agent_id}/reject")
async def reject_active_ib(
    agent_id: uuid.UUID,
    body: RejectIBIn,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.reject_active_ib(
        agent_id=agent_id, body=body, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.get("/ib/payouts/pending")
async def list_pending_ib_payouts(
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=200),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    """IBs with commission waiting to be released."""
    return await business_service.list_pending_ib_payouts(page=page, per_page=per_page, db=db)


@router.post("/ib/payouts/{agent_id}/approve")
async def approve_ib_payout(
    agent_id: uuid.UUID,
    request: Request,
    # C3: releasing IB commission moves money out — a finance permission
    # (`ib.payout`), separate from marketing's `ib.manage`.
    admin: User = Depends(require_permission("ib.payout")),
    db: AsyncSession = Depends(get_db),
):
    """Release this IB's pending commission into their live trading account.

    This is the ONLY place IB commission money moves. The engine accrues it
    as pending and credits nothing.
    """
    return await business_service.approve_ib_payout(
        ib_id=agent_id, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.post("/ib/payouts/{agent_id}/reject")
async def reject_ib_payout(
    agent_id: uuid.UUID,
    request: Request,
    reason: str | None = Query(None),
    admin: User = Depends(require_permission("ib.payout")),
    db: AsyncSession = Depends(get_db),
):
    """Void this IB's pending commission. Nothing is credited."""
    return await business_service.reject_ib_payout(
        ib_id=agent_id, reason=reason, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.get("/ib/commission-plans")
async def list_commission_plans(
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.list_commission_plans(db=db)


@router.post("/ib/commission-plans")
async def create_commission_plan(
    body: IBCommissionPlanIn,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.create_commission_plan(
        body=body, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.put("/ib/commission-plans/{plan_id}")
async def update_commission_plan(
    plan_id: uuid.UUID,
    body: IBCommissionPlanIn,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.update_commission_plan(
        plan_id=plan_id, body=body, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.delete("/ib/commission-plans/{plan_id}")
async def delete_commission_plan(
    plan_id: uuid.UUID,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.delete_commission_plan(
        plan_id=plan_id, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.get("/mlm/config")
async def get_mlm_config(
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.get_mlm_config(db=db)


@router.put("/mlm/config")
async def update_mlm_config(
    body: MLMConfigIn,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.update_mlm_config(
        body=body, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


# ─── IB Hierarchy Management ──────────────────────────────────────────────

from pydantic import BaseModel as _BM

class _SetParentBody(_BM):
    parent_ib_id: str | None = None

class _MoveUserBody(_BM):
    new_ib_id: str


@router.get("/ib/tree")
async def get_ib_tree(
    ib_id: str | None = Query(None),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    _id = uuid.UUID(ib_id) if ib_id else None
    return await business_service.get_ib_tree(ib_id=_id, db=db)


@router.get("/ib/users/unassigned")
async def get_unassigned_users(
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.get_unassigned_users(page=page, per_page=per_page, db=db)


@router.get("/ib/agents/{agent_id}/referrals")
async def get_ib_referrals(
    agent_id: uuid.UUID,
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.get_ib_referrals(ib_id=agent_id, page=page, per_page=per_page, db=db)


@router.get("/ib/agents/{agent_id}/commissions")
async def get_ib_commissions(
    agent_id: uuid.UUID,
    page: int = Query(1, ge=1),
    # Upper bound bumped to 2000 to support the PDF-export "fetch everything in
    # one shot" call. Pages of 20 are still the default for the on-screen table.
    per_page: int = Query(50, ge=1, le=2000),
    status_filter: str | None = Query(None, alias="status"),
    from_: str | None = Query(None, alias="from"),
    to: str | None = Query(None),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.get_ib_commissions(
        ib_id=agent_id, page=page, per_page=per_page,
        status_filter=status_filter, from_=from_, to=to, db=db,
    )


@router.put("/ib/agents/{agent_id}/parent")
async def set_parent_ib(
    agent_id: uuid.UUID,
    body: _SetParentBody,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    parent_id = uuid.UUID(body.parent_ib_id) if body.parent_ib_id else None
    return await business_service.set_parent_ib(
        ib_id=agent_id, parent_ib_id=parent_id, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.put("/ib/users/{user_id}/move")
async def move_user_to_ib(
    user_id: uuid.UUID,
    body: _MoveUserBody,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.move_user_to_ib(
        user_id=user_id, new_ib_id=uuid.UUID(body.new_ib_id), admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


# ─── Master IB (premium-tier IB) ──────────────────────────────────────────
# Renamed 2026-10-16 from "sub-broker" to stop colliding with the white-label
# TRUE sub-broker tenant concept. Legacy /sub-broker/* paths kept as hidden
# aliases so an older admin build doesn't 404 while the UI is still rolling.

@router.get("/master-ib/applications")
async def list_master_ib_applications(
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    status_filter: str = Query(None, alias="status"),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.list_master_ib_applications(
        page=page, per_page=per_page, status_filter=status_filter, db=db,
    )


@router.post("/master-ib/applications/{app_id}/approve")
async def approve_master_ib(
    app_id: uuid.UUID,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.approve_master_ib(
        app_id=app_id, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.post("/master-ib/applications/{app_id}/reject")
async def reject_master_ib(
    app_id: uuid.UUID,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.reject_master_ib(
        app_id=app_id, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.get("/master-ib/agents")
async def list_master_ibs(
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.list_master_ibs(page=page, per_page=per_page, db=db)


# ─── Legacy /sub-broker/* aliases (deprecated — remove after one release) ─

@router.get("/sub-broker/applications", include_in_schema=False, deprecated=True)
async def _legacy_list_sub_broker_applications(
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    status_filter: str = Query(None, alias="status"),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.list_master_ib_applications(
        page=page, per_page=per_page, status_filter=status_filter, db=db,
    )


@router.post("/sub-broker/applications/{app_id}/approve", include_in_schema=False, deprecated=True)
async def _legacy_approve_sub_broker(
    app_id: uuid.UUID,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.approve_master_ib(
        app_id=app_id, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.post("/sub-broker/applications/{app_id}/reject", include_in_schema=False, deprecated=True)
async def _legacy_reject_sub_broker(
    app_id: uuid.UUID,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.reject_master_ib(
        app_id=app_id, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.get("/sub-broker/agents", include_in_schema=False, deprecated=True)
async def _legacy_list_sub_brokers(
    page: int = Query(1, ge=1),
    per_page: int = Query(20, ge=1, le=100),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    return await business_service.list_master_ibs(page=page, per_page=per_page, db=db)


# ─── Copy-Trade Master Management ──────────────────────────────

@router.get("/masters")
async def list_masters(
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    """List all copy-trade masters (signal_provider, pamm, mamm)."""
    return await business_service.list_masters(page=page, per_page=per_page, db=db)


@router.delete("/masters/{master_id}")
async def delete_master(
    master_id: uuid.UUID,
    request: Request,
    admin: User = Depends(require_permission("ib.manage")),
    db: AsyncSession = Depends(get_db),
):
    """Delete a copy-trade master. Closes all open copy positions, refunds
    allocation amounts to each follower's main wallet, and sweeps the master's
    trading account balance back to the master user's main wallet."""
    return await business_service.delete_master(
        master_id=master_id, admin_id=admin.id,
        ip_address=request.client.host if request.client else None, db=db,
    )


@router.get("/masters/{master_id}")
async def get_master_detail(
    master_id: uuid.UUID,
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    """Overview — identity, trading account snapshot, lifetime stats."""
    return await business_service.get_master_detail(master_id=master_id, db=db)


@router.get("/masters/{master_id}/trades")
async def get_master_trades(
    master_id: uuid.UUID,
    from_: str | None = Query(None, alias="from"),
    to: str | None = Query(None),
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    """Master's closed trade history, optionally bounded by a date range."""
    return await business_service.get_master_trades(
        master_id=master_id, from_=from_, to=to,
        page=page, per_page=per_page, db=db,
    )


@router.get("/masters/{master_id}/commissions")
async def get_master_commissions(
    master_id: uuid.UUID,
    from_: str | None = Query(None, alias="from"),
    to: str | None = Query(None),
    fee_type: str | None = Query(None, alias="type"),
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    """Performance + management fee ledger for the master, with date / type filters."""
    return await business_service.get_master_commissions(
        master_id=master_id, from_=from_, to=to, fee_type=fee_type,
        page=page, per_page=per_page, db=db,
    )


@router.get("/masters/{master_id}/followers")
async def get_master_followers(
    master_id: uuid.UUID,
    status_filter: str | None = Query(None, alias="status"),
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=200),
    admin: User = Depends(require_permission("ib.view")),
    db: AsyncSession = Depends(get_db),
):
    """Allocations/followers for one master (all statuses by default)."""
    return await business_service.get_master_followers(
        master_id=master_id, status_filter=status_filter,
        page=page, per_page=per_page, db=db,
    )
