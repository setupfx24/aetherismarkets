"""Trading-account + order + position Pydantic schemas."""
from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field


class TradingAccountResponse(BaseModel):
    id: UUID
    account_number: str
    balance: Decimal
    credit: Decimal
    equity: Decimal
    margin_used: Decimal
    free_margin: Decimal
    margin_level: Decimal
    leverage: int
    currency: str
    is_demo: bool
    is_active: bool

    class Config:
        from_attributes = True


class AccountSummary(BaseModel):
    balance: Decimal
    credit: Decimal
    equity: Decimal
    margin_used: Decimal
    free_margin: Decimal
    margin_level: Decimal
    unrealized_pnl: Decimal
    open_positions_count: int


class PlaceOrderRequest(BaseModel):
    account_id: UUID
    symbol: str
    order_type: str = Field(..., pattern="^(market|limit|stop|stop_limit)$")
    side: str = Field(..., pattern="^(buy|sell)$")
    lots: Decimal = Field(gt=0, le=100)
    price: Decimal | None = None
    stop_loss: Decimal | None = None
    take_profit: Decimal | None = None
    stop_limit_price: Decimal | None = None
    comment: str | None = None
    magic_number: int | None = None


class ModifyOrderRequest(BaseModel):
    stop_loss: Decimal | None = None
    take_profit: Decimal | None = None
    price: Decimal | None = None
    lots: Decimal | None = Field(None, gt=0, le=100)


class OrderResponse(BaseModel):
    id: UUID
    account_id: UUID
    symbol: str
    order_type: str
    side: str
    status: str
    lots: Decimal
    price: Decimal | None
    stop_loss: Decimal | None
    take_profit: Decimal | None
    filled_price: Decimal | None
    commission: Decimal
    swap: Decimal
    comment: str | None
    created_at: datetime

    class Config:
        from_attributes = True


class PositionResponse(BaseModel):
    id: UUID
    account_id: UUID
    symbol: str
    side: str
    lots: Decimal
    open_price: Decimal
    current_price: Decimal | None = None
    stop_loss: Decimal | None
    take_profit: Decimal | None
    swap: Decimal
    commission: Decimal
    profit: Decimal
    created_at: datetime

    class Config:
        from_attributes = True


class ClosePositionRequest(BaseModel):
    lots: Decimal | None = Field(None, gt=0, le=100)


class ModifyPositionRequest(BaseModel):
    stop_loss: Decimal | None = None
    take_profit: Decimal | None = None
