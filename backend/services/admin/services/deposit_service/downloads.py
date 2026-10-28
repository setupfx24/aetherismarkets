"""Admin Deposits — screenshot/QR downloads + razorpay approval (split)."""
from ._helpers import *  # noqa: F401,F403
from ._helpers import (_esc, _normalize_payout_ref, _deposit_to_out, _withdrawal_to_out, _cpa_min_deposit, _approvable_deposit_status, _uploads_root, _safe_upload_path, _serve)  # noqa: F401


async def download_deposit_screenshot(deposit_id: uuid.UUID, db: AsyncSession):
    """Serve manual deposit proof file (same filesystem path gateway wrote)."""
    result = await db.execute(select(Deposit).where(Deposit.id == deposit_id))
    deposit = result.scalar_one_or_none()
    if not deposit or not deposit.screenshot_url:
        raise HTTPException(status_code=404, detail="Screenshot not found")
    return _serve(_safe_upload_path(deposit.screenshot_url))


async def download_withdrawal_payout_qr(withdrawal_id: uuid.UUID, db: AsyncSession):
    """User-uploaded QR / payout image for manual withdrawals."""
    result = await db.execute(select(Withdrawal).where(Withdrawal.id == withdrawal_id))
    w = result.scalar_one_or_none()
    if not w or not w.bank_details:
        raise HTTPException(status_code=404, detail="Attachment not found")
    raw = w.bank_details.get("user_payout_qr_path") if isinstance(w.bank_details, dict) else None
    if not raw:
        raise HTTPException(status_code=404, detail="No payout QR on file")
    return _serve(_safe_upload_path(str(raw)))


async def approve_with_razorpay(
    deposit_id: uuid.UUID,
    admin_id: uuid.UUID,
    ip_address: str | None,
    db: AsyncSession,
    amount_override: Decimal | None = None,  # kept for backward compatibility, ignored
) -> dict:
    """Local Banking stage-2 (auto path): admin approves the request as
    "ready for Razorpay". The actual Razorpay order is NOT created here
    — the trader enters their final amount when they tap "Pay with
    Razorpay" on the deposit row, and the order is created lazily then
    (see wallet_service.create_razorpay_order_on_deposit).

    Why deferred: admin has reviewed KYC but can't always predict what
    the user will actually want to deposit. Letting the user pick the
    amount at pay time keeps the UX flexible and means an old LB row
    with amount=0 isn't stuck.

    The deposit's payment_link gets the sentinel "razorpay:awaiting"
    so the trader UI knows to render the amount-entry + Razorpay
    launcher instead of an external URL.
    """
    _ = amount_override  # unused — see docstring
    result = await db.execute(
        for_update(select(Deposit).where(Deposit.id == deposit_id))
    )
    deposit = result.scalar_one_or_none()
    if not deposit:
        raise HTTPException(status_code=404, detail="Deposit not found")
    if deposit.method != "local_banking":
        raise HTTPException(
            status_code=400,
            detail="Razorpay auto-approval only applies to local-banking requests",
        )
    if deposit.status != "pending":
        raise HTTPException(status_code=400, detail="Deposit is not pending")

    deposit.payment_link = "razorpay:awaiting"

    await create_notification(
        db, deposit.user_id,
        title="Deposit approved — pay now",
        message=(
            "Your local banking request was approved. Open Funds, enter "
            "your amount, and pay via Razorpay."
        ),
        notif_type="deposit",
        action_url="/wallet?tab=deposit",
        commit=False,
    )

    await write_audit_log(
        db, admin_id, "approve_local_banking_with_razorpay", "deposit", deposit_id,
        old_values={"payment_link": None},
        new_values={"payment_link": "razorpay:awaiting"},
        ip_address=ip_address,
    )

    await db.commit()

    return {
        "deposit_id": str(deposit.id),
        "message": "Approved — the user can now enter an amount and pay via Razorpay.",
    }

