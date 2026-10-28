"""Market-data + instrument response Pydantic schemas."""
from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel


class TickData(BaseModel):
    symbol: str
    bid: float
    ask: float
    timestamp: str
    spread: float
    # Server publish time (epoch ms) + stale-refresher marker. Optional so old
    # payloads still validate; carried so clients can freshness-guard ticks.
    ts_ms: int | None = None
    stale: bool | None = None


class OHLCVBar(BaseModel):
    time: datetime
    open: float
    high: float
    low: float
    close: float
    volume: float


class InstrumentResponse(BaseModel):
    id: UUID
    symbol: str
    display_name: str | None
    segment: str | None
    base_currency: str | None = None
    quote_currency: str | None = None
    digits: int
    pip_size: Decimal
    min_lot: Decimal
    max_lot: Decimal
    lot_step: Decimal
    contract_size: Decimal
    margin_rate: Decimal
    is_active: bool

    class Config:
        from_attributes = True
