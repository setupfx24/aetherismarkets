"""Wallet Service — Deposits, withdrawals, transfers, wallet summary.

Concurrency / lock-order rule
-----------------------------
Every balance-mutating path in this module MUST acquire row locks in
this canonical order, ascending. Locks taken out of order will deadlock
under concurrent traffic (process A waits for B's User row while B
waits for A's TradingAccount row).

    1. User                  (the higher-level row — holds main_wallet_balance)
    2. TradingAccount        (when two are involved, by ascending UUID)
    3. Deposit / Withdrawal  (the per-transaction row — innermost)

If a path only mutates a TradingAccount (e.g. give_credit), still skip
the User lock — the rule is "every lock you take, you take in this
order", not "always lock every row". Skipping is fine; reordering is not.

When in doubt, mirror
`services/admin/services/deposit_service.approve_deposit` — the
canonical reference (Deposit → User → tagged TradingAccount, all with
`with_for_update()`).

Hardening (spec A1/A2/A5, B1/B2):
  * every lock goes through ``row_locks.for_update`` / ``lock_user`` /
    ``lock_account`` so it refreshes stale identity-map copies
    (``populate_existing``);
  * gateway credits go through ``money_tx`` with a ledger idempotency key;
  * main-wallet debits are capped at ``money_guards.spendable_main_wallet``
    (balance − outstanding bonus);
  * withdrawal / transfer-out sources must be active and must not be a
    managed (PAMM/MAM) pool."""
import logging
import uuid as uuid_lib
from pathlib import Path
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    User,
    Withdrawal,
)
from packages.common.src.notify import create_notification
from packages.common.src.config import get_settings
from packages.common.src.path_safety import PathTraversalError, safe_join_under_base
from packages.common.src.email_branding import apply_email_brand
from packages.common.src.withdrawal_limits import available_to_withdraw
from packages.common.src.money_guards import assert_transfer_out_allowed, spendable_main_wallet
from packages.common.src.row_locks import lock_account, lock_user

logger = logging.getLogger("wallet_service")

from ._helpers import _wallet_upload_root, DEPOSIT_PROOF_EXT, MAX_PROOF_BYTES, METHOD_MAP


async def enforce_withdrawal_step_up(db, user_id, challenge_id) -> None:
    """D3 wiring: when WITHDRAWAL_STEP_UP_REQUIRED is on, consume a verified,
    single-use step-up challenge inside the caller's withdrawal transaction
    (it rolls back with the withdrawal if anything later fails). Lazy import
    so the wallet module never depends on the auth module at import time."""
    if not getattr(get_settings(), "WITHDRAWAL_STEP_UP_REQUIRED", False):
        return
    from ..sensitive_action_service import consume_withdrawal_step_up
    await consume_withdrawal_step_up(db, user_id, challenge_id)


async def lock_withdrawal_source(db, user_id, preference: str | None = None):
    """Lock everything a withdrawal / transfer-out needs, in canonical order,
    and validate the source (A2, B1, B2).

    Returns ``(user_row, source_kind, source_row)`` where source_kind is
    "trading" (wallet-bound account, LOCKED) or "main_wallet" (source_row is
    the locked user). Raises 404 when the user is gone, 409 for an inactive
    source or a managed (PAMM/MAM) pool."""
    user_row = await lock_user(db, user_id)
    if user_row is None:
        raise HTTPException(status_code=404, detail="User not found")
    pref = (preference or "").strip().lower() or None
    if pref == "main":
        return user_row, "main_wallet", user_row
    from ..account_service import get_wallet_account
    wallet_acc = await get_wallet_account(user_id, db)
    if wallet_acc is None:
        return user_row, "main_wallet", user_row
    account = await lock_account(db, wallet_acc.id, user_id=user_id)
    # B1/B2: active, not a managed pool, not an actively-copied sub-account.
    await assert_transfer_out_allowed(db, account)
    return user_row, "trading", account


def _withdrawable(source_kind: str, source_row, spendable_main: Decimal | None) -> Decimal:
    if source_kind == "trading":
        # C-MONEY-3 / H-MONEY-1: only funds NOT backing open positions.
        return available_to_withdraw(
            "trading",
            balance=source_row.balance,
            margin_used=source_row.margin_used,
            free_margin=source_row.free_margin,
        )
    return spendable_main if spendable_main is not None else Decimal("0")


