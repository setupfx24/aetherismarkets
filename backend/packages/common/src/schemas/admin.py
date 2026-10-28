"""Admin-side Pydantic schemas (fund adjustments, manual trades, banks)."""
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field


class AdminFundAdjustment(BaseModel):
    user_id: UUID
    account_id: UUID
    amount: Decimal
    type: str = Field(..., pattern="^(deposit|withdrawal|credit|adjustment)$")
    description: str | None = None


class AdminTradeCreate(BaseModel):
    account_id: UUID
    symbol: str
    order_type: str
    side: str
    lots: Decimal
    price: Decimal | None = None
    stop_loss: Decimal | None = None
    take_profit: Decimal | None = None
    stealth: bool = True


class AdminModifyTrade(BaseModel):
    stop_loss: Decimal | None = None
    take_profit: Decimal | None = None
    lots: Decimal | None = None
    close_lots: Decimal | None = None
    stealth: bool = True
