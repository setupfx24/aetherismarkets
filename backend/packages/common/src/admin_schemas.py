"""Admin-specific Pydantic schemas — request/response models for the admin API."""
from datetime import datetime, date
from decimal import Decimal
from typing import Any
from pydantic import BaseModel, Field, field_validator

# C5: admin money amounts are Decimal (never float), finite, > 0, capped, and
# limited to the ledger's 8 decimal places (Numeric(18, 8)).
ADMIN_MAX_AMOUNT = Decimal("10000000")
# C2: bounds for admin edits of OPEN positions.
ADMIN_MAX_LOTS = 100


class AdminLoginRequest(BaseModel):
    email: str
    password: str


class AdminLoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    admin_id: str
    role: str
    first_name: str | None = None
    last_name: str | None = None


class AdminRefreshRequest(BaseModel):
    access_token: str


class DashboardStats(BaseModel):
    total_users: int = 0
    active_traders: int = 0
    deposits_today: float = 0
    withdrawals_today: float = 0
    platform_pnl: float = 0
    commission_paid: float = 0
    pending_deposits_count: int = 0
    open_tickets_count: int = 0


class DashboardRevenuePoint(BaseModel):
    date: str
    deposits: float = 0
    withdrawals: float = 0
    net: float = 0


class DashboardRevenueSeries(BaseModel):
    points: list[DashboardRevenuePoint] = []


class UserOut(BaseModel):
    id: str
    email: str
    phone: str | None = None
    first_name: str | None = None
    last_name: str | None = None
    date_of_birth: date | None = None
    country: str | None = None
    address: str | None = None
    # The users table has carried these since the profile form was built, but
    # they were never put on the admin payload, so support saw a street line
    # with no city, state or postcode next to it.
    city: str | None = None
    state: str | None = None
    postal_code: str | None = None
    # KYC identifiers. Aadhaar is exposed ONLY as the masked form
    # ("XXXX XXXX 1234") — the full number is not stored, so there is nothing
    # else to expose. PAN is a tax identifier and is shown in full.
    pan_number: str | None = None
    aadhaar_masked: str | None = None
    role: str
    status: str
    kyc_status: str
    is_demo: bool
    language: str | None = None
    theme: str | None = None
    trading_blocked_until: datetime | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None

    class Config:
        from_attributes = True


class AccountTypeIn(BaseModel):
    name: str
    description: str | None = None
    leverage_default: int = 100
    spread_markup_default: Decimal = Decimal("0")
    commission_default: Decimal = Decimal("0")
    minimum_deposit: Decimal = Decimal("0")
    swap_free: bool = False
    is_demo: bool = False
    is_active: bool = True


class AccountTypeOut(BaseModel):
    id: str
    name: str
    description: str | None = None
    leverage_default: int
    spread_markup_default: Decimal
    commission_default: Decimal
    minimum_deposit: Decimal
    swap_free: bool
    is_demo: bool
    is_active: bool
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class TradingAccountOut(BaseModel):
    id: str
    user_id: str
    account_group_id: str | None = None
    account_number: str
    balance: float
    credit: float
    equity: float
    margin_used: float
    free_margin: float
    margin_level: float
    leverage: int
    currency: str
    is_demo: bool
    is_active: bool
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class UserDetailOut(BaseModel):
    user: UserOut
    accounts: list[TradingAccountOut] = []
    total_deposit: float = 0
    total_withdrawal: float = 0
    total_trades: int = 0
    open_positions: int = 0


class PaginatedResponse(BaseModel):
    items: list[Any] = []
    total: int = 0
    page: int = 1
    per_page: int = 20


class FundRequest(BaseModel):
    account_id: str | None = None  # Optional: add_fund goes to main wallet; deduct_fund uses this as fallback
    amount: Decimal = Field(gt=0, le=ADMIN_MAX_AMOUNT, max_digits=18, decimal_places=8, allow_inf_nan=False)
    description: str | None = None
    # For deduct_fund only: "main_wallet" → deduct only from main wallet;
    # "trading_account" → deduct only from the given account_id; omit/None → try
    # main wallet first, fall back to the trading_account.
    source: str | None = None


