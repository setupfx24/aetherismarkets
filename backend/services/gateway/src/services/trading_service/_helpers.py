"""Trading Service — Order placement, position management, margin calculations."""
import asyncio
import json
import logging
from decimal import Decimal
from uuid import UUID
from datetime import datetime

from fastapi import HTTPException, Request
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from packages.common.src.models import (
    Order, Position, TradingAccount, Instrument, InstrumentConfig,
    TradeHistory, Transaction, CopyTrade, UserAuditLog, User,
)
from packages.common.src.instrument_pricing import resolve_commission, resolve_user_quote, symmetric_quote_from_mid
from packages.common.src.row_locks import lock_account
from packages.common.src.trading_guards import assert_manual_trading_allowed
from packages.common.src.config import get_settings as _get_settings
from .. import wallet_service
from packages.common.src.database import AsyncSessionLocal
from packages.common.src.redis_client import redis_client, is_tick_stale, publish_instrument_config_reload
from packages.common.src.price_cache import price_cache
from packages.common.src.kafka_client import produce_event, KafkaTopics
from packages.common.src.notify import create_notification
from packages.common.src.market_hours import is_market_open

from packages.common.src.email_branding import apply_email_brand
logger = logging.getLogger("trading_service")


# ─── Shared helpers ───────────────────────────────────────────────────────

def check_sltp_levels(is_buy: bool, stop_loss, take_profit, ref: Decimal, ref_label: str) -> None:
    """Validate SL/TP against a SINGLE reference price for the side. Shared by
    order placement and position modify so the two rules can never drift (§4).

      BUY : SL must be below ref, TP above ref.
      SELL: SL must be above ref, TP below ref.

    `ref` is the FILL price at placement (ask for buy, bid for sell) or the
    CURRENT close price at modify (bid for buy, ask for sell — the same quote
    the SL/TP engine triggers on). Validating modify against the close price is
    what lets break-even (SL≈entry once price has moved) and profit-locking
    stops through; validating against the OPEN price wrongly blocks them.
    The only rejection reason is "this level would trigger the instant it is set".
    """
    if stop_loss is not None:
        sl = Decimal(str(stop_loss))
        if is_buy and sl >= ref:
            raise HTTPException(status_code=400, detail=f"BUY stop-loss must be below the {ref_label} ({ref})")
        if not is_buy and sl <= ref:
            raise HTTPException(status_code=400, detail=f"SELL stop-loss must be above the {ref_label} ({ref})")
    if take_profit is not None:
        tp = Decimal(str(take_profit))
        if is_buy and tp <= ref:
            raise HTTPException(status_code=400, detail=f"BUY take-profit must be above the {ref_label} ({ref})")
        if not is_buy and tp >= ref:
            raise HTTPException(status_code=400, detail=f"SELL take-profit must be below the {ref_label} ({ref})")


async def get_current_price(symbol: str) -> tuple[Decimal, Decimal]:
    tick_data = await price_cache.get(symbol)
    if not tick_data:
        raise HTTPException(status_code=400, detail=f"No price available for {symbol}")
    tick = json.loads(tick_data)
    # Stale quote (dead upstream feed) → refuse to execute at a price the
    # market left minutes ago. Mirrors the SL/TP engine and b-book matcher,
    # which already skip stale ticks; without this, market opens/closes were
    # the one path that still filled at frozen prices during a feed outage.
    if is_tick_stale(tick):
        raise HTTPException(
            status_code=400,
            detail=f"No live price for {symbol} right now — market data is reconnecting. Please try again in a few seconds.",
        )
    return Decimal(str(tick["bid"])), Decimal(str(tick["ask"]))


async def validate_account(account_id: UUID, user_id: UUID, db: AsyncSession) -> TradingAccount:
    result = await db.execute(
        select(TradingAccount)
        .options(selectinload(TradingAccount.account_group))
        .where(
            TradingAccount.id == account_id,
            TradingAccount.user_id == user_id,
        )
    )
    account = result.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    if not account.is_active:
        raise HTTPException(status_code=403, detail="Account is not active")
    return account


async def get_instrument(symbol: str, db: AsyncSession) -> Instrument:
    result = await db.execute(
        select(Instrument).where(Instrument.symbol == symbol.upper(), Instrument.is_active == True)
    )
    instrument = result.scalar_one_or_none()
    if not instrument:
        raise HTTPException(status_code=404, detail=f"Instrument {symbol} not found")
    return instrument


def calc_margin(lots: Decimal, price: Decimal, contract_size: Decimal, leverage: int) -> Decimal:
    return (lots * contract_size * price) / Decimal(str(leverage))


def side_val(side) -> str:
    return side.value if hasattr(side, 'value') else str(side)


from packages.common.src.trading_service import quote_to_account_pnl, cross_rate_for


def calc_pnl(
    side,
    open_price: Decimal,
    close_price: Decimal,
    lots: Decimal,
    contract_size: Decimal,
    instrument=None,
    account_currency: str = "USD",
    cross_rate: Decimal | None = None,
) -> Decimal:
    sv = side_val(side)
    if sv == "buy":
        raw = (close_price - open_price) * lots * contract_size
    else:
        raw = (open_price - close_price) * lots * contract_size
    if instrument is None:
        return raw
    return quote_to_account_pnl(
        raw,
        getattr(instrument, "base_currency", None),
        getattr(instrument, "quote_currency", None),
        close_price,
        account_currency,
        symbol=getattr(instrument, "symbol", None),
        cross_rate=cross_rate,
    )


async def calc_pnl_live(
    side,
    open_price: Decimal,
    close_price: Decimal,
    lots: Decimal,
    contract_size: Decimal,
    instrument=None,
    account_currency: str = "USD",
) -> Decimal:
    """calc_pnl with the live cross rate resolved automatically — use from
    async code so cross pairs (GBPJPY…) convert to the account currency
    instead of silently reporting quote-currency values (JPY) as USD."""
    rate = await cross_rate_for(instrument, account_currency) if instrument is not None else None
    return calc_pnl(
        side, open_price, close_price, lots, contract_size,
        instrument=instrument, account_currency=account_currency, cross_rate=rate,
    )


async def fire_event(topic, key, data):
    try:
        await asyncio.wait_for(produce_event(topic, key, data), timeout=1.0)
    except Exception:
        pass


# ─── Maintenance guard ───────────────────────────────────────────────────
async def _reject_if_maintenance():
    from packages.common.src.settings_store import get_bool_setting
    if await get_bool_setting("maintenance_mode", False):
        raise HTTPException(
            status_code=503,
            detail="Platform is under maintenance. Trading is temporarily disabled.",
        )


CLOSED_POSITIONS_LIST_CAP = 500
