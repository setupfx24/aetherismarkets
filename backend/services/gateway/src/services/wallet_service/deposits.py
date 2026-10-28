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
import html as _html
import logging
import uuid as uuid_lib
from pathlib import Path
from decimal import Decimal, InvalidOperation
from uuid import UUID
from datetime import datetime

from fastapi import HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    BankAccount, Deposit, TradingAccount, User,
)
from packages.common.src.notify import create_notification
from packages.common.src.config import get_settings
from packages.common.src.path_safety import PathTraversalError, safe_join_under_base
from packages.common.src.email_branding import apply_email_brand
from packages.common.src.bonus_service import apply_deposit_bonus
from packages.common.src.money_tx import (
    credit_main_wallet, credit_trading_account,
)
from packages.common.src.row_locks import for_update, lock_account, lock_user
from .. import oxapay_service, razorpay_service

logger = logging.getLogger("wallet_service")

from ._helpers import (
    _safe_stored_upload, _wallet_upload_root,
    DEPOSIT_PROOF_EXT, MAX_PROOF_BYTES, METHOD_MAP,
    GATEWAY_DEPOSIT_METHODS, GENERIC_DEPOSIT_METHODS,
    OXAPAY_MAX_OVERPAY_MULTIPLE, _CREDITED_DEPOSIT_STATUSES,
)


async def _resolve_credit_target(db, user_id, preference: str | None = None):
    """Decide where an incoming crypto deposit / refund should land.

    `preference` lets the caller honor an explicit user choice:
      - "wallet" → force wallet-bound trading account (errors if
        the user doesn't have one)
      - "main"   → force legacy main_wallet_balance
      - None / unset → auto-route: wallet-bound if exists, else main

    Returns a tuple ``(target_kind, target_row)``:
      - ``("trading", trading_account)`` when wallet-bound is chosen
      - ``("main_wallet", user_row)`` otherwise

    Caller is responsible for the actual balance update (this helper
    only resolves which row to mutate).
    """
    from ..account_service import get_wallet_account
    pref = (preference or "").strip().lower() or None

    user_row = (await db.execute(
        select(User).where(User.id == user_id)
    )).scalar_one_or_none()

    if pref == "main":
        return ("main_wallet", user_row)

    wallet_acc = await get_wallet_account(user_id, db)

    if pref == "wallet":
        if wallet_acc is None:
            # User asked for wallet-bound credit but doesn't have one.
            # Fall back to main_wallet rather than failing the deposit;
            # downstream code logs a warning so support can spot the
            # mismatch later.
            return ("main_wallet", user_row)
        return ("trading", wallet_acc)

    # Auto-route default.
    if wallet_acc is not None:
        return ("trading", wallet_acc)
    return ("main_wallet", user_row)


async def _resolve_debit_source(db, user_id, preference: str | None = None):
    """Decide which balance to debit when the user requests a withdrawal.

    Mirrors `_resolve_credit_target`'s preference handling. Returns
    ``(source_kind, source_row)``.
    """
    return await _resolve_credit_target(db, user_id, preference)


async def _credit_from_deposit_row(db, deposit, user_row):
    """Webhook-side credit resolver.

    Reads the Deposit row's tagged `account_id` (set at submit time
    when the user explicitly chose "Wallet Account"). If set, returns
    that trading account for crediting. Otherwise auto-routes via the
    standard resolver (wallet-bound if present, else main_wallet).

    Returns the same ``(target_kind, target_row)`` shape as
    `_resolve_credit_target`.
    """
    if getattr(deposit, "account_id", None):
        from packages.common.src.models import TradingAccount as _TA
        acc = (await db.execute(
            for_update(select(_TA).where(
                _TA.id == deposit.account_id,
                _TA.user_id == deposit.user_id,
                _TA.is_active.is_(True),
            ).limit(1))
        )).scalar_one_or_none()
        if acc is not None:
            return ("trading", acc)
        # Tagged account no longer exists / was closed — fall through
        # to the resolver so the deposit still credits something.
        logger.warning(
            "Deposit %s tagged account_id=%s no longer active; falling back to resolver",
            deposit.id, deposit.account_id,
        )
    kind, row = await _resolve_credit_target(db, deposit.user_id)
    if kind == "trading" and row is not None:
        # The resolver's lookup is unlocked — re-take it FOR UPDATE (A2) so
        # the credit can't lost-update a concurrent debit on the account.
        locked = await lock_account(db, row.id, user_id=deposit.user_id)
        if locked is not None:
            return ("trading", locked)
        return ("main_wallet", user_row)
    # Always hand back the caller's LOCKED user row, never an unlocked copy.
    return ("main_wallet", user_row if user_row is not None else row)


async def _apply_gateway_credit(
    db, deposit, user_row, *, idempotency_key: str, label: str,
    amount: Decimal | None = None,
) -> tuple[bool, str]:
    """A1: credit a gateway deposit through the ledger idempotency key.

    Caller holds the Deposit lock and the User lock (in that order). Resolves
    the credit target (tagged/wallet account or main wallet), then moves the
    balance only if ``idempotency_key`` was newly claimed. Returns
    ``(credited, target_kind)``; ``credited`` is False on a replay."""
    amt = Decimal(str(amount if amount is not None else deposit.amount))
    target_kind, target_row = await _credit_from_deposit_row(db, deposit, user_row)
    if target_kind == "trading":
        credited = await credit_trading_account(
            db, target_row, amt,
            user_id=deposit.user_id,
            idempotency_key=idempotency_key,
            type="deposit",
            reference_id=deposit.id,
            description=f"Deposit to wallet account - {label} (auto)",
        )
    else:
        credited = await credit_main_wallet(
            db, target_row, amt,
            idempotency_key=idempotency_key,
            type="deposit",
            reference_id=deposit.id,
            description=f"Deposit to main wallet - {label} (auto)",
        )
    return credited, target_kind


async def _resolve_deposit_target_account_id(db, user_id, target: str | None):
    """At deposit-creation time, decide whether the row should carry a
    target account_id (forcing the webhook to credit a trading account)
    or leave it NULL (legacy main_wallet flow / auto-route).

    Honors the user's explicit choice at submit time:
      - target == "wallet" → look up the user's wallet-bound account
        and return its id. Falls back to None if they don't have one.
      - target == "main"   → return None (explicit main_wallet route).
      - None / unset       → return None (webhook resolver will
        auto-route at credit time).

    The webhook handler treats deposit.account_id as authoritative when
    set; only falls through to the resolver when it's NULL.
    """
    pref = (target or "").strip().lower() or None
    if pref == "wallet":
        from ..account_service import get_wallet_account
        acc = await get_wallet_account(user_id, db)
        return acc.id if acc is not None else None
    return None