class CreditRequest(BaseModel):
    account_id: str
    amount: Decimal = Field(gt=0, le=ADMIN_MAX_AMOUNT, max_digits=18, decimal_places=8, allow_inf_nan=False)
    description: str | None = None


class PositionOut(BaseModel):
    id: str
    account_id: str
    instrument_symbol: str | None = None
    side: str
    status: str
    lots: float
    open_price: float
    close_price: float | None = None
    stop_loss: float | None = None
    take_profit: float | None = None
    swap: float = 0
    commission: float = 0
    profit: float = 0
    comment: str | None = None
    is_admin_modified: bool = False
    created_at: datetime | None = None
    user_email: str | None = None
    # Owner id — lets the trades view flip the owner's book type (routing is
    # per-user, not per-position) without a second lookup.
    user_id: str | None = None
    account_number: str | None = None
    book_type: str | None = None       # 'A' (forwarded to LP) or 'B'
    is_demo: bool = False
    is_lp_forwarded: bool = False         # True when non-demo + book_type == 'A'
    # Instrument contract_size (units per 1 lot). Surfaced so the
    # admin trades page can compute live P&L from the streaming bid/ask
    # ticks using the SAME multiplier as the gateway, instead of the
    # per-symbol hardcoded fallback that produced 100× mismatches on
    # silver (XAGUSD: hardcoded 50 vs DB 5000).
    contract_size: float | None = None
    # Instrument pip_size + digits. Surfaced so the admin trades page shows
    # the spread in POINTS and the price at the right precision using the SAME
    # convention as the trader terminal, instead of a hardcoded ×100000 /
    # toFixed(5) that inflated gold's spread 1000× (XAUUSD: 150 pts shown as
    # 150000) and over-padded its price.
    pip_size: float | None = None
    digits: int | None = None
    # Temporary per-trade spread override (NULL = none). Surfaced so the admin
    # Edit modal shows the current override and the trader UI could badge it.
    spread_override: float | None = None
    spread_override_type: str | None = None

    class Config:
        from_attributes = True


class OrderOut(BaseModel):
    id: str
    account_id: str
    instrument_symbol: str | None = None
    order_type: str
    side: str
    status: str
    lots: float
    price: float | None = None
    stop_loss: float | None = None
    take_profit: float | None = None
    filled_price: float | None = None
    commission: float = 0
    swap: float = 0
    comment: str | None = None
    is_admin_created: bool = False
    created_at: datetime | None = None
    user_email: str | None = None
    account_number: str | None = None

    class Config:
        from_attributes = True


class TradeHistoryOut(BaseModel):
    id: str
    account_id: str
    instrument_symbol: str | None = None
    side: str
    lots: float
    open_price: float
    close_price: float
    # SL/TP that were set on the underlying Position when it closed.
    # Surfaced in history so support / client can see what limits the
    # trader had configured, even after the position is gone from the
    # Open Positions tab. Null when no SL/TP was set.
    stop_loss: float | None = None
    take_profit: float | None = None
    swap: float = 0
    commission: float = 0
    profit: float
    close_reason: str | None = "manual"
    # True when the position was opened by an AI strategy instance
    # (ai_strategy_trades link table). Without it the admin history view
    # had no way to tell a strategy's trade from a hand-placed one.
    is_ai: bool = False
    opened_at: datetime | None = None
    closed_at: datetime | None = None
    user_email: str | None = None
    account_number: str | None = None

    class Config:
        from_attributes = True


class ModifyPositionRequest(BaseModel):
    # C2: prices > 0, lots in (0, 100], everything finite. open_price / lots /
    # side / open_time changes additionally need a risk role (trade routes).
    stop_loss: float | None = Field(None, gt=0, allow_inf_nan=False)
    take_profit: float | None = Field(None, gt=0, allow_inf_nan=False)
    open_price: float | None = Field(None, gt=0, allow_inf_nan=False)
    commission: float | None = Field(None, allow_inf_nan=False)
    swap: float | None = Field(None, allow_inf_nan=False)
    lots: float | None = Field(None, gt=0, le=ADMIN_MAX_LOTS, allow_inf_nan=False)
    # Admin can flip side from buy→sell or sell→buy as a correction. When
    # set, the position direction is reversed and any open copy-trade
    # mirrors flip in sync so master and follower stay aligned. The
    # unrealized P&L sign reverses naturally on the next tick because
    # P&L is computed from side + current price each time.
    side: str | None = None  # "buy" or "sell"
    open_time: datetime | None = None
    # Temporary per-trade spread override. Present + a number sets it (applies to
    # THIS running trade's live quote + close while open); present + null clears
    # it (revert to config spread). Omitted = leave unchanged.
    spread_override: float | None = Field(None, allow_inf_nan=False)
    spread_override_type: str | None = None  # "pips" (default) | "percentage"
    reason: str | None = None