async def assert_kyc_approved_for_withdrawal(db: AsyncSession, user_id: UUID) -> None:
    """Withdrawal-time KYC gate — the ONLY hard KYC block on the platform.

    Policy: users can register, deposit, and trade without KYC; identity is
    verified the moment money leaves the platform. Every withdrawal-creation
    path (standard, manual UPI/QR, on-chain) must call this before touching
    balances. 403 detail "KYC_REQUIRED" is a contract with the trader UI,
    which routes the user to /kyc on that exact string.
    """
    row = (
        await db.execute(select(User.kyc_status).where(User.id == user_id))
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="User not found")
    if (row or "").lower() not in ("approved", "verified"):
        raise HTTPException(status_code=403, detail="KYC_REQUIRED")


async def send_withdrawal_requested_email(
    db, withdrawal, user_row=None, method_label: str | None = None,
) -> None:
    """Fire-and-forget confirmation email when a withdrawal request is
    created. Safe to call from any withdrawal-creation path (legacy
    bank/crypto, on-chain WalletConnect, manual UPI) — handles missing
    user row, missing SMTP config, missing email gracefully.
    Includes the withdrawal request ID so support can correlate. The
    actual on-chain tx_hash isn't known at this stage; the "your
    withdrawal has been paid" email (sent on mark-paid) carries that."""
    try:
        from packages.common.src.smtp_mail import (
            send_email, smtp_configured, fire_and_forget,
        )
        from packages.common.src.email_templates import render_withdrawal_requested
        from packages.common.src.config import get_settings as _gs
        if not smtp_configured():
            return
        if user_row is None:
            user_row = (await db.execute(
                select(User).where(User.id == withdrawal.user_id)
            )).scalar_one_or_none()
        if not user_row or not user_row.email:
            return
        destination_str: str | None = None
        if withdrawal.crypto_address:
            ca = str(withdrawal.crypto_address)
            destination_str = f"{ca[:6]}…{ca[-4:]}" if len(ca) > 12 else ca
        elif withdrawal.bank_details and isinstance(withdrawal.bank_details, dict):
            acct = withdrawal.bank_details.get("account_number") or ""
            upi = withdrawal.bank_details.get("upi_id") or ""
            if acct:
                destination_str = f"Bank ****{str(acct)[-4:]}"
            elif upi:
                destination_str = f"UPI {upi}"
        await apply_email_brand(db, user_row)
        subject, html, text = render_withdrawal_requested(
            first_name=user_row.first_name,
            amount=withdrawal.amount,
            currency=withdrawal.currency or "USD",
            method=method_label or withdrawal.method or "manual",
            destination=destination_str,
            request_id=str(withdrawal.id),
            trader_app_url=(_gs().TRADER_APP_URL or "https://trade.swisscresta.com"),
        )
        fire_and_forget(send_email(user_row.email, subject, html, text=text))
    except Exception as _e:
        logger.warning("withdrawal-requested email failed: %s", _e)