async def _get_bank_for_tier(amount: Decimal, db: AsyncSession) -> BankAccount | None:
    """Pick the active bank account whose tier brackets this amount,
    rotating through the pool by `last_used_at` so no single account
    receives every deposit. Used by the manual bank/UPI deposit flow
    (re-enabled per client direction)."""
    result = await db.execute(
        select(BankAccount).where(
            BankAccount.is_active == True,
            BankAccount.min_amount <= amount,
            BankAccount.max_amount >= amount,
        ).order_by(BankAccount.last_used_at.asc().nullsfirst(), BankAccount.rotation_order)
    )
    bank = result.scalars().first()
    if bank:
        bank.last_used_at = datetime.utcnow()
    return bank


def _send_bonus_emails_for_user(
    user_row: User,
    applied_bonuses: list[tuple[str, Decimal]],
) -> None:
    """Send one bonus-credited email per applied bonus offer. Caller has
    already fired the deposit-confirmation email; this tells the user
    explicitly which promo credited them. Silent no-op if SMTP isn't
    configured or no bonus was applied."""
    if not applied_bonuses:
        return
    try:
        from packages.common.src.smtp_mail import (
            send_email, smtp_configured, fire_and_forget,
        )
        if not smtp_configured() or not user_row.email:
            return
        from packages.common.src.email_templates import render_bonus_credited
        st = get_settings()
        app_url = (getattr(st, "TRADER_APP_URL", None) or "https://trade.swisscresta.com")
        for offer_name, bonus_amount in applied_bonuses:
            subject, html, text = render_bonus_credited(
                first_name=user_row.first_name,
                bonus_amount=bonus_amount,
                bonus_label=offer_name,
                currency="USD",
                new_bonus_balance=user_row.main_wallet_balance,
                trader_app_url=app_url,
            )
            fire_and_forget(send_email(user_row.email, subject, html, text=text))
    except Exception as _e:
        logger.warning("bonus credited email failed: %s", _e)


def _send_deposit_failed_email(
    user_row: User,
    deposit: Deposit,
    reason_code: str,
    *,
    method_label: str,
) -> None:
    """Fire-and-forget 'deposit not completed' email when a crypto provider
    reports expired / failed / refunded / partially_paid."""
    try:
        from packages.common.src.smtp_mail import (
            send_email, smtp_configured, fire_and_forget,
        )
        if not smtp_configured() or not user_row.email:
            return
        from packages.common.src.email_templates import render_deposit_failed
        st = get_settings()
        app_url = (getattr(st, "TRADER_APP_URL", None) or "https://trade.swisscresta.com")
        subject, html, text = render_deposit_failed(
            first_name=user_row.first_name,
            amount=deposit.amount,
            currency="USD",
            method=method_label,
            reason_code=reason_code,
            reference=str(deposit.id),
            trader_app_url=app_url,
        )
        fire_and_forget(send_email(user_row.email, subject, html, text=text))
    except Exception as _e:
        logger.warning("deposit failed email send failed: %s", _e)


async def create_deposit(req, user_id: UUID, db: AsyncSession) -> dict:
    from packages.common.src.settings_store import get_bool_setting
    if await get_bool_setting("maintenance_mode", False):
        raise HTTPException(status_code=503, detail="Platform is under maintenance. Deposits are temporarily disabled.")
    if not await get_bool_setting("allow_deposits", True):
        raise HTTPException(status_code=403, detail="Deposits are currently disabled")

    # A3: the generic endpoint only files MANUAL requests (admin-reviewed,
    # proof-based) plus the OxaPay invoice bootstrap. Gateway rows that settle
    # automatically (Razorpay, on-chain) have dedicated endpoints and must
    # never be created here — a client-chosen transaction_id on such a row
    # was a replayable "already paid" credential.
    raw_method = (req.method or "").strip().lower()
    if raw_method not in GENERIC_DEPOSIT_METHODS:
        if raw_method in ("razorpay", "wallet_connect"):
            raise HTTPException(
                status_code=400,
                detail="Use the dedicated deposit flow for this payment method.",
            )
        raise HTTPException(status_code=400, detail="Unsupported deposit method")

    if req.account_id is not None:
        acct = await db.execute(
            select(TradingAccount).where(
                TradingAccount.id == req.account_id,
                TradingAccount.user_id == user_id,
            )
        )
        account = acct.scalar_one_or_none()
        if not account:
            raise HTTPException(status_code=404, detail="Account not found")

    bank = await _get_bank_for_tier(req.amount, db)
    db_method = METHOD_MAP[raw_method]

    # For automated crypto methods, use 'initiated' status until payment is
    # actually started. This prevents showing incomplete payment attempts in
    # history. OxaPay is kept mounted for in-flight + historical deposits.
    # Razorpay deposits use the dedicated /deposit/razorpay/order endpoint,
    # not this generic create_deposit path.
    settings = get_settings()
    crypto_currency = getattr(req, "crypto_currency", None)
    is_oxapay = db_method == "oxapay" and bool(settings.OXAPAY_MERCHANT_KEY)
    is_automated_crypto = is_oxapay

    deposit = Deposit(
        user_id=user_id,
        account_id=req.account_id if req.account_id else None,
        amount=req.amount,
        method=db_method,
        # Never store a client reference on a gateway row (A3) — OxaPay's
        # track id is written server-side from the provider response.
        transaction_id=None if db_method in GATEWAY_DEPOSIT_METHODS else (
            (req.transaction_id or "").strip()[:100] or None
        ),
        screenshot_url=_safe_stored_upload(req.screenshot_url),
        crypto_tx_hash=getattr(req, "crypto_tx_hash", None),
        crypto_address=getattr(req, "crypto_address", None),
        bank_account_id=bank.id if bank else None,
        status="initiated" if is_automated_crypto else "pending",
    )
    db.add(deposit)
    await db.commit()
    await db.refresh(deposit)

    # ── Automated crypto payment ──────────────────────────────────────
    payment_url: str | None = None
    if is_oxapay:
        try:
            ox = await oxapay_service.create_payment(
                amount=req.amount,
                crypto_currency=crypto_currency,
                order_id=str(deposit.id),
                description=f"SwissCresta deposit ${float(req.amount):,.2f}",
            )
            deposit.transaction_id = ox["track_id"]
            payment_url = ox["payment_url"]
            await db.commit()
        except Exception as oxapay_err:
            logger.exception(
                "OxaPay create_payment failed for deposit %s",
                deposit.id,
            )
            # Delete the initiated deposit since payment creation failed
            await db.delete(deposit)
            await db.commit()
            raise HTTPException(
                status_code=502,
                detail=f"OxaPay payment creation failed: {str(oxapay_err)}",
            )

    # Notify ONLY for manual methods, where submitting genuinely files a
    # request that awaits admin approval. Automated crypto (OxaPay) deposits
    # are merely 'initiated' here — the user hasn't paid anything yet, so a
    # "submitted / pending approval" notification (and history entry) would be
    # false; the webhook notifies once a real payment is detected.
    if not is_automated_crypto:
        try:
            await create_notification(
                db, user_id,
                title="Deposit Submitted",
                message=f"${float(req.amount):,.2f} deposit via {req.method} is pending approval",
                notif_type="deposit", action_url="/wallet",
            )
            await db.commit()
        except Exception:
            logger.exception("create_notification failed after deposit (deposit already saved) user_id=%s", user_id)
            try:
                await db.rollback()
            except Exception:
                pass

    result: dict = {"id": str(deposit.id), "status": "pending", "amount": float(deposit.amount)}
    if payment_url:
        result["payment_url"] = payment_url
    return result