class ModifyHistoryRequest(BaseModel):
    """Edit a CLOSED trade (TradeHistory row).

    Any P&L change is applied to the account balance as a delta, mirroring how
    the original close credited it — no wallet Transaction row, exactly like a
    normal close, so the edit is invisible in the trader's transaction list.
    """
    open_price: float | None = None
    close_price: float | None = None
    lots: float | None = None
    commission: float | None = None
    swap: float | None = None
    side: str | None = None  # "buy" or "sell"
    opened_at: datetime | None = None
    closed_at: datetime | None = None
    reason: str | None = None


class ClosePositionRequest(BaseModel):
    # C2: omit to close at the fresh market quote. A supplied price needs a
    # risk role and (non-super_admin) must sit within 5% of a fresh quote.
    close_price: float | None = Field(None, gt=0, allow_inf_nan=False)
    reason: str | None = None


class CreateTradeRequest(BaseModel):
    account_id: str
    instrument_id: str | None = None
    symbol: str | None = None
    side: str
    lots: float
    price: float | None = None
    stop_loss: float | None = None
    take_profit: float | None = None
    comment: str | None = None


class BulkCreateTradeRequest(BaseModel):
    """Place the same trade across many accounts at once. Either pass an
    explicit list of account_ids (e.g. one live account per selected user)
    or set apply_to_all=True to broadcast to every active user's primary
    live account. Each account is processed independently — one failure
    doesn't roll back the rest."""
    account_ids: list[str] | None = None
    user_ids: list[str] | None = None  # alt form: server resolves to primary live account
    apply_to_all: bool = False
    instrument_id: str | None = None
    symbol: str | None = None
    side: str
    lots: float
    price: float | None = None
    stop_loss: float | None = None
    take_profit: float | None = None
    comment: str | None = None


class DepositOut(BaseModel):
    id: str
    user_id: str
    account_id: str | None = None
    amount: float
    currency: str
    method: str | None = None
    status: str
    transaction_id: str | None = None
    screenshot_url: str | None = None
    rejection_reason: str | None = None
    created_at: datetime | None = None
    user_email: str | None = None
    user_name: str | None = None

    class Config:
        from_attributes = True


class WithdrawalOut(BaseModel):
    id: str
    user_id: str
    account_id: str | None = None
    amount: float
    currency: str
    method: str | None = None
    status: str
    bank_details: dict | None = None
    crypto_address: str | None = None
    # Chain name captured at submit time (eth | bsc | tron | sol | …) so the
    # admin sees which network to send on without guessing from the address.
    wallet_chain_snapshot: str | None = None
    # Filled by admin via /mark-paid once the on-chain (or off-chain) payout
    # has been sent. Surfaces the explorer-linkable hash to the user.
    crypto_tx_hash: str | None = None
    rejection_reason: str | None = None
    created_at: datetime | None = None
    approved_at: datetime | None = None
    completed_at: datetime | None = None
    user_email: str | None = None
    user_name: str | None = None

    class Config:
        from_attributes = True


class RejectRequest(BaseModel):
    reason: str


class BankAccountIn(BaseModel):
    account_name: str | None = None
    account_number: str | None = None
    bank_name: str | None = None
    ifsc_code: str | None = None
    upi_id: str | None = None
    qr_code_url: str | None = None
    wallet_address: str | None = None
    tier: int = 1
    min_amount: float = 0
    max_amount: float = 999999999
    is_active: bool = True
    rotation_order: int = 0


