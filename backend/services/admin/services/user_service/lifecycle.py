"""Admin Users — ban, kill-switch, login-as, delete/restore (split)."""
from ._helpers import *  # noqa: F401,F403
from ._helpers import _assert_can_target, _redis_db0  # noqa: F401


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

