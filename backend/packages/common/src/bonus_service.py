"""Single implementation of deposit/welcome bonus application (H-MONEY-2).

Previously three copies of this loop lived in wallet_service (OxaPay + Razorpay
paths) and chain_verifier_engine, and none recorded a UserBonus row — so the
same offer could be granted on every deposit, unbounded. This consolidates them
and enforces **one bonus per offer per user** (app-level check + a DB unique
index, migration 0069). A UserBonus row is written for each grant so the amount
is tracked (for later release / clawback).

The bonus is credited to `main_wallet_balance` ONCE, here. While the
UserBonus row is 'active' the amount is excluded from every main-wallet debit
(money_guards.spendable_main_wallet); wagering release
(wallet_service.release_bonuses_after_trade) only flips the status — it must
never credit the amount again (spec A4).
"""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .models import BonusOffer, Transaction, UserBonus


async def outstanding_bonus(db: AsyncSession, user_id) -> Decimal:
    """H-MONEY-2: total un-released bonus credit for a user (status='active').
    Subtracted from the main-wallet withdrawable so bonuses can't be cashed out."""
    total = (await db.execute(
        select(func.coalesce(func.sum(UserBonus.amount), 0)).where(
            UserBonus.user_id == user_id,
            UserBonus.status == "active",
        )
    )).scalar()
    return Decimal(str(total or 0))


async def apply_deposit_bonus(db: AsyncSession, user_row, deposit) -> list[tuple[str, Decimal]]:
    """Apply every eligible, not-yet-granted deposit/welcome bonus for this
    deposit. Mutates user_row.main_wallet_balance, adds Transaction + UserBonus
    rows (caller commits). Returns [(offer_name, amount), ...]."""
    now = datetime.utcnow()
    applied: list[tuple[str, Decimal]] = []

    offers = (await db.execute(
        select(BonusOffer).where(
            BonusOffer.is_active == True,  # noqa: E712
            BonusOffer.bonus_type.in_(["deposit", "welcome"]),
            BonusOffer.min_deposit <= deposit.amount,
        )
    )).scalars().all()

    for offer in offers:
        if offer.starts_at and offer.starts_at > now:
            continue
        if offer.expires_at and offer.expires_at < now:
            continue

        # H-MONEY-2: one grant per (user, offer), ever.
        already = (await db.execute(
            select(UserBonus.id).where(
                UserBonus.user_id == user_row.id,
                UserBonus.offer_id == offer.id,
            ).limit(1)
        )).first()
        if already:
            continue

        if offer.percentage and offer.percentage > 0:
            amount = deposit.amount * offer.percentage / Decimal("100")
        elif offer.fixed_amount and offer.fixed_amount > 0:
            amount = offer.fixed_amount
        else:
            continue
        if offer.max_bonus and amount > offer.max_bonus:
            amount = offer.max_bonus

        user_row.main_wallet_balance = (user_row.main_wallet_balance or Decimal("0")) + amount
        db.add(Transaction(
            user_id=user_row.id,
            account_id=None,
            type="bonus",
            amount=amount,
            balance_after=user_row.main_wallet_balance,
            description=f"Bonus: {offer.name} ({offer.percentage or 0}%)",
            # A1 backstop next to the (user_id, offer_id) unique index.
            idempotency_key=f"bonus:{user_row.id}:{offer.id}",
        ))
        db.add(UserBonus(
            user_id=user_row.id,
            offer_id=offer.id,
            amount=amount,
            lots_required=offer.lots_required or Decimal("0"),
            status="active",
        ))
        applied.append((offer.name, amount))

    return applied


