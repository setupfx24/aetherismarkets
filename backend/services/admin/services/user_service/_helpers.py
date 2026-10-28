"""Admin User Service — user listing, detail, fund/credit ops, ban, kill switch, login-as."""
import logging
import os
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import jwt
import redis.asyncio as aioredis
from fastapi import HTTPException
from sqlalchemy import select, func, or_
from sqlalchemy.ext.asyncio import AsyncSession

# Presence keys are written by the gateway (which uses Redis db 0). Admin-api
# is configured to use db 1, so we spin up a dedicated db-0 pool here just for
# reading those keys. Mirrors the pattern in services/trade_service for prices.
_redis_url_env = os.getenv("REDIS_URL", "redis://redis:6379/0")
_redis_db0 = aioredis.from_url(
    _redis_url_env.rsplit("/", 1)[0] + "/0", decode_responses=True,
)
_presence_logger = logging.getLogger("user_service.presence")

from packages.common.src.config import get_settings
from sqlalchemy import delete as sql_delete
from packages.common.src.models import (
    User, TradingAccount, Position, Order, Transaction, Deposit, Withdrawal,
    PositionStatus, TradeHistory,
    MasterAccount, InvestorAllocation, CopyTrade,
    Referral, IBProfile, IBCommission, IBApplication, Notification,
    UserSession, UserRefreshToken, UserAuditLog, PasswordResetToken,
    KYCDocument, SupportTicket, TicketMessage, UserBonus, Employee,
    ChargeConfig, InstrumentConfig, InstrumentConfigAudit, SystemSetting,
    AuditLog,
)
from packages.common.src.admin_schemas import (
    UserOut, UserDetailOut, TradingAccountOut,
    FundRequest, CreditRequest,
)
from packages.common.src.kyc_identifiers import mask_aadhaar
from dependencies import write_audit_log, assert_broker_scope

settings = get_settings()

# H-ADMIN-2: destructive / funding actions must never target privileged accounts
# unless the actor is a super_admin, and never target the actor themselves.
_PRIVILEGED_ROLES = {"super_admin", "admin", "broker"}


async def _assert_can_target(db: AsyncSession, admin_id: uuid.UUID, target_user) -> None:
    if target_user is None:
        return
    if str(getattr(target_user, "id", "")) == str(admin_id):
        raise HTTPException(status_code=403, detail="You cannot perform this action on your own account.")
    actor = (await db.execute(select(User).where(User.id == admin_id))).scalar_one_or_none()
    if getattr(target_user, "role", None) in _PRIVILEGED_ROLES and getattr(actor, "role", None) != "super_admin":
        raise HTTPException(
            status_code=403,
            detail="Only a super admin may perform this action on an admin, broker, or super-admin account.",
        )


def _user_to_out(u: User) -> dict:
    return {
        "id": str(u.id),
        "email": u.email,
        "phone": u.phone,
        "first_name": u.first_name,
        "last_name": u.last_name,
        "date_of_birth": u.date_of_birth,
        "country": u.country,
        "address": u.address,
        "city": u.city,
        "state": u.state,
        "postal_code": u.postal_code,
        "pan_number": u.pan_number,
        "aadhaar_masked": mask_aadhaar(u.aadhaar_last4),
        "role": u.role,
        "status": u.status,
        "kyc_status": u.kyc_status,
        "is_demo": u.is_demo,
        "language": u.language,
        "theme": u.theme,
        "trading_blocked_until": u.trading_blocked_until,
        "created_at": u.created_at,
        "updated_at": u.updated_at,
    }


def _account_to_out(a: TradingAccount) -> dict:
    return {
        "id": str(a.id),
        "user_id": str(a.user_id),
        "account_group_id": str(a.account_group_id) if a.account_group_id else None,
        "account_number": a.account_number,
        "balance": float(a.balance or 0),
        "credit": float(a.credit or 0),
        "equity": float(a.equity or 0),
        "margin_used": float(a.margin_used or 0),
        "free_margin": float(a.free_margin or 0),
        "margin_level": float(a.margin_level or 0),
        "leverage": a.leverage,
        "currency": a.currency,
        "is_demo": a.is_demo,
        "is_active": a.is_active,
        "created_at": a.created_at,
    }



