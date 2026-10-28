"""Admin Deposits — listing & payment links (split)."""
from ._helpers import *  # noqa: F401,F403
from ._helpers import (_esc, _normalize_payout_ref, _deposit_to_out, _withdrawal_to_out, _cpa_min_deposit, _approvable_deposit_status, _uploads_root, _safe_upload_path, _serve)  # noqa: F401


async def list_pending_deposits(page: int, per_page: int, db: AsyncSession,
                                user_ids: list | None = None):
    # A10: gateway deposits parked in 'manual_review' need an admin decision
    # too, so they surface in the same queue.
    query = select(Deposit).where(Deposit.status.in_(["pending", "manual_review"]))
    # White-label pool scoping (broker actors); None = unscoped.
    if user_ids is not None:
        query = query.where(Deposit.user_id.in_(user_ids))
    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    # DESC so the newest pending request lands at the top of the admin
    # queue — operators expect "what just came in" first, not the
    # oldest stuck row from the bottom of the list.
    query = query.order_by(Deposit.created_at.desc()).offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)
    deposits = result.scalars().all()

    items = []
    for d in deposits:
        user_q = await db.execute(select(User).where(User.id == d.user_id))
        user = user_q.scalar_one_or_none()
        items.append(_deposit_to_out(d, user))

    return PaginatedResponse(items=items, total=total, page=page, per_page=per_page)


async def list_pending_withdrawals(page: int, per_page: int, db: AsyncSession,
                                   user_ids: list | None = None):
    query = select(Withdrawal).where(Withdrawal.status == "pending")
    if user_ids is not None:
        query = query.where(Withdrawal.user_id.in_(user_ids))
    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    # DESC for newest-first, matching the pending-deposits order above.
    query = query.order_by(Withdrawal.created_at.desc()).offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)
    withdrawals = result.scalars().all()

    items = []
    for w in withdrawals:
        user_q = await db.execute(select(User).where(User.id == w.user_id))
        user = user_q.scalar_one_or_none()
        items.append(_withdrawal_to_out(w, user))

    return PaginatedResponse(items=items, total=total, page=page, per_page=per_page)


async def list_all_deposits(
    page: int, per_page: int, status: str | None, db: AsyncSession,
    user_id: uuid.UUID | None = None,
    user_ids: list | None = None,
):
    query = select(Deposit)
    if user_ids is not None:
        query = query.where(Deposit.user_id.in_(user_ids))
    # Optional per-user filter for the user-detail ledger page.
    if user_id is not None:
        query = query.where(Deposit.user_id == user_id)
    if status and status != "all":
        if status == "approved":
            query = query.where(Deposit.status.in_(["approved", "auto_approved"]))
        else:
            query = query.where(Deposit.status == status)
    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    query = query.order_by(Deposit.created_at.desc()).offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)
    deposits = result.scalars().all()

    items = []
    for d in deposits:
        user_q = await db.execute(select(User).where(User.id == d.user_id))
        user = user_q.scalar_one_or_none()
        items.append(_deposit_to_out(d, user))

    return PaginatedResponse(items=items, total=total, page=page, per_page=per_page)


async def list_all_withdrawals(
    page: int, per_page: int, status: str | None, db: AsyncSession,
    user_id: uuid.UUID | None = None,
    user_ids: list | None = None,
):
    query = select(Withdrawal)
    if user_ids is not None:
        query = query.where(Withdrawal.user_id.in_(user_ids))
    if user_id is not None:
        query = query.where(Withdrawal.user_id == user_id)
    if status and status != "all":
        query = query.where(Withdrawal.status == status)
    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    query = query.order_by(Withdrawal.created_at.desc()).offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)
    withdrawals = result.scalars().all()

    items = []
    for w in withdrawals:
        user_q = await db.execute(select(User).where(User.id == w.user_id))
        user = user_q.scalar_one_or_none()
        items.append(_withdrawal_to_out(w, user))

    return PaginatedResponse(items=items, total=total, page=page, per_page=per_page)


async def set_payment_link(
    deposit_id: uuid.UUID,
    payment_link: str,
    message: str | None,
    admin_id: uuid.UUID,
    ip_address: str | None,
    db: AsyncSession,
) -> dict:
    """Attach a payment URL to a pending local-banking deposit and notify
    the user (in-app + email). Deposit stays pending — admin still has to
    mark it approved once the user has paid externally."""
    link = (payment_link or "").strip()
    if not link:
        raise HTTPException(status_code=400, detail="payment_link is required")
    if not (link.startswith("http://") or link.startswith("https://") or link.startswith("upi://")):
        raise HTTPException(
            status_code=400,
            detail="payment_link must start with http://, https://, or upi://",
        )

    result = await db.execute(
        for_update(select(Deposit).where(Deposit.id == deposit_id))
    )
    deposit = result.scalar_one_or_none()
    if not deposit:
        raise HTTPException(status_code=404, detail="Deposit not found")
    if deposit.method != "local_banking":
        raise HTTPException(
            status_code=400,
            detail="Payment link can only be attached to local-banking requests",
        )
    if deposit.status != "pending":
        raise HTTPException(status_code=400, detail="Deposit is not pending")

    deposit.payment_link = link

    user_row = (
        await db.execute(select(User).where(User.id == deposit.user_id))
    ).scalar_one_or_none()

    note = message.strip() if message else ""
    notif_message = (
        f"Your local banking deposit of ${float(deposit.amount or 0):,.2f} is "
        f"ready. Tap to pay."
    )
    if note:
        notif_message = f"{notif_message} Admin note: {note}"

    await create_notification(
        db, deposit.user_id,
        title="Deposit payment link ready",
        message=notif_message,
        notif_type="deposit",
        action_url="/wallet?tab=deposit",
        commit=False,
    )

    await write_audit_log(
        db, admin_id, "set_payment_link", "deposit", deposit_id,
        old_values={"payment_link": None},
        new_values={"payment_link": link, "message": note or None},
        ip_address=ip_address,
    )

    await db.commit()

    # Fire-and-forget email so the user gets a copy even if they're not
    # actively in the app. Failure here doesn't roll back the link.
    try:
        from packages.common.src.smtp_mail import send_email, smtp_configured, fire_and_forget
        from packages.common.src.email_templates.base import render_layout
        from packages.common.src.config import get_settings as _gs
        if smtp_configured() and user_row and user_row.email:
            trader_app_url = (_gs().TRADER_APP_URL or "https://trade.swisscresta.com").rstrip("/")
            body_html = f"""
            <p>We've reviewed your deposit request and attached a payment link below.
            Click through to complete payment with your bank or card. Once you've paid,
            our team will confirm and your wallet will be credited.</p>
            {('<p><em>' + _esc(note) + '</em></p>') if note else ''}
            """
            html = render_layout(
                title="Your deposit payment link is ready",
                intro=f"Deposit request: ${float(deposit.amount or 0):,.2f}",
                body_html=body_html,
                cta_label="Open payment link",
                cta_url=link,
                footer_note=(
                    f"After paying, you can track the request at {trader_app_url}/wallet."
                ),
            )
            fire_and_forget(send_email(
                user_row.email,
                "Your SwissCresta deposit payment link",
                html,
            ))
    except Exception as e:  # pragma: no cover - email path is best-effort
        import logging
        logging.getLogger(__name__).warning("payment-link email failed: %s", e)

    return {
        "ok": True,
        "deposit_id": str(deposit.id),
        "payment_link": link,
    }



