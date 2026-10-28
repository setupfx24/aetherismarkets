"""Admin Finance Service — deposit/withdrawal listing, approval, rejection, screenshots.

Hardening (spec A1/A2/A10/A12): every lock refreshes stale rows
(``row_locks.for_update``), balance moves carry ledger idempotency keys
(``deposit:{id}``, ``withdrawal:{id}``, ``withdrawal_refund:{id}``), gateway
deposits may only be hand-approved from 'manual_review', deposit bonuses go
through the single dedup-guarded ``apply_deposit_bonus``, and user/admin text
is HTML-escaped before it reaches an email body."""
import html as _html
import logging
import uuid
from datetime import datetime
from decimal import Decimal
from pathlib import Path

from fastapi import HTTPException
from fastapi.responses import FileResponse
from sqlalchemy import select, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import User, TradingAccount, Deposit, Withdrawal, Transaction
from packages.common.src.bonus_service import apply_deposit_bonus
from packages.common.src.money_guards import assert_not_managed_pool, spendable_main_wallet
from packages.common.src.money_tx import credit_main_wallet, credit_trading_account
from packages.common.src.row_locks import for_update
from packages.common.src.notify import create_notification
from packages.common.src.email_branding import apply_email_brand
from packages.common.src.admin_schemas import DepositOut, WithdrawalOut, PaginatedResponse
from packages.common.src.path_safety import PathTraversalError, safe_join_under_base
from packages.common.src.withdrawal_limits import available_to_withdraw
from dependencies import write_audit_log

logger = logging.getLogger("admin.deposits")

# A10: deposits settled by a payment provider / the chain. An admin may only
# hand-approve one of these once it has been parked in 'manual_review' (amount
# mismatch, unverifiable sender, …) — never a 'pending' row, which is simply
# an invoice the user may not have paid.
GATEWAY_DEPOSIT_METHODS = frozenset({"oxapay", "razorpay", "wallet_connect", "nowpayments"})



def _esc(v) -> str:
    return _html.escape("" if v is None else str(v))


def _normalize_payout_ref(ref: str) -> str:
    """A11: one canonical form for payout tx hashes / references so the
    (lower(crypto_tx_hash)) unique index dedupes reliably."""
    return (ref or "").strip().lower()


# C-ADMIN-1: only proof/QR image + PDF uploads may ever be served back, and each
# with its real content type (never a generic octet-stream that a browser might
# mishandle, nor an arbitrary extension a traversal could smuggle in).
_DOWNLOAD_MEDIA_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
}


def _deposit_to_out(d: Deposit, user: User = None) -> DepositOut:
    return DepositOut(
        id=str(d.id),
        user_id=str(d.user_id),
        account_id=str(d.account_id) if d.account_id else None,
        amount=float(d.amount or 0),
        currency=d.currency or "INR",
        method=d.method,
        status=d.status,
        transaction_id=d.transaction_id,
        screenshot_url=d.screenshot_url,
        rejection_reason=d.rejection_reason,
        created_at=d.created_at,
        user_email=user.email if user else None,
        user_name=f"{user.first_name or ''} {user.last_name or ''}".strip() if user else None,
    )


def _withdrawal_to_out(w: Withdrawal, user: User = None) -> WithdrawalOut:
    return WithdrawalOut(
        id=str(w.id),
        user_id=str(w.user_id),
        account_id=str(w.account_id) if w.account_id else None,
        amount=float(w.amount or 0),
        currency=w.currency or "INR",
        method=w.method,
        status=w.status,
        bank_details=w.bank_details,
        crypto_address=w.crypto_address,
        wallet_chain_snapshot=w.wallet_chain_snapshot,
        crypto_tx_hash=w.crypto_tx_hash,
        rejection_reason=w.rejection_reason,
        created_at=w.created_at,
        approved_at=w.approved_at,
        completed_at=w.completed_at,
        user_email=user.email if user else None,
        user_name=f"{user.first_name or ''} {user.last_name or ''}".strip() if user else None,
    )



def _cpa_min_deposit() -> Decimal:
    from packages.common.src.config import get_settings
    raw = getattr(get_settings(), "IB_CPA_MIN_DEPOSIT_USD", "0") or "0"
    try:
        v = Decimal(str(raw))
    except Exception:
        return Decimal("0")
    return v if v.is_finite() and v > 0 else Decimal("0")


def _approvable_deposit_status(deposit) -> bool:
    """A10: manual methods are approvable while 'pending'; gateway methods
    ONLY once parked in 'manual_review'."""
    if (deposit.method or "") in GATEWAY_DEPOSIT_METHODS:
        return deposit.status == "manual_review"
    return deposit.status == "pending"



def _uploads_root() -> Path:
    from packages.common.src.config import get_settings
    # e.g. WALLET_UPLOAD_ROOT=/app/uploads/wallet → base /app/uploads covers
    # wallet/, qr/, deposits/, withdrawals/ … under one confinement root.
    return Path(
        get_settings().WALLET_UPLOAD_ROOT.strip() or "uploads/wallet"
    ).resolve().parent


def _safe_upload_path(stored: str) -> Path:
    """Resolve a stored upload path, confine it strictly under the uploads root
    via the shared safe_join_under_base helper, and require a served-file type.

    SECURITY (C-ADMIN-1): deposit `screenshot_url` and withdrawal QR paths can be
    client-influenced. Passing them straight to Path()/FileResponse let a crafted
    absolute or ``..`` value make the admin server read ARBITRARY files. We reduce
    the value to its components under the uploads root and re-join them one
    segment at a time (each rejected if it contains ``/``, ``\\`` or ``..``), then
    require an allow-listed image/PDF extension; anything else is 404.
    """
    uploads_root = _uploads_root()
    raw = Path(stored)
    try:
        rel = raw.resolve().relative_to(uploads_root) if raw.is_absolute() else raw
        p = safe_join_under_base(uploads_root, *rel.parts)
    except (ValueError, PathTraversalError):
        raise HTTPException(status_code=404, detail="File not found")
    if p.suffix.lower() not in _DOWNLOAD_MEDIA_TYPES:
        raise HTTPException(status_code=404, detail="File not found")
    return p


def _serve(p: Path) -> FileResponse:
    if not p.is_file():
        raise HTTPException(status_code=404, detail="File missing on server")
    media_type = _DOWNLOAD_MEDIA_TYPES.get(p.suffix.lower(), "application/octet-stream")
    return FileResponse(str(p), filename=p.name, media_type=media_type)