async def create_manual_deposit(
    user_id: UUID,
    account_id: UUID | None,
    amount: Decimal,
    transaction_id: str,
    file: UploadFile,
    db: AsyncSession,
) -> dict:
    from packages.common.src.settings_store import get_bool_setting
    if not await get_bool_setting("allow_deposits", True):
        raise HTTPException(status_code=403, detail="Deposits are currently disabled")

    if amount <= 0:
        raise HTTPException(status_code=400, detail="Invalid amount")

    tid = (transaction_id or "").strip()
    if not tid:
        raise HTTPException(status_code=400, detail="Transaction / reference ID is required for manual deposits")

    if account_id is not None:
        acct = await db.execute(
            select(TradingAccount).where(
                TradingAccount.id == account_id,
                TradingAccount.user_id == user_id,
            )
        )
        account = acct.scalar_one_or_none()
        if not account:
            raise HTTPException(status_code=404, detail="Account not found")

    if not file.filename:
        raise HTTPException(status_code=400, detail="Payment screenshot or proof file is required")
    suffix = Path(file.filename).suffix.lower()
    if suffix not in DEPOSIT_PROOF_EXT:
        raise HTTPException(status_code=400, detail="Allowed file types: JPG, PNG, PDF, WEBP")
    content = await file.read()
    if len(content) > MAX_PROOF_BYTES:
        raise HTTPException(status_code=400, detail="File too large (max 10 MB)")

    # Magic-byte validation — extension + Content-Type are spoofable.
    # A polyglot (e.g. valid JPEG header followed by PHP) gets through
    # extension checks alone and lets an attacker host malicious code
    # under a wallet/uploads/ URL. The leading bytes are much harder to
    # fake without breaking the format itself.
    from packages.common.src.file_validation import validate_upload
    try:
        suffix = validate_upload(
            content, suffix,
            allowed_extensions=DEPOSIT_PROOF_EXT,
            label="Payment screenshot",
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    bank = await _get_bank_for_tier(amount, db)
    try:
        user_dir = safe_join_under_base(_wallet_upload_root(), "deposits", str(user_id))
    except PathTraversalError:
        raise HTTPException(status_code=400, detail="Invalid upload path")
    user_dir.mkdir(parents=True, exist_ok=True)
    safe = f"deposit_{uuid_lib.uuid4().hex}{suffix}"
    try:
        out_path = safe_join_under_base(user_dir, safe)
    except PathTraversalError:
        raise HTTPException(status_code=400, detail="Invalid file path")
    try:
        out_path.write_bytes(content)
    except OSError as e:
        logger.exception("manual deposit write failed: %s", out_path)
        raise HTTPException(status_code=503, detail="Could not save file") from e

    deposit = Deposit(
        user_id=user_id,
        account_id=account_id if account_id else None,
        amount=amount,
        method="manual",
        transaction_id=tid[:100],
        screenshot_url=str(out_path.resolve()),
        bank_account_id=bank.id if bank else None,
        status="pending",
    )
    db.add(deposit)
    await db.commit()
    await db.refresh(deposit)

    try:
        await create_notification(
            db, user_id,
            title="Deposit Submitted",
            message=f"${float(amount):,.2f} manual deposit pending approval",
            notif_type="deposit", action_url="/wallet",
        )
        await db.commit()
    except Exception:
        logger.exception("create_notification failed after manual deposit (deposit already saved) user_id=%s", user_id)
        try:
            await db.rollback()
        except Exception:
            pass

    return {"id": str(deposit.id), "status": "pending", "amount": float(deposit.amount)}


def _amount_key(amount) -> str:
    """Stable textual form of a Decimal for ledger keys (100 == 100.00)."""
    d = Decimal(str(amount or 0)).normalize()
    return format(d, "f")


def _oxapay_received(payload: dict) -> tuple[Decimal | None, str | None]:
    """(received amount, callback currency upper-cased) from an OxaPay
    callback, tolerant of the field spellings OxaPay has used."""
    received = None
    for k in ("receivedAmount", "received_amount", "amount", "price_amount", "priceAmount"):
        v = payload.get(k) if isinstance(payload, dict) else None
        if v is None:
            continue
        try:
            d = Decimal(str(v))
        except (InvalidOperation, ValueError, TypeError):
            continue
        if d.is_finite():
            received = d
            break
    currency = None
    for k in ("currency", "price_currency", "priceCurrency"):
        v = payload.get(k) if isinstance(payload, dict) else None
        if v:
            currency = str(v).strip().upper()
            break
    return received, currency


async def handle_oxapay_webhook(
    order_id: str,
    oxapay_status: str,
    track_id: str | None,
    payload: dict,
    db: AsyncSession,
) -> None:
    """Process OxaPay webhook callback. Auto-approve on 'paid', reject on 'expired'/'failed'.

    A9: a 'paid' callback whose currency is not USD, whose received amount is
    more than 3x the invoice, or that otherwise disagrees with the invoice is
    parked in 'manual_review' with ``amount`` = what was actually received
    (the invoice figure is kept in rejection_reason). An already-credited
    deposit is never flipped back (status guard below), and the credit itself
    is keyed ``oxapay:{deposit}:{cumulative}`` in the ledger (A1)."""
    from uuid import UUID as UUIDType

    try:
        deposit_uuid = UUIDType(order_id)
    except ValueError:
        logger.warning("OxaPay webhook: invalid order_id=%s", order_id)
        return
    oxapay_status = (oxapay_status or "").strip().lower()

    # Lock the Deposit row so a concurrent admin "approve" (or a
    # re-delivered IPN — payment providers retry routinely) can't both
    # flip pending → auto_approved and credit twice. The status guard
    # below makes the second writer fail cleanly.
    result = await db.execute(
        for_update(select(Deposit).where(Deposit.id == deposit_uuid))
    )
    deposit = result.scalar_one_or_none()
    if not deposit:
        logger.warning("OxaPay webhook: deposit not found order_id=%s", order_id)
        return
    # Idempotent — skip if already processed (but allow 'initiated' to transition).
    # This is also what keeps a credited deposit from ever being flipped back
    # to rejected by a late 'expired'/'failed' callback.
    if deposit.status not in ("initiated", "pending"):
        logger.info("OxaPay webhook: deposit %s already %s, skipping", order_id, deposit.status)
        return

    if track_id and not deposit.transaction_id:
        deposit.transaction_id = str(track_id)[:100]

    # 'waiting' fires as soon as the invoice is CREATED — the user may just
    # have opened (or immediately abandoned) the payment page, no money moved.
    # Keep the deposit invisible ('initiated'); do NOT promote or notify.
    if oxapay_status == "waiting":
        logger.info("OxaPay webhook: deposit %s waiting (invoice open, no payment yet)", order_id)
        return

    # 'confirming' means a real on-chain payment was detected — NOW surface the
    # deposit (history + admin queue) and tell the user.
    if oxapay_status == "confirming" and deposit.status == "initiated":
        deposit.status = "pending"
        await create_notification(
            db, deposit.user_id,
            title="Deposit detected",
            message=f"Your ${float(deposit.amount):,.2f} crypto deposit was received and is confirming on-chain.",
            notif_type="deposit", action_url="/wallet",
        )
        await db.commit()
        logger.info("OxaPay webhook: deposit %s → pending (payment confirming)", order_id)
        return

    if oxapay_status == "paid":
        invoice = Decimal(str(deposit.amount or 0))
        received, cb_currency = _oxapay_received(payload)
        review_reason = None
        if cb_currency and cb_currency != "USD":
            review_reason = f"oxapay_non_usd currency={cb_currency}"
        elif received is not None and received > invoice * OXAPAY_MAX_OVERPAY_MULTIPLE:
            review_reason = "oxapay_overpaid_gt_3x"
        elif received is not None and abs(received - invoice) > Decimal("0.01"):
            review_reason = "oxapay_amount_mismatch"
        if review_reason:
            deposit.status = "manual_review"
            if received is not None and received > 0:
                deposit.amount = received
            deposit.rejection_reason = (
                f"{review_reason} callback={received} invoice={invoice}"
            )[:1000]
            await db.commit()
            logger.error(
                "OxaPay webhook: %s deposit=%s callback=%s %s invoice=%s → manual_review",
                review_reason, order_id, received, cb_currency, invoice,
            )
            return

        # Lock User row BEFORE crediting. Lock order is Deposit (above) →
        # User → tagged TradingAccount.
        user_row = await lock_user(db, deposit.user_id)
        if not user_row:
            logger.error("OxaPay webhook: user not found for deposit %s", order_id)
            return

        credited, _kind = await _apply_gateway_credit(
            db, deposit, user_row,
            idempotency_key=f"oxapay:{deposit.id}:{_amount_key(deposit.amount)}",
            label="oxapay",
        )
        deposit.status = "auto_approved"
        deposit.approved_at = datetime.utcnow()
        if not credited:
            # Ledger key already claimed — this deposit was credited before.
            await db.commit()
            logger.warning("OxaPay webhook: deposit %s ledger key already claimed — no credit", order_id)
            return

        # H-MONEY-2: single, dedup-guarded bonus application (was an inline copy).
        applied_bonuses = await apply_deposit_bonus(db, user_row, deposit)
        bonus_msg = "".join(
            f" + ${float(a):.2f} bonus ({n})" for n, a in applied_bonuses
        )

        await create_notification(
            db, deposit.user_id,
            title="Deposit approved",
            message=f"Your deposit of ${float(deposit.amount):,.2f} was approved automatically.{bonus_msg}",
            notif_type="deposit", action_url="/wallet",
        )

        # Email the user — best-effort.
        try:
            from packages.common.src.smtp_mail import (
                send_email, smtp_configured, fire_and_forget,
            )
            from packages.common.src.email_templates import render_deposit_confirmed
            from packages.common.src.config import get_settings as _gs
            await apply_email_brand(db, user_row)
            if smtp_configured() and user_row.email:
                subject, html, text = render_deposit_confirmed(
                    first_name=user_row.first_name,
                    amount=deposit.amount,
                    currency="USD",
                    method="Crypto (OxaPay)",
                    reference=str(deposit.id),
                    new_balance=user_row.main_wallet_balance,
                    trader_app_url=(_gs().TRADER_APP_URL or "https://trade.swisscresta.com"),
                )
                fire_and_forget(send_email(user_row.email, subject, html, text=text))
                _send_bonus_emails_for_user(user_row, applied_bonuses)
        except Exception as _e:
            logger.warning("oxapay deposit email failed: %s", _e)

    elif oxapay_status in ("expired", "failed"):
        was_visible = deposit.status == "pending"
        deposit.status = "rejected"
        deposit.rejection_reason = f"OxaPay payment {oxapay_status}"
        # Only notify/email when a payment had actually started ('pending').
        # An 'initiated' deposit expiring is just an abandoned invoice — the
        # user never paid, so there is nothing to tell them about.
        if was_visible:
            await create_notification(
                db, deposit.user_id,
                title="Deposit not completed",
                message=f"Your ${float(deposit.amount):,.2f} crypto deposit {oxapay_status}. Please try again.",
                notif_type="deposit", action_url="/wallet",
            )
            fail_user_q = await db.execute(
                select(User).where(User.id == deposit.user_id)
            )
            fail_user = fail_user_q.scalar_one_or_none()
            if fail_user:
                await apply_email_brand(db, fail_user)
                _send_deposit_failed_email(
                    fail_user, deposit, oxapay_status, method_label="Crypto (OxaPay)",
                )

    else:
        # "waiting", "confirming" — informational only
        logger.info("OxaPay webhook: deposit %s status=%s (no action)", order_id, oxapay_status)
        return

    await db.commit()
    logger.info("OxaPay webhook: deposit %s → %s", order_id, deposit.status)


async def create_local_banking_request(
    *,
    amount: Decimal,
    user_id: UUID,
    db: AsyncSession,
) -> dict:
    """Stage-1 of the local-banking flow: user submits a request, no amount.

    A Deposit row is created with method='local_banking', status='pending',
    amount=0 (the user doesn't specify upfront — admin works it out with
    them and updates the amount before marking the deposit approved).
    Admin reviews the user's KYC and then attaches a payment_link
    (Razorpay payment-link / UPI VPA / bank instructions — admin's choice
    per case) through the admin panel. User pays externally and the admin
    marks the deposit 'approved' with the actual paid amount, crediting
    the main wallet through the standard manual-approval flow.

    No KYC gate here — platform policy is deposit/trade freely, verify
    identity at withdrawal time (assert_kyc_approved_for_withdrawal).
    Admin still reviews each request manually before sharing payment rails.
    """
    from packages.common.src.settings_store import get_bool_setting

    if await get_bool_setting("maintenance_mode", False):
        raise HTTPException(status_code=503, detail="Platform is under maintenance.")
    if not await get_bool_setting("allow_deposits", True):
        raise HTTPException(status_code=403, detail="Deposits are currently disabled")

    # Negative amounts are still invalid, but zero is the new normal — the
    # user just signalled intent to deposit; admin fills in the figure.
    if amount < 0:
        raise HTTPException(status_code=400, detail="Invalid amount")

    user_row = (
        await db.execute(select(User).where(User.id == user_id))
    ).scalar_one_or_none()
    if user_row is None:
        raise HTTPException(status_code=404, detail="User not found")

    deposit = Deposit(
        user_id=user_id,
        account_id=None,
        amount=amount,
        method="local_banking",
        status="pending",
    )
    db.add(deposit)
    await db.commit()
    await db.refresh(deposit)

    await create_notification(
        db, user_id,
        title="Deposit request submitted",
        message=(
            "Your local banking deposit request has been submitted. Our team "
            "will review your KYC and share payment details with you shortly."
        ),
        notif_type="deposit",
        action_url="/wallet?tab=deposit",
    )

    logger.info("Local banking request created: deposit=%s user=%s amount=%s", deposit.id, user_id, amount)

    # Ping every admin / super-admin: in-app notification (bell icon) +
    # email. Best-effort — a delivery failure here must never roll back
    # the user's submission.
    try:
        from packages.common.src.notify import notify_all_admins
        await notify_all_admins(
            db,
            title="New local banking deposit request",
            message=f"{user_row.email} just submitted a request. Open Deposits to attach a payment link.",
            notif_type="deposit",
            action_url="/deposits",
        )
        await db.commit()
    except Exception as e:  # pragma: no cover
        logger.warning("admin in-app notify (request) failed: %s", e)

    try:
        await _email_admins_local_banking_event(
            db,
            subject="New local banking deposit request",
            heading="A user just submitted a new deposit request",
            body_lines=[
                f"User: {user_row.email}",
                "Stage: awaiting admin review",
                "Action: open the admin Deposits queue and use Set Link to share payment details.",
            ],
        )
    except Exception as e:  # pragma: no cover
        logger.warning("admin email notify (request) failed: %s", e)

    return {
        "deposit_id": str(deposit.id),
        "amount": float(amount),
        "status": deposit.status,
        "message": "Request submitted — awaiting admin review.",
    }


async def _email_admins_local_banking_event(
    db: AsyncSession,
    *,
    subject: str,
    heading: str,
    body_lines: list[str],
) -> None:
    """Fan out a one-line transactional email to every admin / super-admin.
    Used to flag local-banking stage transitions (new request, proof
    submitted) so the queue gets attention without admins having to poll
    the deposits page."""
    try:
        from packages.common.src.smtp_mail import (
            send_email, smtp_configured, fire_and_forget,
        )
        from packages.common.src.email_templates.base import render_layout
        from packages.common.src.config import get_settings as _gs
    except ImportError:
        return
    if not smtp_configured():
        return

    admins_q = await db.execute(
        select(User).where(User.role.in_(["admin", "super_admin"]))
    )
    admins = admins_q.scalars().all()
    if not admins:
        return

    admin_app_url = (_gs().ADMIN_APP_URL or "https://admin.swisscresta.com").rstrip("/")
    # A10: body lines carry user-controlled text (email, UTR reference) —
    # escape before it lands in admin HTML.
    body_html = (
        "<p>" + "</p><p>".join(_html.escape(str(line)) for line in body_lines) + "</p>"
    )
    html = render_layout(
        title=heading,
        intro="A local banking deposit needs your attention.",
        body_html=body_html,
        cta_label="Open Admin Deposits",
        cta_url=f"{admin_app_url}/deposits",
    )
    for a in admins:
        if not a.email:
            continue
        fire_and_forget(send_email(a.email, subject, html))


async def confirm_local_banking_payment(
    *,
    deposit_id: UUID,
    user_id: UUID,
    amount: Decimal,
    transaction_id: str,
    file: UploadFile,
    db: AsyncSession,
) -> dict:
    """Stage-3 of the local-banking flow: after the admin has shared a payment
    link, the user pays externally and confirms the payment here by entering
    the actual amount paid and uploading proof (UPI screenshot / bank receipt).

    Updates the existing Deposit row in place — amount goes from 0 to the real
    figure, screenshot_url + transaction_id are populated. Status stays
    'pending' so the admin still has the final approval step; this just gives
    them the evidence to do it.

    Idempotent against the same deposit_id being confirmed twice — we refuse
    if the deposit is already approved/rejected, or if it was never given a
    payment link in the first place.
    """
    deposit_q = await db.execute(
        for_update(select(Deposit).where(
            Deposit.id == deposit_id,
            Deposit.user_id == user_id,
            Deposit.method == "local_banking",
        ))
    )
    deposit = deposit_q.scalar_one_or_none()
    if not deposit:
        raise HTTPException(status_code=404, detail="Deposit not found")
    if deposit.status != "pending":
        raise HTTPException(status_code=400, detail="Deposit already finalised")
    # A10: confirmation is one-shot. Once proof + amount are on the row the
    # admin reviews THAT evidence; letting the user re-submit would let them
    # swap the amount/proof under an admin who is mid-review.
    if deposit.screenshot_url or deposit.transaction_id:
        raise HTTPException(
            status_code=409,
            detail="Payment for this request was already confirmed.",
        )
    if not deposit.payment_link:
        raise HTTPException(
            status_code=400,
            detail="Wait for the admin to share payment details before confirming.",
        )

    if amount <= 0:
        raise HTTPException(status_code=400, detail="Enter the amount you paid")

    tid = (transaction_id or "").strip()
    if not tid:
        raise HTTPException(
            status_code=400,
            detail="Transaction reference (UTR / UPI reference) is required",
        )

    if not file.filename:
        raise HTTPException(status_code=400, detail="Payment proof file is required")
    suffix = Path(file.filename).suffix.lower()
    if suffix not in DEPOSIT_PROOF_EXT:
        raise HTTPException(status_code=400, detail="Allowed file types: JPG, PNG, PDF, WEBP")
    content = await file.read()
    if len(content) > MAX_PROOF_BYTES:
        raise HTTPException(status_code=400, detail="File too large (max 10 MB)")

    from packages.common.src.file_validation import validate_upload
    try:
        suffix = validate_upload(
            content, suffix,
            allowed_extensions=DEPOSIT_PROOF_EXT,
            label="Payment proof",
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    try:
        user_dir = safe_join_under_base(_wallet_upload_root(), "deposits", str(user_id))
    except PathTraversalError:
        raise HTTPException(status_code=400, detail="Invalid upload path")
    user_dir.mkdir(parents=True, exist_ok=True)
    safe = f"local_banking_{uuid_lib.uuid4().hex}{suffix}"
    try:
        out_path = safe_join_under_base(user_dir, safe)
    except PathTraversalError:
        raise HTTPException(status_code=400, detail="Invalid file path")
    try:
        out_path.write_bytes(content)
    except OSError as e:
        logger.exception("local banking proof write failed: %s", out_path)
        raise HTTPException(status_code=503, detail="Could not save file") from e

    deposit.amount = amount
    deposit.transaction_id = tid
    deposit.screenshot_url = str(out_path.resolve())

    await create_notification(
        db, user_id,
        title="Payment proof received",
        message=(
            f"We received your proof of payment for ${float(amount):,.2f}. "
            "Our team will verify and credit your wallet shortly."
        ),
        notif_type="deposit",
        action_url="/wallet?tab=deposit",
        commit=False,
    )

    await db.commit()
    await db.refresh(deposit)

    logger.info(
        "Local banking payment confirmed: deposit=%s user=%s amount=%s",
        deposit.id, user_id, amount,
    )

    # Tell every admin the proof is in: bell icon + email. Best-effort.
    user_q = await db.execute(select(User).where(User.id == user_id))
    user_row = user_q.scalar_one_or_none()
    try:
        from packages.common.src.notify import notify_all_admins
        await notify_all_admins(
            db,
            title="Payment proof uploaded",
            message=(
                f"{(user_row.email if user_row else 'A user')} uploaded "
                f"${float(amount):,.2f} proof. Verify and approve in Deposits."
            ),
            notif_type="deposit",
            action_url="/deposits",
        )
        await db.commit()
    except Exception as e:  # pragma: no cover
        logger.warning("admin in-app notify (proof) failed: %s", e)

    try:
        await _email_admins_local_banking_event(
            db,
            subject="Local banking payment proof received",
            heading="A user has uploaded payment proof",
            body_lines=[
                f"User: {user_row.email if user_row else '—'}",
                f"Amount: ${float(amount):,.2f}",
                f"Reference: {tid}",
                "Action: open the admin Deposits queue, click the screenshot icon to verify, then Approve.",
            ],
        )
    except Exception as e:  # pragma: no cover
        logger.warning("admin email notify (proof) failed: %s", e)

    return {
        "deposit_id": str(deposit.id),
        "amount": float(deposit.amount or 0),
        "status": deposit.status,
        "message": "Payment proof submitted — awaiting admin confirmation.",
    }


async def create_razorpay_deposit(
    *,
    amount: Decimal,
    account_target: str | None,
    user_id: UUID,
    db: AsyncSession,
) -> dict:
    """Create a *pending* Deposit row + a Razorpay order.

    The user enters a USD amount (`amount`); the order is charged in INR by
    razorpay_service.create_order. A3: the order id is written ONLY by the
    server into the UNIQUE `razorpay_order_id` column (and mirrored into
    `transaction_id` for the trader UI); verify + webhook find the row by
    `razorpay_order_id`, never by a client-writable field. Balance is never
    credited here — it settles via verify_and_credit_razorpay /
    handle_razorpay_webhook (whichever arrives first credits exactly once).
    """
    from packages.common.src.settings_store import get_bool_setting
    if await get_bool_setting("maintenance_mode", False):
        raise HTTPException(status_code=503, detail="Platform is under maintenance.")
    if not await get_bool_setting("allow_deposits", True):
        raise HTTPException(status_code=403, detail="Deposits are currently disabled")

    if not razorpay_service.razorpay_configured():
        raise HTTPException(status_code=503, detail="Card / UPI deposits are not configured")

    if amount <= 0:
        raise HTTPException(status_code=400, detail="Invalid amount")

    # No KYC gate on deposits — platform policy is deposit/trade freely,
    # verify identity at withdrawal time (assert_kyc_approved_for_withdrawal).
    user_row = (
        await db.execute(select(User).where(User.id == user_id))
    ).scalar_one_or_none()
    if user_row is None:
        raise HTTPException(status_code=404, detail="User not found")

    # Honour the user's chosen credit target (wallet-bound account vs main
    # wallet). Stored on the row so the webhook/verify path credits the
    # right bucket via _credit_from_deposit_row.
    target_account_id = await _resolve_deposit_target_account_id(db, user_id, account_target)

    deposit = Deposit(
        user_id=user_id,
        account_id=target_account_id,
        amount=amount,
        method="razorpay",
        status="pending",
    )
    db.add(deposit)
    await db.commit()
    await db.refresh(deposit)

    try:
        order = await razorpay_service.create_order(
            amount_usd=amount,
            receipt=str(deposit.id),
            notes={"user_id": str(user_id), "deposit_id": str(deposit.id)},
        )
    except HTTPException:
        # Razorpay order failed — drop the orphan pending row so it doesn't
        # linger in the user's history as an un-payable deposit.
        await db.delete(deposit)
        await db.commit()
        raise
    except Exception as e:
        logger.exception("Razorpay create_order failed for deposit %s", deposit.id)
        await db.delete(deposit)
        await db.commit()
        raise HTTPException(status_code=502, detail=f"Razorpay order creation failed: {e}")

    _stamp_razorpay_order(deposit, order)
    await db.commit()
    await db.refresh(deposit)

    return {
        "deposit_id": str(deposit.id),
        "order_id": order["order_id"],
        "key_id": order["key_id"],
        "amount_paise": order["amount_paise"],
        "amount_inr": order["amount_inr"],
        "currency": order["currency"],
        "name": "SwissCresta",
        "description": "Wallet deposit",
    }


def _stamp_razorpay_order(deposit, order: dict) -> None:
    """Record a freshly created Razorpay order on its deposit (server-side
    only). The order id is never overwritten once set."""
    if getattr(deposit, "razorpay_order_id", None):
        raise HTTPException(status_code=409, detail="A Razorpay order already exists for this deposit")
    deposit.razorpay_order_id = order["order_id"]
    deposit.razorpay_amount_paise = int(order["amount_paise"])
    # Mirrored for the trader UI, which launches Checkout with it.
    deposit.transaction_id = order["order_id"]


async def _claim_razorpay_payment_id(db, deposit, payment_id: str) -> bool:
    """Bind a Razorpay payment id to this deposit — once. Refuses (False) when
    the deposit already carries a different payment id or another deposit
    already holds this one. The UNIQUE column is the backstop."""
    pid = (payment_id or "").strip()
    if not pid:
        return False
    current = getattr(deposit, "razorpay_payment_id", None)
    if current:
        return current == pid
    other = (await db.execute(
        select(Deposit.id).where(
            Deposit.razorpay_payment_id == pid,
            Deposit.id != deposit.id,
        ).limit(1)
    )).first()
    if other is not None:
        logger.error(
            "Razorpay payment %s already settled deposit %s — refusing to bind to %s",
            pid, other[0], deposit.id,
        )
        return False
    deposit.razorpay_payment_id = pid[:64]
    return True


async def _credit_razorpay_deposit_locked(
    *, deposit: Deposit, payment_id: str | None, db: AsyncSession,
) -> bool:
    """Idempotently credit a Razorpay deposit. Caller MUST already hold a
    `with_for_update()` lock on the Deposit row.

    Returns True when this call performed the credit, False when the deposit
    was already settled (no-op). The balance move is keyed
    ``razorpay:{payment_id}`` in the ledger (A1), so even a missed status
    guard can't credit one payment twice.
    """
    # Idempotency guard — already-settled rows are left alone. This is the
    # primary defence against double-crediting: the first writer flips the
    # status under the row lock; the second writer sees a terminal status
    # and returns without touching the balance.
    if deposit.status not in ("initiated", "pending"):
        logger.info("Razorpay credit: deposit %s already %s, skipping", deposit.id, deposit.status)
        return False

    pid = (str(payment_id) if payment_id else "").strip()
    if not await _claim_razorpay_payment_id(db, deposit, pid):
        logger.error("Razorpay credit: payment id %s not bindable to deposit %s", pid, deposit.id)
        return False

    # Lock the User row BEFORE crediting. Lock order: Deposit (held by
    # caller) → User → tagged TradingAccount (inside _credit_from_deposit_row).
    user_row = await lock_user(db, deposit.user_id)
    if not user_row:
        logger.error("Razorpay credit: user not found for deposit %s", deposit.id)
        raise HTTPException(status_code=404, detail="User not found")

    credited, _kind = await _apply_gateway_credit(
        db, deposit, user_row,
        idempotency_key=f"razorpay:{pid}",
        label="razorpay",
    )
    deposit.status = "auto_approved"
    deposit.approved_at = datetime.utcnow()
    if not credited:
        logger.warning("Razorpay credit: ledger key razorpay:%s already claimed", pid)
        return False

    # H-MONEY-2: single, dedup-guarded bonus application (was an inline copy).
    applied_bonuses = await apply_deposit_bonus(db, user_row, deposit)
    bonus_msg = "".join(
        f" + ${float(a):.2f} bonus ({n})" for n, a in applied_bonuses
    )

    await create_notification(
        db, deposit.user_id,
        title="Deposit approved",
        message=f"Your deposit of ${float(deposit.amount):,.2f} was approved automatically.{bonus_msg}",
        notif_type="deposit", action_url="/wallet",
    )

    # Best-effort email — never blocks settlement.
    try:
        from packages.common.src.smtp_mail import (
            send_email, smtp_configured, fire_and_forget,
        )
        from packages.common.src.email_templates import render_deposit_confirmed
        from packages.common.src.config import get_settings as _gs
        await apply_email_brand(db, user_row)
        if smtp_configured() and user_row.email:
            subject, html, text = render_deposit_confirmed(
                first_name=user_row.first_name,
                amount=deposit.amount,
                currency="USD",
                method="Card / UPI (Razorpay)",
                reference=str(deposit.id),
                new_balance=user_row.main_wallet_balance,
                trader_app_url=(_gs().TRADER_APP_URL or "https://trade.swisscresta.com"),
            )
            fire_and_forget(send_email(user_row.email, subject, html, text=text))
            _send_bonus_emails_for_user(user_row, applied_bonuses)
    except Exception as _e:
        logger.warning("razorpay deposit email failed: %s", _e)

    return True


async def verify_and_credit_razorpay(
    *,
    razorpay_order_id: str,
    razorpay_payment_id: str,
    razorpay_signature: str,
    user_id: UUID,
    db: AsyncSession,
) -> dict:
    """Client-side settlement: verify the Checkout handler signature then
    idempotently credit the deposit. Safe to call concurrently with the
    webhook — the row lock + status guard + ledger key ensure exactly-once
    crediting.

    Response: ``status`` is "credited" when the deposit is (now) credited —
    by this call or an earlier webhook — else "not_credited" (e.g. parked in
    manual_review). ``credited_now`` says whether THIS call moved money."""
    if not razorpay_service.verify_checkout_signature(
        razorpay_order_id, razorpay_payment_id, razorpay_signature
    ):
        logger.warning("Razorpay verify: bad signature order=%s", razorpay_order_id)
        raise HTTPException(status_code=400, detail="Invalid payment signature")

    # A3: look the deposit up by the SERVER-written order id column, scoped
    # to the authenticated user so one user can't settle another's row.
    result = await db.execute(
        for_update(
            select(Deposit).where(
                Deposit.razorpay_order_id == razorpay_order_id,
                Deposit.user_id == user_id,
                Deposit.method == "razorpay",
            )
        )
    )
    deposit = result.scalar_one_or_none()
    if not deposit:
        logger.warning("Razorpay verify: deposit not found order=%s user=%s", razorpay_order_id, user_id)
        raise HTTPException(status_code=404, detail="Deposit not found")

    credited = await _credit_razorpay_deposit_locked(
        deposit=deposit, payment_id=razorpay_payment_id, db=db,
    )
    await db.commit()
    logger.info(
        "Razorpay verify: deposit %s order=%s credited=%s",
        deposit.id, razorpay_order_id, credited,
    )
    return {
        "status": "credited" if deposit.status in _CREDITED_DEPOSIT_STATUSES else "not_credited",
        "credited_now": bool(credited),
        "deposit_status": deposit.status,
        "amount": float(deposit.amount),
    }


async def handle_razorpay_webhook(
    *, order_id: str, payment_id: str, db: AsyncSession,
    amount_paise: int | None = None, currency: str | None = None,
) -> None:
    """Server-side settlement from the Razorpay `payment.captured` webhook.
    Performs the SAME idempotent credit as verify_and_credit_razorpay so
    whichever arrives first (client verify or webhook) credits once; the
    second is a no-op.

    A3: the captured amount and currency are cross-checked against the order
    we created; any mismatch parks the deposit in 'manual_review' instead of
    auto-crediting."""
    result = await db.execute(
        for_update(
            select(Deposit).where(
                Deposit.razorpay_order_id == order_id,
                Deposit.method == "razorpay",
            )
        )
    )
    deposit = result.scalar_one_or_none()
    if not deposit:
        logger.warning("Razorpay webhook: deposit not found order=%s", order_id)
        return

    if deposit.status in ("initiated", "pending"):
        mismatch = None
        if currency is not None and str(currency).strip().upper() != "INR":
            mismatch = f"razorpay_currency_mismatch currency={currency}"
        elif amount_paise is not None and deposit.razorpay_amount_paise is not None:
            try:
                if int(amount_paise) != int(deposit.razorpay_amount_paise):
                    mismatch = (
                        f"razorpay_amount_mismatch captured={amount_paise} "
                        f"expected={deposit.razorpay_amount_paise}"
                    )
            except (TypeError, ValueError):
                mismatch = f"razorpay_amount_unparseable captured={amount_paise!r}"
        if mismatch:
            await _claim_razorpay_payment_id(db, deposit, str(payment_id or ""))
            deposit.status = "manual_review"
            deposit.rejection_reason = mismatch[:1000]
            await db.commit()
            logger.error("Razorpay webhook: %s deposit=%s → manual_review", mismatch, deposit.id)
            return

    credited = await _credit_razorpay_deposit_locked(
        deposit=deposit, payment_id=payment_id, db=db,
    )
    await db.commit()
    logger.info(
        "Razorpay webhook: deposit %s order=%s credited=%s",
        deposit.id, order_id, credited,
    )


async def create_razorpay_order_on_lb_deposit(
    deposit_id: UUID,
    amount: Decimal,
    user_id: UUID,
    db: AsyncSession,
) -> dict:
    """Trader-side: create a Razorpay order against an already-approved
    Local Banking deposit. Used by the "Pay with Razorpay" flow after
    admin has flipped payment_link to "razorpay:awaiting".

    Amount is whatever the user typed in the trader UI — it overwrites
    any prior amount on the deposit row, and the Razorpay order is
    created for it. The existing webhook + verify-on-popup paths credit
    this USD amount when payment.captured fires.
    """
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Enter a valid amount")

    result = await db.execute(
        for_update(select(Deposit).where(
            Deposit.id == deposit_id,
            Deposit.user_id == user_id,
        ))
    )
    deposit = result.scalar_one_or_none()
    if not deposit:
        raise HTTPException(status_code=404, detail="Deposit not found")
    if deposit.status not in ("pending",):
        raise HTTPException(status_code=400, detail="Deposit is not pending")

    pl = (deposit.payment_link or "")
    if not pl.startswith("razorpay:"):
        raise HTTPException(
            status_code=400,
            detail="This deposit is not approved for Razorpay yet",
        )

    # A3: an order id, once issued, is never overwritten — a retry (popup
    # closed, page reloaded) gets the SAME order back instead of re-pricing
    # the deposit under a new order id.
    if getattr(deposit, "razorpay_order_id", None):
        from packages.common.src.config import get_settings as _gs
        paise = deposit.razorpay_amount_paise
        if paise is None:
            raise HTTPException(status_code=409, detail="A Razorpay order already exists for this deposit")
        return {
            "deposit_id": str(deposit.id),
            "order_id": deposit.razorpay_order_id,
            "amount_paise": int(paise),
            "amount_inr": float(Decimal(int(paise)) / Decimal("100")),
            "key_id": _gs().RAZORPAY_KEY_ID,
            "currency": "INR",
        }
    if (deposit.method or "") != "local_banking":
        raise HTTPException(status_code=400, detail="This deposit can't be paid via Razorpay")

    order = await razorpay_service.create_order(
        amount_usd=amount,
        receipt=str(deposit.id)[:40],
        notes={
            "deposit_id": str(deposit.id),
            "user_id": str(user_id),
            "source": "local_banking_user_pay",
        },
    )

    deposit.amount = amount
    _stamp_razorpay_order(deposit, order)
    deposit.payment_link = f"razorpay:{order['order_id']}"
    deposit.method = "razorpay"  # so the existing webhook handler matches
    await db.commit()

    return {
        "deposit_id": str(deposit.id),
        "order_id": order["order_id"],
        "amount_paise": order["amount_paise"],
        "amount_inr": order["amount_inr"],
        "key_id": order["key_id"],
        "currency": order["currency"],
    }


async def list_deposits(user_id: UUID, db: AsyncSession) -> dict:
    # Exclude 'initiated' deposits (OxaPay payments that were never started).
    # Pending rows ARE returned because the trader's "Your requests" panel
    # on the Deposit tab needs them; the Transaction History view filters
    # them out client-side.
    query = (
        select(Deposit)
        .where(
            Deposit.user_id == user_id,
            Deposit.status != "initiated"
        )
        .order_by(Deposit.created_at.desc())
    )
    result = await db.execute(query)
    deposits = result.scalars().all()
    return {
        "items": [
            {
                "id": str(d.id),
                "created_at": d.created_at.isoformat() if d.created_at else None,
                "type": "deposit",
                "method": d.method or "bank",
                "amount": float(d.amount or 0),
                "status": d.status or "pending",
                "currency": "USD",
                # Local-banking flow surfaces the admin-provided link to the
                # user. NULL until an admin attaches it. When the admin
                # picked the Razorpay-auto path we set this to
                # "razorpay:<order_id>" so the trader UI knows to open
                # the Razorpay checkout popup instead of an external URL.
                "payment_link": d.payment_link or None,
                # transaction_id doubles as the Razorpay order_id for
                # auto-approved deposits; the trader needs it to launch
                # the Razorpay Checkout popup.
                "transaction_id": d.transaction_id or None,
            }
            for d in deposits
        ]
    }


async def get_deposit_bank_details(amount: Decimal | None, db: AsyncSession) -> dict:
    bank = None
    if amount is not None and amount > 0:
        bank = await _get_bank_for_tier(amount, db)
        await db.commit()
    if bank is None:
        result = await db.execute(
            select(BankAccount)
            .where(BankAccount.is_active == True)
            .order_by(BankAccount.rotation_order)
            .limit(1)
        )
        bank = result.scalars().first()

    resp: dict = {}
    if bank:
        if bank.bank_name:
            resp["bank_name"] = bank.bank_name
        if bank.account_name:
            resp["account_holder"] = bank.account_name
        if bank.account_number:
            resp["account_number"] = bank.account_number
        if bank.ifsc_code:
            resp["ifsc_code"] = bank.ifsc_code
        if bank.upi_id:
            resp["upi_id"] = bank.upi_id
        if bank.qr_code_url:
            resp["qr_code_url"] = bank.qr_code_url
        # Optional crypto wallet address on the same Bank row — admin
        # enters it on the /admin/banks page; the trader renders it as
        # a copyable address + auto-generated QR alongside the bank /
        # UPI fields. Single source of truth for every deposit
        # destination.
        if bank.wallet_address:
            resp["wallet_address"] = bank.wallet_address

    return resp


async def get_bank_info(amount: Decimal, db: AsyncSession) -> dict:
    bank = await _get_bank_for_tier(amount, db)
    if not bank:
        raise HTTPException(status_code=404, detail="No bank account available for this amount")
    await db.commit()
    return {
        "bank_name": bank.bank_name,
        "account_name": bank.account_name,
        "account_number": bank.account_number,
        "ifsc_code": bank.ifsc_code,
        "upi_id": bank.upi_id,
        "qr_code_url": bank.qr_code_url,
    }