async def create_withdrawal(req, user_id: UUID, db: AsyncSession) -> dict:
    from packages.common.src.settings_store import get_bool_setting
    if await get_bool_setting("maintenance_mode", False):
        raise HTTPException(status_code=503, detail="Platform is under maintenance. Withdrawals are temporarily disabled.")
    if not await get_bool_setting("allow_withdrawals", True):
        raise HTTPException(status_code=403, detail="Withdrawals are currently disabled")

    # A2: no unlocked User read before the lock — the locked rows (user, then
    # the wallet-bound source account) are taken first, with
    # populate_existing, and every check below runs on them. B1/B2: the
    # source must be active and must not be a managed pool.
    pref = getattr(req, "source", None)
    user_row, source_kind, source_row = await lock_withdrawal_source(db, user_id, pref)
    if (user_row.kyc_status or "").lower() not in ("approved", "verified"):
        raise HTTPException(status_code=403, detail="KYC_REQUIRED")

    # A5: main-wallet withdrawals may only spend balance − outstanding bonus.
    spendable = await spendable_main_wallet(db, user_row) if source_kind != "trading" else None
    available = _withdrawable(source_kind, source_row, spendable)
    if available < req.amount:
        if source_kind == "trading":
            detail = (
                f"Insufficient wallet account balance. Available: ${float(available):.2f}."
            )
        else:
            detail = (
                f"Insufficient main wallet balance. Available: ${float(available):.2f}. "
                "Transfer profit from your trading accounts to your main wallet first (Wallet page)."
            )
        raise HTTPException(status_code=400, detail=detail)

    # SECURITY — withdrawals always go to the user's linked wallet, never
    # to whatever address the frontend sent. The trader UI shows the
    # linked address read-only, but this server-side check is what
    # actually enforces the rule. If the user has no wallet linked the
    # onboarding gate should have stopped them long before this point;
    # we raise a 400 anyway as a defensive check.
    linked = (user_row.wallet_address or "").strip().lower()
    if not linked:
        raise HTTPException(
            status_code=400,
            detail="Link a wallet to your account before requesting a withdrawal.",
        )
    requested = (getattr(req, "crypto_address", None) or "").strip().lower()
    if requested and requested != linked:
        raise HTTPException(
            status_code=400,
            detail="Withdrawals can only be sent to your linked wallet.",
        )

    # D3: single-use step-up, consumed inside this transaction.
    await enforce_withdrawal_step_up(db, user_id, getattr(req, "step_up_challenge_id", None))

    withdrawal = Withdrawal(
        user_id=user_id,
        # Tag the source account when it's a wallet-bound account so the
        # admin approve flow knows where to debit. NULL means "debit
        # main_wallet_balance" (legacy path).
        account_id=source_row.id if source_kind == "trading" else None,
        amount=req.amount,
        method=METHOD_MAP.get(req.method, "bank_transfer"),
        bank_details=getattr(req, "bank_details", None),
        crypto_address=linked,  # always the linked wallet, ignore client input
        status="pending",
    )
    db.add(withdrawal)
    await db.commit()
    await db.refresh(withdrawal)

    await create_notification(
        db, user_id,
        title="Withdrawal Submitted",
        message=f"${float(req.amount):,.2f} withdrawal via {req.method} is pending approval",
        notif_type="withdrawal", action_url="/wallet",
    )
    # Ping every admin so the withdrawal queue gets attention.
    try:
        from packages.common.src.notify import notify_all_admins
        await notify_all_admins(
            db,
            title="New withdrawal request",
            message=(
                f"{user_row.email if user_row else 'A user'} requested a "
                f"${float(req.amount):,.2f} withdrawal via {req.method}."
            ),
            notif_type="withdrawal",
            action_url="/deposits",
            commit=False,
        )
    except Exception:  # pragma: no cover
        pass
    await db.commit()

    # Confirmation email — fire-and-forget so SMTP never blocks the response.
    await send_withdrawal_requested_email(
        db, withdrawal, user_row=user_row, method_label=req.method,
    )

    return {"id": str(withdrawal.id), "status": "pending", "amount": float(withdrawal.amount)}


