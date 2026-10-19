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


async def list_users(
    page: int, per_page: int, search: str | None,
    status_filter: str | None, kyc_filter: str | None,
    group_id: str | None, db: AsyncSession,
    user_ids: list | None = None,
) -> dict:
    # Real-trader filter — kept IN SYNC with dashboard_service.total_users
    # so the dashboard tile and this page header never disagree. Exclude
    # every staff / white-label role, exclude the shared demo user, require
    # email-verified signups, and exclude soft-deleted rows (migration
    # 0083). Deleted users live on their own /users/deleted page.
    query = select(User).where(
        User.role.notin_(["admin", "super_admin", "employee", "manager", "support", "broker"]),
        User.is_demo == False,  # noqa: E712 — SQLAlchemy needs literal False
        User.email_verified.is_(True),
        User.deleted_at.is_(None),
    )

    # White-label pool scoping: a broker actor passes the explicit id list
    # of their own pool; None = platform admin, unscoped.
    if user_ids is not None:
        query = query.where(User.id.in_(user_ids))

    if search:
        term = f"%{search}%"
        query = query.where(
            or_(
                User.email.ilike(term),
                User.first_name.ilike(term),
                User.last_name.ilike(term),
                User.phone.ilike(term),
            )
        )
    if status_filter:
        # Sentinel: 'kill_switch' isn't a real users.status value — it's the
        # state where trading_blocked_until is set to a far-future date by the
        # Kill Switch admin action. Translate it to the correct column filter.
        if status_filter == "kill_switch":
            far_cutoff = datetime.utcnow() + timedelta(days=365)
            query = query.where(User.trading_blocked_until > far_cutoff)
        else:
            query = query.where(User.status == status_filter)
    if kyc_filter:
        query = query.where(User.kyc_status == kyc_filter)

    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    query = query.order_by(User.created_at.desc()).offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)
    users = result.scalars().all()

    user_ids = [u.id for u in users]
    balance_map: dict = {}
    if user_ids:
        acc_q = await db.execute(
            select(
                TradingAccount.user_id,
                func.coalesce(func.sum(TradingAccount.balance), 0).label("total_balance"),
                func.coalesce(func.sum(TradingAccount.equity), 0).label("total_equity"),
            )
            .where(
                TradingAccount.user_id.in_(user_ids),
                TradingAccount.is_demo.is_(False),
            )
            .group_by(TradingAccount.user_id)
        )
        for row in acc_q.all():
            balance_map[row[0]] = {"balance": float(row[1]), "equity": float(row[2])}

    # Presence: one MGET for the visible page. Any non-null value at
    # presence:user:<id> means the user has hit an authenticated endpoint
    # in the last 120 seconds. Failures here just mean the column shows
    # "offline" for everyone — never breaks the list itself.
    online_ids: set[uuid.UUID] = set()
    if user_ids:
        try:
            keys = [f"presence:user:{uid}" for uid in user_ids]
            vals = await _redis_db0.mget(keys)
            for uid, v in zip(user_ids, vals):
                if v:
                    online_ids.add(uid)
        except Exception as e:
            _presence_logger.debug("presence MGET failed: %s", e)

    user_list = []
    for u in users:
        name = " ".join(filter(None, [u.first_name, u.last_name])) or u.email.split("@")[0]
        bals = balance_map.get(u.id, {"balance": 0.0, "equity": 0.0})
        main_wallet = float(u.main_wallet_balance or 0)
        # Balance/equity columns include the main wallet alongside trading accounts
        # so admins see the user's total funds at a glance.
        user_list.append({
            "id": str(u.id),
            "name": name,
            "email": u.email,
            "main_wallet_balance": main_wallet,
            "trading_balance": bals["balance"],
            "trading_equity": bals["equity"],
            "balance": bals["balance"] + main_wallet,
            "equity": bals["equity"] + main_wallet,
            "group": u.role or "user",
            "kyc_status": u.kyc_status or "pending",
            "status": u.status or "active",
            "is_online": u.id in online_ids,
        })

    pages = max(1, (total + per_page - 1) // per_page)
    return {
        "users": user_list,
        "total": total,
        "page": page,
        "pages": pages,
    }


async def get_user_detail(user_id: uuid.UUID, db: AsyncSession):
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    accounts_q = await db.execute(
        select(TradingAccount).where(
            TradingAccount.user_id == user_id,
            TradingAccount.is_demo.is_(False),
        )
    )
    accounts = accounts_q.scalars().all()

    dep_q = await db.execute(
        select(func.coalesce(func.sum(Deposit.amount), 0)).where(
            Deposit.user_id == user_id,
            Deposit.status.in_(["approved", "auto_approved"]),
        )
    )
    total_deposit = float(dep_q.scalar() or 0)

    wd_q = await db.execute(
        select(func.coalesce(func.sum(Withdrawal.amount), 0)).where(
            Withdrawal.user_id == user_id,
            Withdrawal.status.in_(["approved", "completed"]),
        )
    )
    total_withdrawal = float(wd_q.scalar() or 0)

    account_ids = [a.id for a in accounts]
    total_trades = 0
    open_positions = 0
    if account_ids:
        trades_q = await db.execute(
            select(func.count(Order.id)).where(Order.account_id.in_(account_ids))
        )
        total_trades = trades_q.scalar() or 0

        pos_q = await db.execute(
            select(func.count(Position.id)).where(
                Position.account_id.in_(account_ids),
                Position.status == PositionStatus.OPEN.value,
            )
        )
        open_positions = pos_q.scalar() or 0

    return UserDetailOut(
        user=UserOut(**_user_to_out(user)),
        accounts=[TradingAccountOut(**_account_to_out(a)) for a in accounts],
        total_deposit=total_deposit,
        total_withdrawal=total_withdrawal,
        total_trades=total_trades,
        open_positions=open_positions,
    )


async def add_fund(
    user_id: uuid.UUID, body: FundRequest,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Add funds to user's MAIN WALLET. User must transfer to trading account manually."""
    from packages.common.src.notify import create_notification

    amt = Decimal(str(body.amount))

    user_result = await db.execute(
        select(User).where(User.id == user_id).with_for_update()
        .execution_options(populate_existing=True)
    )
    user_row = user_result.scalar_one_or_none()
    if not user_row:
        raise HTTPException(status_code=404, detail="User not found")
    await _assert_can_target(db, admin_id, user_row)  # H-ADMIN-2

    old_balance = user_row.main_wallet_balance or Decimal("0")
    user_row.main_wallet_balance = old_balance + amt

    txn = Transaction(
        user_id=user_id,
        account_id=None,  # Main wallet — no trading account
        type="adjustment",
        amount=amt,
        balance_after=user_row.main_wallet_balance,
        description=body.description or "Admin fund addition to main wallet",
        created_by=admin_id,
    )
    db.add(txn)

    # Record it as a deposit too. Every deposit figure in the platform reads
    # the deposits table — the dashboard's Deposits Today and revenue chart,
    # the analytics totals, the user's total_deposit on their detail page, and
    # the trader's own deposit total. Admin-credited funds wrote ONLY a
    # Transaction, so money that had genuinely entered the platform was
    # missing from all five, and a day of nothing but admin credits reported
    # Deposits Today: 0.
    #
    # method='admin' keeps it distinguishable from money a client actually
    # sent, so reporting can separate the two whenever it needs to. Approved
    # on the spot because the balance has already moved — there is nothing
    # left to review.
    now = datetime.utcnow()
    db.add(Deposit(
        user_id=user_id,
        account_id=None,
        amount=amt,
        method="admin",
        status="approved",
        approved_by=admin_id,
        approved_at=now,
    ))

    await write_audit_log(
        db, admin_id, "add_fund", "user", user_id,
        old_values={"main_wallet_balance": old_balance},
        new_values={"main_wallet_balance": user_row.main_wallet_balance, "amount_added": amt},
        ip_address=ip_address,
    )
    await create_notification(
        db,
        user_id,
        title="Funds Added",
        message=(
            f"${amt:,.2f} has been added to your main wallet. "
            "You can now transfer it to your trading account from the Wallet page."
        ),
        notif_type="deposit",
        action_url="/wallet",
        commit=False,
    )
    await db.commit()
    return {
        "message": "Fund added to main wallet successfully",
        "new_main_wallet_balance": float(user_row.main_wallet_balance),
    }


async def deduct_fund(
    user_id: uuid.UUID, body: FundRequest,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Deduct funds. `body.source` controls where the deduction comes from:
       - "main_wallet":    deduct only from the user's main wallet (error if short).
       - "trading_account": deduct only from body.account_id (error if short).
       - None (legacy):    try main wallet first, fall back to body.account_id."""
    amt = Decimal(str(body.amount))
    source = (getattr(body, "source", None) or "").strip().lower() or None

    # Load user (locked to prevent concurrent debits racing each other)
    user_result = await db.execute(
        select(User).where(User.id == user_id).with_for_update()
        .execution_options(populate_existing=True)
    )
    user_row = user_result.scalar_one_or_none()
    if not user_row:
        raise HTTPException(status_code=404, detail="User not found")
    await _assert_can_target(db, admin_id, user_row)  # H-ADMIN-2

    main_bal = user_row.main_wallet_balance or Decimal("0")

    # Explicit trading-account source skips the main-wallet branch entirely.
    if source == "trading_account":
        if not getattr(body, "account_id", None):
            raise HTTPException(status_code=400, detail="account_id is required when source=trading_account")
        # Jump straight to the trading-account deduction block below.
        main_bal_check = Decimal("-1")  # force skip main-wallet branch
    elif source == "main_wallet":
        # Never fall back — error if main wallet is insufficient.
        if main_bal < amt:
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient main wallet balance (${float(main_bal):.2f}).",
            )
        main_bal_check = main_bal
    else:
        main_bal_check = main_bal

    if source != "trading_account" and main_bal_check >= amt:
        # Deduct from main wallet
        user_row.main_wallet_balance = main_bal - amt
        txn = Transaction(
            user_id=user_id,
            account_id=None,
            type="adjustment",
            amount=-amt,
            balance_after=user_row.main_wallet_balance,
            description=body.description or "Admin fund deduction from main wallet",
            created_by=admin_id,
        )
        db.add(txn)
        # Mirror of add_fund: an admin debit is money leaving, so it belongs in
        # withdrawals. Recording only the credit side would inflate every net
        # figure on the platform — deposits would rise on admin action while
        # admin debits stayed invisible.
        db.add(Withdrawal(
            user_id=user_id,
            account_id=None,
            amount=amt,
            method="admin",
            status="completed",
            approved_by=admin_id,
            approved_at=datetime.utcnow(),
        ))
        await write_audit_log(
            db, admin_id, "deduct_fund", "user", user_id,
            old_values={"main_wallet_balance": main_bal},
            new_values={"main_wallet_balance": user_row.main_wallet_balance, "amount_deducted": amt},
            ip_address=ip_address,
        )
        await db.commit()
        return {
            "message": "Fund deducted from main wallet successfully",
            "new_main_wallet_balance": float(user_row.main_wallet_balance),
        }

    # Fallback: deduct from trading account if account_id is provided
    if not getattr(body, "account_id", None):
        raise HTTPException(
            status_code=400,
            detail=f"Insufficient main wallet balance (${float(main_bal):.2f}). Provide a trading account ID to deduct from trading account.",
        )

    # Lock the trading account BEFORE the balance check. Without the
    # lock two concurrent deduct_fund() calls both read the same
    # `account.balance`, both pass the sufficiency check, and both
    # subtract — losing one of the two deductions (effectively a free
    # admin debit for the user). Lock order: User (above) → TradingAccount.
    account_result = await db.execute(
        select(TradingAccount).where(
            TradingAccount.id == uuid.UUID(body.account_id),
            TradingAccount.user_id == user_id,
        ).with_for_update().execution_options(populate_existing=True)
    )
    account = account_result.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Trading account not found")

    old_balance = account.balance or Decimal("0")
    if old_balance < amt:
        raise HTTPException(
            status_code=400,
            detail=f"Insufficient balance in both main wallet (${float(main_bal):.2f}) and trading account (${float(old_balance):.2f})",
        )

    account.balance = old_balance - amt
    account.equity = account.balance + (account.credit or Decimal("0"))
    account.free_margin = account.equity - (account.margin_used or Decimal("0"))

    txn = Transaction(
        user_id=user_id,
        account_id=account.id,
        type="adjustment",
        amount=-amt,
        balance_after=account.balance,
        description=body.description or "Admin fund deduction from trading account",
        created_by=admin_id,
    )
    db.add(txn)
    # Mirror of add_fund: an admin debit is money leaving, so it belongs in
    # withdrawals. Recording only the credit side would inflate every net
    # figure on the platform — deposits would rise on admin action while
    # admin debits stayed invisible.
    db.add(Withdrawal(
        user_id=user_id,
        account_id=account.id,
        amount=amt,
        method="admin",
        status="completed",
        approved_by=admin_id,
        approved_at=datetime.utcnow(),
    ))
    await write_audit_log(
        db, admin_id, "deduct_fund", "trading_account", account.id,
        old_values={"balance": old_balance},
        new_values={"balance": account.balance, "amount_deducted": amt},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Fund deducted from trading account successfully", "new_balance": float(account.balance)}


async def give_credit(
    user_id: uuid.UUID, body: CreditRequest,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    # Lock the account row — concurrent give_credit() calls on the same
    # account both read `account.credit=0`, both compute `0 + amount`,
    # both write the same final value. Without the lock the second
    # admin's credit silently vanishes.
    account_result = await db.execute(
        select(TradingAccount).where(
            TradingAccount.id == uuid.UUID(body.account_id),
            TradingAccount.user_id == user_id,
        ).with_for_update().execution_options(populate_existing=True)
    )
    account = account_result.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Trading account not found")
    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    await _assert_can_target(db, admin_id, target)  # H-ADMIN-2

    amt = Decimal(str(body.amount))
    old_credit = Decimal(str(account.credit or 0))
    account.credit = old_credit + amt
    account.equity = (account.balance or Decimal("0")) + account.credit

    txn = Transaction(
        user_id=user_id,
        account_id=account.id,
        type="credit",
        amount=amt,
        balance_after=account.balance,
        description=body.description or "Admin credit addition",
        created_by=admin_id,
    )
    db.add(txn)

    await write_audit_log(
        db, admin_id, "give_credit", "trading_account", account.id,
        old_values={"credit": old_credit},
        new_values={"credit": account.credit, "amount": amt},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Credit added successfully", "new_credit": float(account.credit)}


async def take_credit(
    user_id: uuid.UUID, body: CreditRequest,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    # Lock — same reasoning as give_credit, plus the sufficiency check
    # must be inside the lock or two concurrent takers can both pass
    # `old_credit < amt` and double-debit.
    account_result = await db.execute(
        select(TradingAccount).where(
            TradingAccount.id == uuid.UUID(body.account_id),
            TradingAccount.user_id == user_id,
        ).with_for_update().execution_options(populate_existing=True)
    )
    account = account_result.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Trading account not found")
    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    await _assert_can_target(db, admin_id, target)  # H-ADMIN-2

    amt = Decimal(str(body.amount))
    old_credit = Decimal(str(account.credit or 0))
    if old_credit < amt:
        raise HTTPException(status_code=400, detail="Insufficient credit")

    account.credit = old_credit - amt
    account.equity = (account.balance or Decimal("0")) + account.credit

    txn = Transaction(
        user_id=user_id,
        account_id=account.id,
        type="credit",
        amount=-amt,
        balance_after=account.balance,
        description=body.description or "Admin credit removal",
        created_by=admin_id,
    )
    db.add(txn)

    await write_audit_log(
        db, admin_id, "take_credit", "trading_account", account.id,
        old_values={"credit": old_credit},
        new_values={"credit": account.credit, "amount_removed": amt},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Credit removed successfully", "new_credit": float(account.credit)}


async def ban_user(
    user_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await _assert_can_target(db, admin_id, user)  # H-ADMIN-2

    old_status = user.status
    user.status = "banned"

    await write_audit_log(
        db, admin_id, "ban_user", "user", user_id,
        old_values={"status": old_status},
        new_values={"status": "banned"},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "User banned successfully"}


async def unban_user(
    user_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await _assert_can_target(db, admin_id, user)  # H-ADMIN-2

    old_status = user.status
    user.status = "active"

    await write_audit_log(
        db, admin_id, "unban_user", "user", user_id,
        old_values={"status": old_status},
        new_values={"status": "active"},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "User unbanned successfully"}


async def block_trading(
    user_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await _assert_can_target(db, admin_id, user)  # H-ADMIN-2

    far_future = datetime.utcnow() + timedelta(days=36500)
    user.trading_blocked_until = far_future

    await write_audit_log(
        db, admin_id, "block_trading", "user", user_id,
        new_values={"trading_blocked_until": far_future.isoformat()},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Trading blocked successfully"}


async def kill_switch(
    user_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await _assert_can_target(db, admin_id, user)  # H-ADMIN-2

    accounts_q = await db.execute(
        select(TradingAccount).where(TradingAccount.user_id == user_id)
    )
    accounts = accounts_q.scalars().all()
    account_ids = [a.id for a in accounts]

    closed_count = 0
    if account_ids:
        positions_q = await db.execute(
            select(Position).where(
                Position.account_id.in_(account_ids),
                Position.status == PositionStatus.OPEN.value,
            )
        )
        positions = positions_q.scalars().all()
        for pos in positions:
            pos.status = PositionStatus.CLOSED.value
            pos.close_price = pos.open_price
            pos.closed_at = datetime.utcnow()
            pos.profit = Decimal("0")
            pos.is_admin_modified = True
            closed_count += 1

    far_future = datetime.utcnow() + timedelta(days=36500)
    user.trading_blocked_until = far_future

    await write_audit_log(
        db, admin_id, "kill_switch", "user", user_id,
        new_values={"positions_closed": closed_count, "trading_blocked": True},
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": f"Kill switch activated. {closed_count} positions closed. Trading disabled."}


async def login_as_user(
    user_id: uuid.UUID, admin_id: uuid.UUID, admin_role: str,
    ip_address: str | None, db: AsyncSession,
) -> dict:
    """Issue a single-use, short-TTL redemption code instead of returning
    the impersonation JWT directly.

    Why: the previous flow returned the JWT in JSON and the admin UI then
    placed it in `?token=` on a cross-origin URL — the token leaked to
    browser history, server logs, and Referer headers. Now:

      1. We mint the actual JWT here but stash it in Redis keyed by a
         32-char hex code with a 60-second TTL.
      2. We return only the code (+ a `redirect_url`).
      3. The admin UI opens the trader at `/auth/impersonate?code=X`.
      4. The trader bootstrap endpoint atomically GETDEL's the code from
         Redis, sets HttpOnly cookies, and discards everything.

    Result: the JWT is never visible in any URL. The code is harmless
    after first use (deleted) and after 60 s (expired).
    """
    import secrets
    import json

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await _assert_can_target(db, admin_id, user)  # H-ADMIN-2

    # Phase 3 (impersonation scope): a broker actor may only impersonate a user
    # in their own pool. Platform admins pass through. Load the actor row and
    # enforce broker scope before minting an impersonation token.
    actor = (await db.execute(select(User).where(User.id == admin_id))).scalar_one_or_none()
    if actor is not None:
        await assert_broker_scope(actor, user_id, db)

    # Privilege guard (audit H5). Even if a non-super-admin somehow holds
    # the `users.impersonate` permission (via Employee.extra_permissions
    # or a future role-table edit), they MUST NOT be able to impersonate
    # a higher-privileged account — that would mint a super_admin JWT
    # and trivially escalate. Only super_admin can impersonate other
    # staff accounts.
    if user.role in ("admin", "super_admin", "employee", "manager", "support"):
        if admin_role != "super_admin":
            raise HTTPException(
                status_code=403,
                detail="Only super_admin can impersonate staff accounts.",
            )

    # Hand-off token only: it is redeemed once (via the 60 s single-use code
    # below) for a short, refresh-less, restricted session. It is never a
    # bearer credential itself, so it lives 120 s, not 2 h.
    now = datetime.now(timezone.utc)
    payload = {
        "sub": str(user.id),
        "email": user.email,
        "role": user.role,
        "type": "user",
        "typ": "impersonation",
        "impersonated_by": str(admin_id),
        "exp": now + timedelta(seconds=120),
        "iat": now,
    }
    # Sign with the gateway's JWT_SECRET so /auth/impersonate/redeem (which
    # uses decode_token → settings.JWT_SECRET) accepts the token.
    token = jwt.encode(payload, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)

    code = secrets.token_hex(16)  # 32-char hex, ~128 bits of entropy
    payload_json = json.dumps({
        "access_token": token,
        "user_email": user.email,
        "user_id": str(user.id),
        "admin_id": str(admin_id),
    })
    # SETEX with 60-second TTL. Single-use enforcement happens on the
    # gateway side via GETDEL when the trader bootstrap consumes it.
    await _redis_db0.setex(f"impersonation:{code}", 60, payload_json)

    await write_audit_log(
        db, admin_id, "login_as_user", "user", user_id,
        new_values={"impersonated_user_email": user.email},
        ip_address=ip_address,
    )
    await db.commit()

    return {
        "code": code,
        "user_email": user.email,
        "expires_in": 60,
    }


async def delete_user(
    user_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """SOFT-delete: stamp deleted_at = now() and revoke live sessions.

    Row + all related history stays in the database. The user is hidden
    from the Users page, dropped from the Dashboard total, and refused on
    login. Restorable from the Deleted Users admin page.

    For the old nuclear path (purge every row) call permanent_delete_user()
    — only exposed to super_admin.
    """
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await _assert_can_target(db, admin_id, user)

    if user.role in ("super_admin",):
        raise HTTPException(status_code=403, detail="Cannot delete super_admin user")
    if user.id == admin_id:
        raise HTTPException(status_code=400, detail="Cannot delete your own account")
    if user.deleted_at is not None:
        raise HTTPException(status_code=400, detail="User is already deleted")

    user_email = user.email
    user.deleted_at = datetime.utcnow()

    # Kill live sessions so the user is logged out instantly.
    await db.execute(sql_delete(UserSession).where(UserSession.user_id == user_id))
    await db.execute(sql_delete(UserRefreshToken).where(UserRefreshToken.user_id == user_id))

    await write_audit_log(
        db, admin_id, "delete_user", "user", user_id,
        new_values={"email": user_email, "mode": "soft"},
        ip_address=ip_address,
    )
    await db.commit()

    return {"message": f"User {user_email} deleted (restorable from Deleted Users page)"}


async def restore_user(
    user_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Clear deleted_at so the user is active again. Opposite of delete_user()."""
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await _assert_can_target(db, admin_id, user)

    if user.deleted_at is None:
        raise HTTPException(status_code=400, detail="User is not deleted")

    user_email = user.email
    user.deleted_at = None

    await write_audit_log(
        db, admin_id, "restore_user", "user", user_id,
        new_values={"email": user_email},
        ip_address=ip_address,
    )
    await db.commit()

    return {"message": f"User {user_email} restored"}


async def list_deleted_users(
    page: int, per_page: int, search: str | None, db: AsyncSession,
) -> dict:
    """The Deleted Users admin page. Shows ONLY soft-deleted rows."""
    query = select(User).where(User.deleted_at.is_not(None))
    if search:
        term = f"%{search}%"
        query = query.where(
            or_(
                User.email.ilike(term),
                User.first_name.ilike(term),
                User.last_name.ilike(term),
                User.phone.ilike(term),
            )
        )

    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    query = query.order_by(User.deleted_at.desc()).offset((page - 1) * per_page).limit(per_page)
    users = (await db.execute(query)).scalars().all()

    items = [
        {
            "id": str(u.id),
            "email": u.email,
            "name": f"{u.first_name or ''} {u.last_name or ''}".strip() or "—",
            "phone": u.phone,
            "role": u.role,
            "deleted_at": u.deleted_at.isoformat() if u.deleted_at else None,
            "created_at": u.created_at.isoformat() if u.created_at else None,
        }
        for u in users
    ]
    return {"items": items, "total": total, "page": page, "per_page": per_page}


async def permanent_delete_user(
    user_id: uuid.UUID, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Permanently delete a user and all their data — the old nuclear path.

    Order matters: child rows first, then NULL out admin-reference FKs on
    OTHER users' rows (reviewed_by, approved_by, etc.), then the user row
    itself. super_admin roles cannot be deleted from this endpoint.

    Only reachable from the Deleted Users admin page (the user must be
    soft-deleted first). This gives operators a two-step confirmation
    before anything is permanently lost.
    """
    from sqlalchemy import update

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    await _assert_can_target(db, admin_id, user)

    if user.role in ("super_admin",):
        raise HTTPException(status_code=403, detail="Cannot delete super_admin user")
    if user.id == admin_id:
        raise HTTPException(status_code=400, detail="Cannot delete your own account")
    if user.deleted_at is None:
        raise HTTPException(
            status_code=400,
            detail="User must be soft-deleted first (hit Delete, then Permanently Delete)",
        )

    user_email = user.email

    acc_ids_q = await db.execute(select(TradingAccount.id).where(TradingAccount.user_id == user_id))
    acc_ids = [row[0] for row in acc_ids_q.all()]

    master_ids_q = await db.execute(select(MasterAccount.id).where(MasterAccount.user_id == user_id))
    master_ids = [row[0] for row in master_ids_q.all()]

    # ── 1. CopyTrade rows referencing positions owned by THIS user ──
    # Positions on this user's accounts may be referenced by other users' CopyTrade
    # rows (via master_position_id or investor_position_id). Clear them first or
    # deleting positions later will fail on FK.
    if acc_ids:
        pos_ids_q = await db.execute(select(Position.id).where(Position.account_id.in_(acc_ids)))
        pos_ids = [row[0] for row in pos_ids_q.all()]
        if pos_ids:
            await db.execute(
                sql_delete(CopyTrade).where(
                    or_(
                        CopyTrade.master_position_id.in_(pos_ids),
                        CopyTrade.investor_position_id.in_(pos_ids),
                    )
                )
            )

    # ── 2. InvestorAllocation + CopyTrade cleanup ──
    alloc_filters = [InvestorAllocation.investor_user_id == user_id]
    if master_ids:
        alloc_filters.append(InvestorAllocation.master_id.in_(master_ids))
    alloc_ids_q = await db.execute(select(InvestorAllocation.id).where(or_(*alloc_filters)))
    alloc_ids = [row[0] for row in alloc_ids_q.all()]

    if alloc_ids:
        await db.execute(sql_delete(CopyTrade).where(CopyTrade.investor_allocation_id.in_(alloc_ids)))
        await db.execute(sql_delete(InvestorAllocation).where(InvestorAllocation.id.in_(alloc_ids)))

    # ── 3. MasterAccount rows owned by user ──
    if master_ids:
        await db.execute(sql_delete(MasterAccount).where(MasterAccount.id.in_(master_ids)))

    # ── 4. Positions, Orders, TradeHistory on user's trading accounts ──
    if acc_ids:
        # IBCommission.source_trade_id -> orders.id
        ord_ids_q = await db.execute(select(Order.id).where(Order.account_id.in_(acc_ids)))
        ord_ids = [row[0] for row in ord_ids_q.all()]
        if ord_ids:
            await db.execute(sql_delete(IBCommission).where(IBCommission.source_trade_id.in_(ord_ids)))

        await db.execute(sql_delete(TradeHistory).where(TradeHistory.account_id.in_(acc_ids)))
        # Position.order_id -> orders.id; null before deleting orders
        await db.execute(update(Position).where(Position.account_id.in_(acc_ids)).values(order_id=None))
        await db.execute(sql_delete(Position).where(Position.account_id.in_(acc_ids)))
        await db.execute(sql_delete(Order).where(Order.account_id.in_(acc_ids)))

    # ── 5. Money rows (Deposits, Withdrawals, Transactions, UserBonus) ──
    await db.execute(sql_delete(UserBonus).where(UserBonus.user_id == user_id))
    await db.execute(sql_delete(Deposit).where(Deposit.user_id == user_id))
    await db.execute(sql_delete(Withdrawal).where(Withdrawal.user_id == user_id))
    await db.execute(sql_delete(Transaction).where(Transaction.user_id == user_id))

    # ── 6. Trading accounts ──
    if acc_ids:
        await db.execute(sql_delete(TradingAccount).where(TradingAccount.id.in_(acc_ids)))

    # ── 7. IB system: commissions, referrals, profile ──
    ib_ids_q = await db.execute(select(IBProfile.id).where(IBProfile.user_id == user_id))
    ib_ids = [row[0] for row in ib_ids_q.all()]
    if ib_ids:
        await db.execute(sql_delete(IBCommission).where(IBCommission.ib_id.in_(ib_ids)))
    await db.execute(sql_delete(IBCommission).where(IBCommission.source_user_id == user_id))
    await db.execute(
        sql_delete(Referral).where(
            or_(Referral.referrer_id == user_id, Referral.referred_id == user_id)
        )
    )
    if ib_ids:
        await db.execute(
            update(IBProfile).where(IBProfile.parent_ib_id.in_(ib_ids)).values(parent_ib_id=None)
        )
        await db.execute(sql_delete(IBProfile).where(IBProfile.id.in_(ib_ids)))
    await db.execute(sql_delete(IBApplication).where(IBApplication.user_id == user_id))

    # ── 8. Misc user rows ──
    await db.execute(sql_delete(Notification).where(Notification.user_id == user_id))
    await db.execute(sql_delete(UserSession).where(UserSession.user_id == user_id))
    await db.execute(sql_delete(UserRefreshToken).where(UserRefreshToken.user_id == user_id))
    await db.execute(sql_delete(UserAuditLog).where(UserAuditLog.user_id == user_id))
    await db.execute(sql_delete(PasswordResetToken).where(PasswordResetToken.user_id == user_id))
    await db.execute(sql_delete(KYCDocument).where(KYCDocument.user_id == user_id))
    # TicketMessage.ticket_id has ON DELETE CASCADE, so deleting SupportTicket cleans them
    await db.execute(sql_delete(SupportTicket).where(SupportTicket.user_id == user_id))
    await db.execute(sql_delete(Employee).where(Employee.user_id == user_id))
    await db.execute(sql_delete(ChargeConfig).where(ChargeConfig.user_id == user_id))

    # ── 9. NULL out admin-reference FKs on rows we DON'T own ──
    # If this user ever reviewed/approved/created something on another user's record,
    # those references would block the user row deletion. Set them to NULL.
    await db.execute(update(KYCDocument).where(KYCDocument.reviewed_by == user_id).values(reviewed_by=None))
    await db.execute(update(Deposit).where(Deposit.approved_by == user_id).values(approved_by=None))
    await db.execute(update(Withdrawal).where(Withdrawal.approved_by == user_id).values(approved_by=None))
    await db.execute(update(Transaction).where(Transaction.created_by == user_id).values(created_by=None))
    await db.execute(update(Order).where(Order.admin_created_by == user_id).values(admin_created_by=None))
    await db.execute(update(SupportTicket).where(SupportTicket.assigned_to == user_id).values(assigned_to=None))
    await db.execute(update(TicketMessage).where(TicketMessage.sender_id == user_id).values(sender_id=None))
    await db.execute(update(IBApplication).where(IBApplication.approved_by == user_id).values(approved_by=None))
    await db.execute(update(IBProfile).where(IBProfile.rejected_by == user_id).values(rejected_by=None))
    await db.execute(update(InstrumentConfig).where(InstrumentConfig.updated_by == user_id).values(updated_by=None))
    await db.execute(update(InstrumentConfigAudit).where(InstrumentConfigAudit.changed_by == user_id).values(changed_by=None))
    await db.execute(update(SystemSetting).where(SystemSetting.updated_by == user_id).values(updated_by=None))
    await db.execute(update(AuditLog).where(AuditLog.admin_id == user_id).values(admin_id=None))

    # ── 10. Finally the user row ──
    await db.execute(sql_delete(User).where(User.id == user_id))

    await write_audit_log(
        db, admin_id, "permanent_delete_user", "user", user_id,
        new_values={"email": user_email, "mode": "permanent"},
        ip_address=ip_address,
    )
    await db.commit()

    return {"message": f"User {user_email} permanently deleted"}
