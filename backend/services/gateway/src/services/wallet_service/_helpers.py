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
from pathlib import Path
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    TradingAccount,
)
from packages.common.src.config import get_settings
from packages.common.src.path_safety import PathTraversalError, safe_join_under_base

logger = logging.getLogger("wallet_service")

DEPOSIT_PROOF_EXT = {".jpg", ".jpeg", ".png", ".pdf", ".webp"}
MAX_PROOF_BYTES = 10 * 1024 * 1024
METHOD_MAP = {
    "bank": "bank_transfer",
    "bank_transfer": "bank_transfer",
    "upi": "upi",
    "qr": "qr",
    "crypto": "crypto_btc",
    "crypto_btc": "crypto_btc",
    "crypto_eth": "crypto_eth",
    "crypto_usdt": "crypto_usdt",
    "metamask": "metamask",
    "card": "bank_transfer",
    "oxapay": "oxapay",
    "razorpay": "razorpay",
    "manual": "manual",
}
GATEWAY_DEPOSIT_METHODS = frozenset({"oxapay", "razorpay", "wallet_connect", "nowpayments"})
GENERIC_DEPOSIT_METHODS = frozenset(k for k in METHOD_MAP if k != "razorpay")
OXAPAY_MAX_OVERPAY_MULTIPLE = Decimal("3")
_CREDITED_DEPOSIT_STATUSES = ("auto_approved", "approved")


def _safe_stored_upload(stored: str | None) -> str | None:
    """C-ADMIN-1 (write-time): only persist a screenshot/proof path we can
    confine to the uploads tree. The generic create_deposit accepts a
    client-supplied screenshot_url; a crafted absolute or ``..`` value would
    later be handed to the admin download endpoint. Drop anything we can't
    confine (server-written upload paths always pass)."""
    if not stored:
        return None
    raw = get_settings().WALLET_UPLOAD_ROOT.strip() or "uploads/wallet"
    base = Path(raw)
    if not base.is_absolute():
        base = Path.cwd() / base
    base = base.resolve().parent
    try:
        p = Path(stored)
        rel = p.resolve().relative_to(base) if p.is_absolute() else Path(stored)
        safe_join_under_base(base, *rel.parts)
    except (ValueError, PathTraversalError):
        return None
    return stored


def _wallet_upload_root() -> Path:
    raw = get_settings().WALLET_UPLOAD_ROOT.strip() or "uploads/wallet"
    p = Path(raw)
    if not p.is_absolute():
        p = Path.cwd() / p
    try:
        p.mkdir(parents=True, exist_ok=True)
    except OSError as e:
        logger.error("Wallet upload dir not writable: %s — %s", p, e)
        raise HTTPException(
            status_code=503,
            detail="File upload is temporarily unavailable. Please contact support.",
        ) from e
    return p


async def _get_user_account_ids(user_id, db: AsyncSession) -> list[UUID]:
    result = await db.execute(
        select(TradingAccount.id).where(TradingAccount.user_id == user_id)
    )
    return [row[0] for row in result.all()]


async def _get_live_account_ids(user_id, db: AsyncSession) -> list[UUID]:
    result = await db.execute(
        select(TradingAccount.id).where(
            TradingAccount.user_id == user_id,
            TradingAccount.is_demo == False,
        )
    )
    return [row[0] for row in result.all()]