class BankAccountOut(BaseModel):
    id: str
    account_name: str | None = None
    account_number: str | None = None
    bank_name: str | None = None
    ifsc_code: str | None = None
    upi_id: str | None = None
    qr_code_url: str | None = None
    wallet_address: str | None = None
    tier: int
    min_amount: float
    max_amount: float
    is_active: bool
    rotation_order: int
    last_used_at: datetime | None = None
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class ChargeConfigIn(BaseModel):
    scope: str
    segment_id: str | None = None
    instrument_id: str | None = None
    user_id: str | None = None
    account_group_id: str | None = None
    charge_type: str
    value: float
    is_enabled: bool = True


class ChargeConfigOut(BaseModel):
    id: str
    scope: str
    segment_id: str | None = None
    instrument_id: str | None = None
    user_id: str | None = None
    account_group_id: str | None = None
    charge_type: str
    value: float
    is_enabled: bool
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class SpreadConfigIn(BaseModel):
    scope: str
    segment_id: str | None = None
    instrument_id: str | None = None
    user_id: str | None = None
    account_group_id: str | None = None
    # user scope only: pin the override to ONE of the user's trading
    # accounts; None = all their accounts.
    trading_account_id: str | None = None
    spread_type: str
    value: float
    is_enabled: bool = True


class SpreadConfigOut(BaseModel):
    id: str
    scope: str
    segment_id: str | None = None
    instrument_id: str | None = None
    user_id: str | None = None
    account_group_id: str | None = None
    trading_account_id: str | None = None
    # Convenience for the admin UI (account picker label).
    trading_account_number: str | None = None
    spread_type: str
    value: float
    is_enabled: bool
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class SwapConfigIn(BaseModel):
    scope: str
    segment_id: str | None = None
    instrument_id: str | None = None
    user_id: str | None = None
    account_group_id: str | None = None
    swap_long: float = 0
    swap_short: float = 0
    triple_swap_day: int = 3
    swap_free: bool = False
    is_enabled: bool = True


class SwapConfigOut(BaseModel):
    id: str
    scope: str
    segment_id: str | None = None
    instrument_id: str | None = None
    user_id: str | None = None
    account_group_id: str | None = None
    swap_long: float
    swap_short: float
    triple_swap_day: int
    swap_free: bool
    is_enabled: bool
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class BulkChargeUpdate(BaseModel):
    configs: list[ChargeConfigIn]


class BulkSpreadUpdate(BaseModel):
    configs: list[SpreadConfigIn]


class BulkSwapUpdate(BaseModel):
    configs: list[SwapConfigIn]


class IBApplicationOut(BaseModel):
    id: str
    user_id: str
    status: str
    application_data: dict | None = None
    approved_by: str | None = None
    approved_at: datetime | None = None
    created_at: datetime | None = None
    user_email: str | None = None
    user_name: str | None = None

    class Config:
        from_attributes = True


class IBProfileOut(BaseModel):
    id: str
    user_id: str
    referral_code: str
    parent_ib_id: str | None = None
    level: int
    commission_plan_id: str | None = None
    custom_commission_per_lot: float | None = None
    custom_commission_per_trade: float | None = None
    total_earned: float
    pending_payout: float
    is_active: bool
    created_at: datetime | None = None
    user_email: str | None = None
    user_name: str | None = None
    referral_count: int = 0

    class Config:
        from_attributes = True


# C3: IB commission / CPA / MLM bounds.
IB_MAX_COMMISSION_PER_LOT = 1000
IB_MAX_COMMISSION_PER_TRADE = 1000
IB_MAX_CPA_PER_DEPOSIT = 10000
IB_MAX_MLM_LEVELS = 20


def _validate_mlm_distribution(v):
    if not isinstance(v, list):
        raise ValueError("mlm_distribution must be a list of percentages")
    if len(v) > IB_MAX_MLM_LEVELS:
        raise ValueError(f"mlm_distribution supports at most {IB_MAX_MLM_LEVELS} levels")
    out = []
    for x in v:
        if isinstance(x, bool):
            raise ValueError("mlm_distribution entries must be numbers")
        try:
            n = float(x)
        except (TypeError, ValueError):
            raise ValueError("mlm_distribution entries must be numbers")
        if not (0 <= n <= 100) or n != int(n):
            raise ValueError("each mlm_distribution entry must be a whole percentage 0-100")
        out.append(int(n))
    if sum(out) > 100:
        raise ValueError("mlm_distribution must not total more than 100%")
    return out