async def apply_signup_bonus(db: AsyncSession, user_row) -> list[tuple[str, Decimal]]:
    """Grant every eligible 'no_deposit' / signup bonus to a user. Idempotent:
    one grant per (user, offer) ever, same dedup rule as apply_deposit_bonus.

    Called from the email-verify path (email_otp_service) on first
    verification. A no-deposit offer requires a fixed_amount (percent of 0
    makes no sense — there is no deposit to multiply). Target audience is
    checked best-effort — "all" matches every user; anything else is left
    to future segmentation and skipped unless the user matches.
    """
    now = datetime.utcnow()
    applied: list[tuple[str, Decimal]] = []

    offers = (await db.execute(
        select(BonusOffer).where(
            BonusOffer.is_active == True,  # noqa: E712
            BonusOffer.bonus_type == "no_deposit",
        )
    )).scalars().all()

    for offer in offers:
        if offer.starts_at and offer.starts_at > now:
            continue
        if offer.expires_at and offer.expires_at < now:
            continue
        # Audience: "all" catches everyone; any other value is a future hook —
        # skip until we have real segments wired up, to avoid grant-leaks.
        if (offer.target_audience or "all").lower() != "all":
            continue
        if not offer.fixed_amount or offer.fixed_amount <= 0:
            continue

        # Dedup — unique index enforces this too, but the explicit check
        # avoids wasting an INSERT and lets us keep going on other offers.
        already = (await db.execute(
            select(UserBonus.id).where(
                UserBonus.user_id == user_row.id,
                UserBonus.offer_id == offer.id,
            ).limit(1)
        )).first()
        if already:
            continue

        amount = Decimal(str(offer.fixed_amount))
        if offer.max_bonus and amount > offer.max_bonus:
            amount = Decimal(str(offer.max_bonus))

        user_row.main_wallet_balance = (user_row.main_wallet_balance or Decimal("0")) + amount
        db.add(Transaction(
            user_id=user_row.id,
            account_id=None,
            type="bonus",
            amount=amount,
            balance_after=user_row.main_wallet_balance,
            description=f"Signup bonus: {offer.name}",
            idempotency_key=f"bonus:{user_row.id}:{offer.id}",
        ))
        db.add(UserBonus(
            user_id=user_row.id,
            offer_id=offer.id,
            amount=amount,
            lots_required=offer.lots_required or Decimal("0"),
            status="active",
        ))
        applied.append((offer.name, amount))

    return applied


async def apply_cashback_bonus(
    db: AsyncSession, user_row, position_id, lots_closed: Decimal,
) -> list[tuple[str, Decimal]]:
    """Grant per-lot cashback for every active 'cashback' offer on a trade close.

    Called from release_bonuses_after_trade. Dedups per (user, offer,
    position_id) so a partial-close doesn't double-grant — each closed
    position triggers at most one cashback row per offer. Cashback is
    credited immediately (status='released') since there is no wagering
    requirement; it's a rebate on volume already executed.
    """
    now = datetime.utcnow()
    applied: list[tuple[str, Decimal]] = []
    if not position_id or not lots_closed or lots_closed <= 0:
        return applied

    offers = (await db.execute(
        select(BonusOffer).where(
            BonusOffer.is_active == True,  # noqa: E712
            BonusOffer.bonus_type == "cashback",
        )
    )).scalars().all()

    for offer in offers:
        if offer.starts_at and offer.starts_at > now:
            continue
        if offer.expires_at and offer.expires_at < now:
            continue
        if (offer.target_audience or "all").lower() != "all":
            continue

        rate_per_lot = Decimal(str(offer.fixed_amount or 0))
        if rate_per_lot <= 0:
            continue

        # Dedup per closed position so partial-closes don't stack rebates.
        # idempotency_key on the Transaction row backs this up at the ledger.
        tx_key = f"cashback:{user_row.id}:{offer.id}:{position_id}"
        exists = (await db.execute(
            select(Transaction.id).where(Transaction.idempotency_key == tx_key).limit(1)
        )).first()
        if exists:
            continue

        amount = rate_per_lot * Decimal(str(lots_closed))
        if offer.max_bonus and amount > offer.max_bonus:
            amount = Decimal(str(offer.max_bonus))

        user_row.main_wallet_balance = (user_row.main_wallet_balance or Decimal("0")) + amount
        db.add(Transaction(
            user_id=user_row.id,
            account_id=None,
            type="bonus",
            amount=amount,
            balance_after=user_row.main_wallet_balance,
            description=f"Cashback: {offer.name} (${rate_per_lot}/lot × {lots_closed} lots)",
            reference_id=position_id,
            idempotency_key=tx_key,
        ))
        # Deliberately NO UserBonus row here. The user_bonuses table has a
        # (user_id, offer_id) unique index that would collide on the second
        # closed trade. Cashback is a per-trade rebate — the Transaction row
        # (with per-position idempotency_key) is the authoritative ledger
        # entry and keeps the credit withdrawable (no wagering lock).
        _ = now  # silence unused warning if datetime import gets pruned later
        applied.append((offer.name, amount))

    return applied