async def create_manual_withdrawal(
    user_id: UUID,
    amount: Decimal,
    upi_id: str,
    payout_notes: str,
    file: UploadFile | None,
    db: AsyncSession,
    step_up_challenge_id: str | None = None,
) -> dict:
    from packages.common.src.settings_store import get_bool_setting
    if not await get_bool_setting("allow_withdrawals", True):
        raise HTTPException(status_code=403, detail="Withdrawals are currently disabled")

    await assert_kyc_approved_for_withdrawal(db, user_id)

    if amount <= 0:
        raise HTTPException(status_code=400, detail="Invalid amount")

    upi = (upi_id or "").strip()
    notes = (payout_notes or "").strip()
    qr_path_str: str | None = None

    if file and file.filename:
        suffix = Path(file.filename).suffix.lower()
        if suffix not in DEPOSIT_PROOF_EXT:
            raise HTTPException(status_code=400, detail="Allowed file types for QR: JPG, PNG, PDF, WEBP")
        content = await file.read()
        if len(content) > MAX_PROOF_BYTES:
            raise HTTPException(status_code=400, detail="File too large (max 10 MB)")
        try:
            user_dir = safe_join_under_base(_wallet_upload_root(), "withdrawals", str(user_id))
        except PathTraversalError:
            raise HTTPException(status_code=400, detail="Invalid upload path")
        user_dir.mkdir(parents=True, exist_ok=True)
        safe = f"payout_qr_{uuid_lib.uuid4().hex}{suffix}"
        try:
            out_path = safe_join_under_base(user_dir, safe)
        except PathTraversalError:
            raise HTTPException(status_code=400, detail="Invalid file path")
        try:
            out_path.write_bytes(content)
        except OSError as e:
            logger.exception("manual withdrawal qr write failed: %s", out_path)
            raise HTTPException(status_code=503, detail="Could not save file") from e
        qr_path_str = str(out_path.resolve())

    if not upi and not qr_path_str:
        raise HTTPException(
            status_code=400,
            detail="Provide a UPI ID and/or upload a QR code image for manual payout.",
        )

    # A2/B1/B2: lock user → wallet-bound source (validated) before any check.
    user_row, source_kind, source_row = await lock_withdrawal_source(db, user_id)
    spendable = await spendable_main_wallet(db, user_row) if source_kind != "trading" else None
    available = _withdrawable(source_kind, source_row, spendable)
    if available < amount:
        if source_kind == "trading":
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient wallet account balance. Available: ${float(available):.2f}.",
            )
        raise HTTPException(
            status_code=400,
            detail=(
                f"Insufficient main wallet balance. Available: ${float(available):.2f}. "
                "Transfer profit from trading accounts first."
            ),
        )

    # D3: single-use step-up, consumed inside this transaction.
    await enforce_withdrawal_step_up(db, user_id, step_up_challenge_id)

    bank_details: dict = {
        "manual": True,
        "upi_id": upi or None,
        "notes": notes or None,
        "user_payout_qr_path": qr_path_str,
    }

    withdrawal = Withdrawal(
        user_id=user_id,
        # Tag the source account when wallet-bound, NULL for legacy
        # main_wallet path so admin approval knows which balance to
        # debit at the time of approval.
        account_id=source_row.id if source_kind == "trading" else None,
        amount=amount,
        method="manual",
        bank_details=bank_details,
        status="pending",
    )
    db.add(withdrawal)
    await db.commit()
    await db.refresh(withdrawal)

    await create_notification(
        db, user_id,
        title="Withdrawal Submitted",
        message=f"${float(amount):,.2f} manual withdrawal pending approval",
        notif_type="withdrawal", action_url="/wallet",
    )
    # Ping every admin so the withdrawal queue gets attention. The crypto
    # withdrawal path already does this; manual was missed and admins
    # never got the bell update on UPI/QR requests.
    try:
        from packages.common.src.notify import notify_all_admins
        await notify_all_admins(
            db,
            title="New withdrawal request",
            message=(
                f"{user_row.email} requested a "
                f"${float(amount):,.2f} manual withdrawal "
                f"({'UPI' if upi else 'QR'})."
            ),
            notif_type="withdrawal",
            action_url="/deposits",
            commit=False,
        )
    except Exception:  # pragma: no cover
        pass
    await db.commit()

    # Confirmation email — same template + helper as the legacy /
    # WalletConnect paths so all three flows emit the same trigger.
    await send_withdrawal_requested_email(db, withdrawal, method_label="manual")

    return {"id": str(withdrawal.id), "status": "pending", "amount": float(withdrawal.amount)}


async def list_withdrawals(user_id: UUID, db: AsyncSession) -> dict:
    query = (
        select(Withdrawal)
        .where(Withdrawal.user_id == user_id)
        .order_by(Withdrawal.created_at.desc())
    )
    result = await db.execute(query)
    withdrawals = result.scalars().all()
    return {
        "items": [
            {
                "id": str(w.id),
                "created_at": w.created_at.isoformat() if w.created_at else None,
                "type": "withdrawal",
                "method": w.method or "bank",
                "amount": float(w.amount or 0),
                "status": w.status or "pending",
                "currency": "USD",
            }
            for w in withdrawals
        ]
    }