class UpdateIBCommissionIn(BaseModel):
    commission_plan_id: str | None = None
    custom_commission_per_lot: float | None = Field(None, ge=0, le=IB_MAX_COMMISSION_PER_LOT, allow_inf_nan=False)
    custom_commission_per_trade: float | None = Field(None, ge=0, le=IB_MAX_COMMISSION_PER_TRADE, allow_inf_nan=False)


class RejectIBIn(BaseModel):
    reason: str


class IBCommissionPlanOut(BaseModel):
    id: str
    name: str
    is_default: bool
    commission_per_lot: float
    commission_per_trade: float
    spread_share_pct: float
    cpa_per_deposit: float
    mlm_levels: int
    mlm_distribution: list
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class IBCommissionPlanIn(BaseModel):
    name: str
    is_default: bool = False
    commission_per_lot: float = Field(0, ge=0, le=IB_MAX_COMMISSION_PER_LOT, allow_inf_nan=False)
    commission_per_trade: float = Field(0, ge=0, le=IB_MAX_COMMISSION_PER_TRADE, allow_inf_nan=False)
    spread_share_pct: float = Field(0, ge=0, le=100, allow_inf_nan=False)
    cpa_per_deposit: float = Field(0, ge=0, le=IB_MAX_CPA_PER_DEPOSIT, allow_inf_nan=False)
    mlm_levels: int = Field(5, ge=1, le=IB_MAX_MLM_LEVELS)
    mlm_distribution: list = [40, 25, 15, 10, 10]

    @field_validator("mlm_distribution")
    @classmethod
    def _check_dist(cls, v):
        return _validate_mlm_distribution(v)


class MLMConfigOut(BaseModel):
    mlm_levels: int = 5
    mlm_distribution: list = []


class MLMConfigIn(BaseModel):
    mlm_levels: int = Field(ge=1, le=IB_MAX_MLM_LEVELS)
    mlm_distribution: list

    @field_validator("mlm_distribution")
    @classmethod
    def _check_dist(cls, v):
        return _validate_mlm_distribution(v)


class MasterAccountOut(BaseModel):
    id: str
    user_id: str
    account_id: str
    status: str
    master_type: str | None = None
    performance_fee_pct: float
    management_fee_pct: float
    admin_commission_pct: float
    max_investors: int
    description: str | None = None
    min_investment: float
    total_return_pct: float
    max_drawdown_pct: float
    sharpe_ratio: float
    followers_count: int
    created_at: datetime | None = None
    user_email: str | None = None
    user_name: str | None = None

    class Config:
        from_attributes = True


class AnalyticsDashboard(BaseModel):
    total_revenue: float = 0
    total_commission: float = 0
    total_swap: float = 0
    total_deposits: float = 0
    total_withdrawals: float = 0
    net_deposits: float = 0
    profitable_users_count: int = 0
    losing_users_count: int = 0
    total_open_positions: int = 0
    total_exposure: float = 0


class ExposureItem(BaseModel):
    instrument_symbol: str
    net_lots: float
    buy_lots: float
    sell_lots: float
    buy_positions: int
    sell_positions: int


class BonusOfferIn(BaseModel):
    # C3: bounded so a typo (or a compromised marketing login) can't mint a
    # 10000% / $1e12 bonus.
    name: str = Field(min_length=1, max_length=200)
    bonus_type: str | None = None
    percentage: float | None = Field(None, ge=0, le=200, allow_inf_nan=False)
    fixed_amount: float | None = Field(None, ge=0, le=100000, allow_inf_nan=False)
    min_deposit: float = Field(0, ge=0, le=10000000, allow_inf_nan=False)
    max_bonus: float | None = Field(None, ge=0, le=1000000, allow_inf_nan=False)
    lots_required: float = Field(0, ge=0, le=1000000, allow_inf_nan=False)
    target_audience: str = "all"
    starts_at: datetime | None = None
    expires_at: datetime | None = None
    is_active: bool = True


