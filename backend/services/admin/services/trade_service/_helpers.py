"""Admin Trades Service — positions, orders, history, modify, close, create stealth trade."""
import json
import os
import uuid
from datetime import datetime
from decimal import Decimal

import redis.asyncio as aioredis
from fastapi import HTTPException
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    User, TradingAccount, Position, Order, Instrument, TradeHistory,
    PositionStatus, OrderStatus, OrderType, OrderSide, Transaction, CopyTrade,
)
from packages.common.src.admin_schemas import (
    PositionOut, OrderOut, TradeHistoryOut, PaginatedResponse,
    ModifyPositionRequest, ClosePositionRequest, CreateTradeRequest,
    BulkCreateTradeRequest, ModifyHistoryRequest,
)
from packages.common.src.database import AsyncSessionLocal
from packages.common.src.instrument_pricing import resolve_commission
from packages.common.src.redis_client import publish_instrument_config_reload, is_tick_stale
from dependencies import write_audit_log

# Admin uses Redis db 1, but market ticks are on db 0 (gateway).
# Use db 0 explicitly for price reads.
_redis_url = os.getenv("REDIS_URL", "redis://redis:6379/0")
_redis = aioredis.from_url(_redis_url, decode_responses=True)
_redis_prices = aioredis.from_url(_redis_url.rsplit("/", 1)[0] + "/0", decode_responses=True)


async def _get_live_price(symbol: str) -> dict | None:
    try:
        data = await _redis_prices.get(f"tick:{symbol}")
        if data:
            return json.loads(data)
    except Exception:
        pass
    return None


# C2: an admin-supplied close price must sit within this fraction of a fresh
# market quote (super_admin exempt).
ADMIN_CLOSE_PRICE_BAND = Decimal("0.05")


async def _fresh_close_quote(symbol: str | None, side_val: str) -> Decimal | None:
    """The price a market close would book right now (bid for a buy, ask for a
    sell), or None when there is no FRESH quote (missing, flagged stale, or
    older than the staleness window)."""
    if not symbol:
        return None
    tick = await _get_live_price(symbol)
    if not tick or is_tick_stale(tick):
        return None
    raw = tick.get("bid") if side_val == "buy" else tick.get("ask")
    try:
        px = Decimal(str(raw))
    except Exception:
        return None
    if not px.is_finite() or px <= 0:
        return None
    return px


def _same_minute(a, b) -> bool:
    """Compare two datetimes at minute precision, tz-insensitively (the admin
    UI's datetime-local input has no seconds, and created_at may be naive)."""
    if a is None or b is None:
        return a is b
    from datetime import timezone as _tz

    def _norm(d):
        if d.tzinfo is not None:
            d = d.astimezone(_tz.utc).replace(tzinfo=None)
        return d.replace(second=0, microsecond=0)
    return _norm(a) == _norm(b)