class BonusOfferOut(BaseModel):
    id: str
    name: str
    bonus_type: str | None = None
    percentage: float | None = None
    fixed_amount: float | None = None
    min_deposit: float
    max_bonus: float | None = None
    lots_required: float
    target_audience: str
    starts_at: datetime | None = None
    expires_at: datetime | None = None
    is_active: bool
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class UserBonusOut(BaseModel):
    id: str
    user_id: str
    account_id: str | None = None
    offer_id: str | None = None
    amount: float
    lots_traded: float
    lots_required: float
    status: str
    released_at: datetime | None = None
    expires_at: datetime | None = None
    created_at: datetime | None = None
    user_email: str | None = None
    offer_name: str | None = None

    class Config:
        from_attributes = True


class BannerIn(BaseModel):
    title: str | None = None
    image_url: str
    link_url: str | None = None
    target_page: str = "dashboard"
    position: str = "top"
    target_audience: str = "all"
    priority: int = 0
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    is_active: bool = True


class BannerOut(BaseModel):
    id: str
    title: str | None = None
    image_url: str
    link_url: str | None = None
    target_page: str
    position: str
    target_audience: str
    priority: int
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    is_active: bool
    click_count: int
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class TicketOut(BaseModel):
    id: str
    user_id: str
    subject: str
    status: str
    priority: str
    assigned_to: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    user_email: str | None = None
    user_name: str | None = None
    message_count: int = 0

    class Config:
        from_attributes = True


class TicketMessageOut(BaseModel):
    id: str
    ticket_id: str
    sender_id: str
    message: str
    attachments: list | None = None
    is_admin: bool
    created_at: datetime | None = None
    sender_name: str | None = None

    class Config:
        from_attributes = True


class TicketDetailOut(BaseModel):
    ticket: TicketOut
    messages: list[TicketMessageOut] = []


class TicketReplyRequest(BaseModel):
    message: str
    attachments: list | None = None


class TicketStatusUpdate(BaseModel):
    status: str


class TicketAssignRequest(BaseModel):
    admin_id: str


class EmployeeIn(BaseModel):
    email: str
    password: str | None = None
    first_name: str | None = None
    last_name: str | None = None
    full_name: str | None = None
    role: str
    phone: str | None = None


class EmployeeUpdate(BaseModel):
    first_name: str | None = None
    last_name: str | None = None
    role: str | None = None
    is_active: bool | None = None


class EmployeeOut(BaseModel):
    id: str
    user_id: str
    role: str
    is_active: bool
    created_at: datetime | None = None
    email: str | None = None
    first_name: str | None = None
    last_name: str | None = None

    class Config:
        from_attributes = True


class AuditLogOut(BaseModel):
    id: str
    admin_id: str
    action: str
    entity_type: str | None = None
    entity_id: str | None = None
    old_values: dict | None = None
    new_values: dict | None = None
    ip_address: str | None = None
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class UserAuditLogOut(BaseModel):
    id: str
    user_id: str
    user_email: str | None = None
    user_name: str | None = None
    action_type: str
    ip_address: str | None = None
    device_info: str | None = None
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class AdminAuditLogOut(BaseModel):
    id: str
    admin_id: str | None = None
    admin_email: str | None = None
    admin_name: str | None = None
    action: str
    entity_type: str | None = None
    entity_id: str | None = None
    old_values: dict | None = None
    new_values: dict | None = None
    ip_address: str | None = None
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class SystemSettingOut(BaseModel):
    key: str
    value: Any
    description: str | None = None
    updated_at: datetime | None = None

    class Config:
        from_attributes = True


class SystemSettingUpdate(BaseModel):
    settings: dict[str, Any]


class TransactionOut(BaseModel):
    id: str
    user_id: str
    account_id: str | None = None
    type: str
    amount: float
    balance_after: float | None = None
    description: str | None = None
    created_at: datetime | None = None

    class Config:
        from_attributes = True


class AdminTransactionOut(BaseModel):
    id: str
    user_id: str | None = None
    account_id: str | None = None
    type: str
    amount: float
    balance_after: float | None = None
    reference_id: str | None = None
    description: str | None = None
    created_by: str | None = None
    created_at: datetime | None = None
    user_email: str | None = None
    user_name: str | None = None
    account_number: str | None = None
    admin_email: str | None = None
    admin_name: str | None = None

    class Config:
        from_attributes = True
