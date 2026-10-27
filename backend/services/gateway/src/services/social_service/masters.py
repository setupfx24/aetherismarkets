"""Social Trading Service — Leaderboard, copy trading, MAM/PAMM, followers."""
from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select, func, extract
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.models import (
    MasterAccount, InvestorAllocation, CopyTrade,
    TradingAccount, User, Position, TradeHistory, AllocationCopyType, Transaction,
    Referral, Instrument,
)
from packages.common.src.row_locks import lock_user, lock_account
from packages.common.src.money_guards import spendable_main_wallet
from packages.common.src.trading_guards import copy_subaccount_leverage

from ._helpers import (
    _display_name, _gen_investor_account_number, _mask_email, _pool_value_with_floating,
    COPY_TRADE_LEVEL_PCT, COPY_TRADE_NETWORK_SHARE,
    MASTER_MIN_ACTIVE_DAYS, MASTER_MIN_TRADES, MASTER_MIN_VOLUME_USD,
)


async def check_master_eligibility(user_id: UUID, db: AsyncSession) -> dict:
    """Compute the four eligibility metrics + a per-criterion pass flag.

    Volume is sum(lots × open_price × 100k) over closed trades — same notional
    convention used elsewhere (see stats_engine). All checks consider live
    accounts only; demo trades don't count toward eligibility.
    """
    # Live trading accounts only.
    accounts_q = await db.execute(
        select(TradingAccount.id)
        .where(
            TradingAccount.user_id == user_id,
            TradingAccount.is_demo.is_(False),
        )
    )
    account_ids = [row[0] for row in accounts_q.all()]

    if not account_ids:
        return {
            "active_days": 0, "active_days_required": MASTER_MIN_ACTIVE_DAYS, "active_days_ok": False,
            "profitable": False, "profitable_ok": False, "total_pnl_usd": 0.0,
            "trade_volume_usd": 0.0, "trade_volume_required": float(MASTER_MIN_VOLUME_USD), "trade_volume_ok": False,
            "trade_count": 0, "trade_count_required": MASTER_MIN_TRADES, "trade_count_ok": False,
            "all_passed": False,
        }

    stats_q = await db.execute(
        select(
            func.count().label("cnt"),
            func.coalesce(func.sum(TradeHistory.profit), 0).label("pnl"),
            func.coalesce(
                func.sum(TradeHistory.lots * TradeHistory.open_price * 100000),
                0,
            ).label("volume"),
            func.min(TradeHistory.closed_at).label("first_close"),
        )
        .where(TradeHistory.account_id.in_(account_ids))
    )
    row = stats_q.one()
    trade_count = int(row.cnt or 0)
    total_pnl = Decimal(str(row.pnl or 0))
    volume = Decimal(str(row.volume or 0))
    first_close = row.first_close

    if first_close is not None:
        if first_close.tzinfo is None:
            first_close = first_close.replace(tzinfo=timezone.utc)
        active_days = max(0, (datetime.now(timezone.utc) - first_close).days)
    else:
        active_days = 0

    profitable = total_pnl > 0
    return {
        "active_days": active_days,
        "active_days_required": MASTER_MIN_ACTIVE_DAYS,
        "active_days_ok": active_days >= MASTER_MIN_ACTIVE_DAYS,
        "profitable": profitable,
        "profitable_ok": profitable,
        "total_pnl_usd": float(total_pnl),
        "trade_volume_usd": float(volume),
        "trade_volume_required": float(MASTER_MIN_VOLUME_USD),
        "trade_volume_ok": volume >= MASTER_MIN_VOLUME_USD,
        "trade_count": trade_count,
        "trade_count_required": MASTER_MIN_TRADES,
        "trade_count_ok": trade_count >= MASTER_MIN_TRADES,
        "all_passed": (
            active_days >= MASTER_MIN_ACTIVE_DAYS
            and profitable
            and volume >= MASTER_MIN_VOLUME_USD
            and trade_count >= MASTER_MIN_TRADES
        ),
    }


async def apply_as_master(
    user_id: UUID,
    db: AsyncSession,
    *,
    master_type: str = "signal_provider",
    description: str | None = None,
    performance_fee_pct: Decimal = Decimal("25"),
    management_fee_pct: Decimal = Decimal("0"),
    min_investment: Decimal = Decimal("100"),
    max_investors: int = 100,
    external_pnl_url: str | None = None,
) -> dict:
    """Apply as a Master Trader. Either eligibility passes (auto-create
    pending application) or an external_pnl_url is supplied for admin review.
    Reuses the existing become_provider() to write the row so all of the
    existing admin-approval plumbing keeps working unchanged."""
    if not external_pnl_url:
        elig = await check_master_eligibility(user_id, db)
        if not elig["all_passed"]:
            raise HTTPException(
                status_code=400,
                detail={
                    "code": "not_eligible",
                    "eligibility": elig,
                },
            )
    strategy_info = None
    if external_pnl_url:
        strategy_info = {"external_pnl_url": external_pnl_url}
    return await become_provider(
        account_id=None,
        master_type=master_type,
        description=description,
        performance_fee_pct=performance_fee_pct,
        management_fee_pct=management_fee_pct,
        min_investment=min_investment,
        max_investors=max_investors,
        user_id=user_id,
        db=db,
        strategy_info=strategy_info,
    )


async def become_provider(
    account_id: UUID | None, master_type: str, description: str | None,
    performance_fee_pct: Decimal, management_fee_pct: Decimal,
    min_investment: Decimal, max_investors: int,
    user_id: UUID, db: AsyncSession,
    strategy_info: dict | None = None,
) -> dict:
    # Retired "mamm" master type — callers that still send it get remapped
    # to signal_provider so no new MAMM rows are created. Users may hold one
    # PAMM and one signal_provider application simultaneously.
    if master_type == "mamm":
        master_type = "signal_provider"
    normalized_type = master_type if master_type in ("signal_provider", "pamm") else "signal_provider"

    existing = await db.execute(
        select(MasterAccount).where(
            MasterAccount.user_id == user_id,
            MasterAccount.master_type == normalized_type,
            MasterAccount.status.in_(["pending", "approved", "active"]),
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="You already have a provider application of this type")

    # If the user picked an existing live account as the master account,
    # validate ownership and constraints up-front. Demo accounts can't be
    # master accounts, and an account already used by another master row
    # is off-limits. When account_id is None the admin auto-creates a
    # dedicated pool account at approval time.
    if account_id is not None:
        acc_q = await db.execute(
            select(TradingAccount).where(TradingAccount.id == account_id)
        )
        acc = acc_q.scalar_one_or_none()
        if not acc or acc.user_id != user_id:
            raise HTTPException(status_code=400, detail="Account not found or not yours")
        if acc.is_demo:
            raise HTTPException(status_code=400, detail="Demo accounts can't be used as a master account")
        in_use_q = await db.execute(
            select(MasterAccount.id).where(
                MasterAccount.account_id == account_id,
                MasterAccount.status.in_(["pending", "approved", "active"]),
            )
        )
        if in_use_q.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="This account is already linked to another master application")

    master = MasterAccount(
        user_id=user_id, account_id=account_id, status="pending",
        master_type=normalized_type,
        performance_fee_pct=performance_fee_pct, management_fee_pct=management_fee_pct,
        min_investment=min_investment, max_investors=max_investors, description=description,
        strategy_info=strategy_info,
    )
    db.add(master)
    await db.commit()
    await db.refresh(master)

    # Notify every admin so the master queue gets attention.
    try:
        from packages.common.src.notify import notify_all_admins
        user_q = await db.execute(select(User).where(User.id == user_id))
        user_row = user_q.scalar_one_or_none()
        await notify_all_admins(
            db,
            title="New Trade Master application",
            message=(
                f"{user_row.email if user_row else 'A user'} has applied to "
                f"become a {normalized_type} master."
            ),
            notif_type="system",
            action_url="/social",
        )
        await db.commit()
    except Exception:  # pragma: no cover
        pass

    return {
        "id": str(master.id),
        "status": master.status,
        "account_number": None,
        "message": "Application submitted — your pool trading account will be created after admin approval.",
    }


async def distribute_copy_trade_platform_fee(
    db: AsyncSession,
    *,
    follower_user_id: UUID,
    platform_fee: Decimal,
    reference_id: UUID,
) -> Decimal:
    """Walk up to 10 levels from the follower and credit each ancestor in
    USD (added to main_wallet_balance). Returns the total amount paid out
    so the caller can subtract it from platform retained earnings if
    they want exact accounting.

    The pool here is `platform_fee × 50%` — the other 50% stays as
    platform profit (already credited via credit_admin_fee on the call
    site)."""
    if platform_fee <= 0:
        return Decimal("0")
    pool = (Decimal(str(platform_fee)) * COPY_TRADE_NETWORK_SHARE).quantize(Decimal("0.01"))
    if pool <= 0:
        return Decimal("0")

    paid_out = Decimal("0")
    current = follower_user_id
    visited: set = set()
    for level_idx in range(10):
        row = (await db.execute(
            select(Referral).where(Referral.referred_id == current).limit(1)
        )).scalar_one_or_none()
        if row is None:
            break
        ancestor_id = row.referrer_id
        if ancestor_id in visited or ancestor_id == follower_user_id:
            break
        visited.add(ancestor_id)

        share = COPY_TRADE_LEVEL_PCT[level_idx]
        payout = (pool * share).quantize(Decimal("0.01"))
        if payout <= 0:
            current = ancestor_id
            continue

        anc = (await db.execute(
            select(User).where(User.id == ancestor_id).with_for_update().execution_options(populate_existing=True)
        )).scalar_one_or_none()
        if anc is None:
            break
        anc.main_wallet_balance = Decimal(str(anc.main_wallet_balance or 0)) + payout
        paid_out += payout
        current = ancestor_id
    return paid_out


async def my_provider_stats(user_id: UUID, db: AsyncSession, master_type: str | None = None) -> dict:
    filters = [MasterAccount.user_id == user_id]
    # Exact-type match — a user can hold one PAMM master AND one MAM master
    # simultaneously, and each page must see only its own application.
    if master_type in ("signal_provider", "pamm", "mamm"):
        filters.append(MasterAccount.master_type == master_type)
    result = await db.execute(
        select(MasterAccount).where(*filters).order_by(MasterAccount.created_at.desc())
    )
    master = result.scalars().first()
    if not master:
        raise HTTPException(status_code=404, detail="You are not a signal provider")

    investor_result = await db.execute(
        select(
            func.count().label("count"),
            func.coalesce(func.sum(InvestorAllocation.allocation_amount), 0).label("total_aum"),
            func.coalesce(func.sum(InvestorAllocation.total_profit), 0).label("total_investor_profit"),
        ).where(
            InvestorAllocation.master_id == master.id,
            InvestorAllocation.status == "active",
        )
    )
    inv_stats = investor_result.one()

    trades_result = await db.execute(
        select(func.count(), func.sum(TradeHistory.profit)).where(
            TradeHistory.account_id == master.account_id,
        )
    )
    trades_row = trades_result.one()

    # Win rate
    wins_q = await db.execute(
        select(func.count()).where(
            TradeHistory.account_id == master.account_id,
            TradeHistory.profit > 0,
        )
    )
    wins = wins_q.scalar() or 0
    total_trades_count = trades_row[0] or 0
    win_rate = (wins / total_trades_count * 100) if total_trades_count > 0 else 0

    # Today's trades
    from datetime import datetime, timezone
    today_start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    today_trades_q = await db.execute(
        select(func.count(), func.coalesce(func.sum(TradeHistory.profit), 0)).where(
            TradeHistory.account_id == master.account_id,
            TradeHistory.closed_at >= today_start,
        )
    )
    today_row = today_trades_q.one()

    # Open positions count
    open_pos_q = await db.execute(
        select(func.count()).where(
            Position.account_id == master.account_id,
            Position.status == "open",
        )
    )
    open_positions = open_pos_q.scalar() or 0

    # Copy-trade mirrors generated across ALL of this master's followers
    # (open + closed). This is distinct from the master's own trade counts
    # above — it's how many follower-side copies this master has spawned.
    copy_counts_q = await db.execute(
        select(CopyTrade.status, func.count())
        .join(InvestorAllocation, CopyTrade.investor_allocation_id == InvestorAllocation.id)
        .where(InvestorAllocation.master_id == master.id)
        .group_by(CopyTrade.status)
    )
    copy_open_count = 0
    copy_closed_count = 0
    for status_val, cnt in copy_counts_q.all():
        if status_val == "open":
            copy_open_count = cnt or 0
        elif status_val == "closed":
            copy_closed_count = cnt or 0

    # Commission / performance fee earned by this master
    from packages.common.src.models import Transaction
    fee_q = await db.execute(
        select(func.coalesce(func.sum(Transaction.amount), 0)).where(
            Transaction.user_id == user_id,
            Transaction.type.in_(["performance_fee", "master_commission", "ib_commission"]),
        )
    )
    commission_earned = float(fee_q.scalar() or 0)

    # Platform (admin) commission carved out of this user's performance fees.
    # Scoped to ALL of the user's master accounts (matching commission_earned,
    # which keys on the master's user_id) — sum the admin_commission ledger
    # rows whose source trade is one of their followers' copies.
    admin_fee_q = await db.execute(
        select(func.coalesce(func.sum(Transaction.amount), 0)).where(
            Transaction.type == "admin_commission",
            Transaction.reference_id.in_(
                select(CopyTrade.investor_position_id)
                .join(InvestorAllocation, CopyTrade.investor_allocation_id == InvestorAllocation.id)
                .join(MasterAccount, InvestorAllocation.master_id == MasterAccount.id)
                .where(MasterAccount.user_id == user_id)
            ),
        )
    )
    admin_commission_paid = float(admin_fee_q.scalar() or 0)

    return {
        "id": str(master.id), "status": master.status, "master_type": master.master_type,
        "total_return_pct": float(master.total_return_pct),
        "max_drawdown_pct": float(master.max_drawdown_pct),
        "sharpe_ratio": float(master.sharpe_ratio),
        "followers_count": inv_stats.count,  # actual active allocations, not stale counter
        "active_investors": inv_stats.count,
        "total_aum": float(inv_stats.total_aum),
        "total_investor_profit": float(inv_stats.total_investor_profit),
        "total_trades": total_trades_count,
        "total_profit": float(trades_row[1] or 0),
        "win_rate": round(win_rate, 1),
        "today_trades": today_row[0] or 0,
        "today_profit": float(today_row[1] or 0),
        "open_positions": open_positions,
        "copy_open_count": copy_open_count,
        "copy_closed_count": copy_closed_count,
        "copy_total_count": copy_open_count + copy_closed_count,
        "commission_earned": commission_earned,
        "admin_commission_paid": round(admin_commission_paid, 2),
        "admin_commission_pct": float(master.admin_commission_pct or 0),
        "performance_fee_pct": float(master.performance_fee_pct),
        "management_fee_pct": float(master.management_fee_pct),
        "min_investment": float(master.min_investment),
        "max_investors": master.max_investors,
        "description": master.description,
        "strategy_info": getattr(master, "strategy_info", None),
        "created_at": master.created_at.isoformat() if master.created_at else None,
    }


async def follower_earnings(user_id: UUID, db: AsyncSession) -> dict:
    """Copy-trading earnings summary for a follower: net profit kept and the
    performance-fee commission that went to the master(s) they copy."""
    from packages.common.src.models import Transaction
    allocs = (await db.execute(
        select(InvestorAllocation).where(InvestorAllocation.investor_user_id == user_id)
    )).scalars().all()

    total_profit = sum(float(a.total_profit or 0) for a in allocs)
    active_subs = sum(1 for a in allocs if a.status == "active")
    total_invested = sum(
        float(a.allocation_amount or 0) for a in allocs if a.status == "active"
    )

    # Performance fees paid to masters = the 'commission' ledger rows on the
    # follower's copy accounts (those accounts are never traded manually, so
    # every commission row there is a copy-trade performance fee).
    copy_acct_ids = list({a.investor_account_id for a in allocs if a.investor_account_id})
    commission_to_master = 0.0
    if copy_acct_ids:
        fee_q = await db.execute(
            select(func.coalesce(func.sum(Transaction.amount), 0)).where(
                Transaction.account_id.in_(copy_acct_ids),
                Transaction.type == "commission",
            )
        )
        commission_to_master = abs(float(fee_q.scalar() or 0))

    return {
        "total_profit": round(total_profit, 2),
        "commission_to_master": round(commission_to_master, 2),
        "total_invested": round(total_invested, 2),
        "active_subscriptions": active_subs,
    }


async def list_managed_accounts(page: int, per_page: int, db: AsyncSession) -> dict:
    # /pamm Browse shows PAMM pools only. Legacy "MAMM" master type has
    # been retired — MAM Trading now lives under /social (signal_provider
    # master_type) with its own leaderboard.
    count_result = await db.execute(
        select(func.count()).select_from(MasterAccount).where(
            MasterAccount.status == "approved",
            MasterAccount.master_type == "pamm",
        )
    )
    total = count_result.scalar()

    result = await db.execute(
        select(MasterAccount, User.first_name, User.last_name)
        .join(User, MasterAccount.user_id == User.id)
        .where(
            MasterAccount.status == "approved",
            MasterAccount.master_type == "pamm",
        )
        .order_by(MasterAccount.total_return_pct.desc())
        .offset((page - 1) * per_page).limit(per_page)
    )
    rows = result.all()

    items = []
    for master, first_name, last_name in rows:
        # Active investors + real AUM (sum of allocation amounts) for this
        # master. Single aggregation query — count() + sum() in one round-trip.
        aum_row = await db.execute(
            select(
                func.count(InvestorAllocation.id),
                func.coalesce(func.sum(InvestorAllocation.allocation_amount), 0),
            ).where(
                InvestorAllocation.master_id == master.id,
                InvestorAllocation.status == "active",
            )
        )
        active, aum = aum_row.one()

        # Real win rate from trade_history. Zero-safe when no trades closed
        # yet (new master) — UI will render 0% instead of an em-dash.
        trades_row = await db.execute(
            select(
                func.count(TradeHistory.id),
                func.count().filter(TradeHistory.profit > 0),
            ).where(TradeHistory.account_id == master.account_id)
        )
        total_trades, wins = trades_row.one()
        win_rate = (wins / total_trades * 100) if total_trades else 0.0

        items.append({
            "id": str(master.id),
            "manager_name": f"{first_name or ''} {last_name or ''}".strip(),
            "master_type": master.master_type,
            "total_return_pct": float(master.total_return_pct),
            "max_drawdown_pct": float(master.max_drawdown_pct),
            "sharpe_ratio": float(master.sharpe_ratio),
            "performance_fee_pct": float(master.performance_fee_pct),
            "management_fee_pct": float(master.management_fee_pct),
            "min_investment": float(master.min_investment),
            "max_investors": master.max_investors,
            "active_investors": active,
            "slots_available": master.max_investors - active,
            "aum": float(aum or 0),
            "win_rate": round(float(win_rate), 2),
            "total_trades": int(total_trades or 0),
            "description": master.description,
        })

    return {
        "items": items, "total": total, "page": page, "per_page": per_page,
        "pages": (total + per_page - 1) // per_page if total else 0,
    }


async def invest_managed_account(
    master_id: UUID, amount: Decimal,
    max_drawdown_pct: Decimal | None, volume_scaling_pct: Decimal,
    user_id: UUID, db: AsyncSession, account_id: UUID | None = None,
) -> dict:
    master_result = await db.execute(
        select(MasterAccount).where(
            MasterAccount.id == master_id,
            MasterAccount.status == "approved",
            MasterAccount.master_type.in_(["mamm", "pamm"]),
        )
    )
    master = master_result.scalar_one_or_none()
    if not master:
        raise HTTPException(status_code=404, detail="Managed account not found")

    # A7: MAM ("mamm") is a retired product — no new investments or top-ups.
    # Existing MAM investors can still withdraw.
    if master.master_type == "mamm":
        raise HTTPException(
            status_code=400,
            detail="MAM accounts are no longer accepting investments.",
        )

    if amount < master.min_investment:
        raise HTTPException(status_code=400, detail=f"Minimum investment is {master.min_investment}")

    investor_count = await db.execute(
        select(func.count()).select_from(InvestorAllocation).where(
            InvestorAllocation.master_id == master.id,
            InvestorAllocation.status == "active",
        )
    )
    if investor_count.scalar() >= master.max_investors:
        raise HTTPException(status_code=400, detail="No slots available")

    if master.user_id is not None and master.user_id == user_id:
        raise HTTPException(status_code=400, detail="You cannot invest in your own managed account")

    # Deduct from main wallet — lock the user row first (canonical order:
    # user -> accounts) so concurrent debits can't double-spend.
    user = await lock_user(db, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    wallet_bal = user.main_wallet_balance or Decimal("0")
    # A5: only the spendable main wallet (balance - un-released bonus).
    spendable = await spendable_main_wallet(db, user)
    if spendable < amount:
        raise HTTPException(status_code=400, detail=f"Insufficient wallet balance (available: {spendable})")

    existing_result = await db.execute(
        select(InvestorAllocation).where(
            InvestorAllocation.master_id == master_id,
            InvestorAllocation.investor_user_id == user_id,
            InvestorAllocation.status == "active",
        )
    )
    existing_alloc = existing_result.scalar_one_or_none()

    # Deduct from wallet
    user.main_wallet_balance = wallet_bal - amount

    # Add funds to master's pool trading account (locked after the user row).
    pool_account = await lock_account(db, master.account_id) if master.account_id else None

    # ── PAMM units (NAV) ─────────────────────────────────────────────────
    # Snapshot the pool value + units BEFORE this deposit lands so the
    # investor buys units at the CURRENT NAV (= pool_value / total_units).
    # This is what makes staggered entries fair: a late joiner can't claim a
    # slice of profit the pool earned before they arrived. NAV = 1.0 for the
    # first investor (or an empty pool). MAM is unaffected (units stays 0).
    pamm_new_units = Decimal("0")
    if master.master_type == "pamm" and pool_account is not None:
        # H-TRADE-2: NAV uses pool equity (balance + floating P&L), not balance.
        pool_value_before = await _pool_value_with_floating(db, pool_account)
        tot_units_q = await db.execute(
            select(func.coalesce(func.sum(InvestorAllocation.units), 0)).where(
                InvestorAllocation.master_id == master_id,
                InvestorAllocation.status == "active",
                InvestorAllocation.copy_type == "pamm",
            )
        )
        total_units_before = Decimal(str(tot_units_q.scalar() or 0))
        nav = (
            pool_value_before / total_units_before
            if total_units_before > 0 and pool_value_before > 0
            else Decimal("1")
        )
        pamm_new_units = amount / nav

    # H-TRADE-3: credit exactly ONE destination. PAMM is a pooled fund → the
    # pool account. MAM mirrors into the investor's own sub-account → credited
    # below. Previously the pool was credited for BOTH types AND the MAM
    # sub-account too, double-crediting every MAM investment.
    if master.master_type == "pamm" and pool_account:
        pool_account.balance = (pool_account.balance or Decimal("0")) + amount
        pool_account.equity = pool_account.balance + (pool_account.credit or Decimal("0"))
        pool_account.free_margin = pool_account.equity - (pool_account.margin_used or Decimal("0"))

    label = 'PAMM' if master.master_type == 'pamm' else 'MAM'

    # PAMM is a pooled fund — investors do NOT get a sub-account. Funds live
    # on the master's pool account, allocation tracks each investor's share,
    # and P&L is settled to the investor's main wallet when the master closes
    # a trade (see trading_service.close_position → distribute_pamm_profit).
    is_pamm = master.master_type == "pamm"

    if existing_alloc:
        # ── Top-up: add funds to existing allocation ──
        existing_alloc.allocation_amount = (existing_alloc.allocation_amount or Decimal("0")) + amount
        if is_pamm:
            # Buy more units at the current NAV and grow the cost basis above.
            existing_alloc.units = (existing_alloc.units or Decimal("0")) + pamm_new_units
        if volume_scaling_pct and master.master_type == "mamm":
            existing_alloc.allocation_pct = volume_scaling_pct
        if max_drawdown_pct is not None:
            existing_alloc.max_drawdown_pct = max_drawdown_pct

        inv_acct = None
        if is_pamm:
            # No sub-account — transaction is logged against main wallet.
            db.add(Transaction(
                user_id=user_id, account_id=None, type="withdrawal",
                amount=-amount,
                description=f"Top-up {label} investment (total: {existing_alloc.allocation_amount})",
            ))
        else:
            inv_acct = await db.get(TradingAccount, existing_alloc.investor_account_id)
            if inv_acct:
                inv_acct.balance = (inv_acct.balance or Decimal("0")) + amount
                inv_acct.equity = inv_acct.balance + (inv_acct.credit or Decimal("0"))
                inv_acct.free_margin = inv_acct.equity - (inv_acct.margin_used or Decimal("0"))

            db.add(Transaction(
                user_id=user_id, account_id=existing_alloc.investor_account_id, type="withdrawal",
                amount=-amount,
                description=f"Top-up {label} investment (total: {existing_alloc.allocation_amount})",
            ))

        await db.commit()
        await db.refresh(existing_alloc)

        out = {
            "id": str(existing_alloc.id), "master_id": str(master_id),
            "master_type": master.master_type, "copy_type": existing_alloc.copy_type,
            "investor_account": inv_acct.account_number if inv_acct else None,
            "amount": float(existing_alloc.allocation_amount),
            "top_up": float(amount),
            "wallet_balance": float(user.main_wallet_balance),
            "status": existing_alloc.status,
            "created_at": existing_alloc.created_at.isoformat() if existing_alloc.created_at else None,
        }
    else:
        investor_account = None
        if not is_pamm:
            # MAM allocation: auto-create dedicated sub-account for position mirroring.
            investor_account = TradingAccount(
                user_id=user_id,
                account_number=_gen_investor_account_number("mam"),
                balance=amount,
                equity=amount,
                free_margin=amount,
                margin_used=Decimal("0"),
                leverage=copy_subaccount_leverage(user),
                currency="USD",
                is_demo=False,
                is_active=True,
            )
            db.add(investor_account)
            await db.flush()

            db.add(Transaction(
                user_id=user_id, account_id=investor_account.id, type="withdrawal",
                amount=-amount,
                description=f"Investment in {label} → account {investor_account.account_number}",
            ))
        else:
            # PAMM allocation: no sub-account, funds sit in master's pool.
            db.add(Transaction(
                user_id=user_id, account_id=None, type="withdrawal",
                amount=-amount,
                description=f"Investment in {label} pool (master: {master.id})",
            ))

        alloc_pct = volume_scaling_pct if master.master_type == "mamm" else None
        copy_type_val = (
            AllocationCopyType.PAMM.value if is_pamm
            else AllocationCopyType.MAM.value
        )

        allocation = InvestorAllocation(
            master_id=master_id, investor_user_id=user_id,
            investor_account_id=(investor_account.id if investor_account else None),
            copy_type=copy_type_val,
            allocation_amount=amount, allocation_pct=alloc_pct,
            units=(pamm_new_units if is_pamm else Decimal("0")),
            max_drawdown_pct=max_drawdown_pct, status="active",
        )
        db.add(allocation)
        master.followers_count = (master.followers_count or 0) + 1
        await db.commit()
        await db.refresh(allocation)

        out = {
            "id": str(allocation.id), "master_id": str(master_id),
            "master_type": master.master_type, "copy_type": allocation.copy_type,
            "investor_account": investor_account.account_number if investor_account else None,
            "amount": float(amount),
            "wallet_balance": float(user.main_wallet_balance),
            "status": allocation.status,
            "created_at": allocation.created_at.isoformat() if allocation.created_at else None,
        }
    if master.master_type == "mamm":
        out["volume_scaling_pct"] = float(volume_scaling_pct)
    return out


async def get_my_followers(user_id: UUID, db: AsyncSession) -> dict:
    master_result = await db.execute(
        select(MasterAccount).where(
            MasterAccount.user_id == user_id,
            MasterAccount.status.in_(["approved", "active"]),
        ).order_by(MasterAccount.created_at.desc())
    )
    master = master_result.scalars().first()
    if not master:
        raise HTTPException(status_code=404, detail="You are not a signal provider")

    # LEFT join the investor account: an INNER join silently dropped any
    # active follower whose investor_account_id was NULL or pointed at a
    # missing account row — leaving the master staring at "No followers yet"
    # even though the allocation is active (the reported "master can't see
    # follower account details" bug). The account_number is shown when
    # available and falls back to a placeholder otherwise.
    allocations_result = await db.execute(
        select(InvestorAllocation, User, TradingAccount)
        .join(User, InvestorAllocation.investor_user_id == User.id)
        .outerjoin(TradingAccount, InvestorAllocation.investor_account_id == TradingAccount.id)
        .where(
            InvestorAllocation.master_id == master.id,
            InvestorAllocation.status == "active",
        )
        .order_by(InvestorAllocation.created_at.desc())
    )
    allocations = allocations_result.all()

    followers = []
    for allocation, user, account in allocations:
        copy_trades_result = await db.execute(
            select(func.count()).where(CopyTrade.investor_allocation_id == allocation.id)
        )
        total_copied_trades = copy_trades_result.scalar() or 0

        profit_pct = 0
        if allocation.allocation_amount and allocation.allocation_amount > 0:
            profit_pct = (float(allocation.total_profit or 0) / float(allocation.allocation_amount)) * 100

        followers.append({
            "id": str(allocation.id),
            "user_id": str(user.id),
            "user_name": _display_name(user.first_name, user.last_name, user.email),
            "user_email": _mask_email(user.email),
            "account_number": account.account_number if account else "—",
            "allocation_amount": float(allocation.allocation_amount or 0),
            "total_profit": float(allocation.total_profit or 0),
            "profit_pct": round(profit_pct, 2),
            "total_copied_trades": total_copied_trades,
            "status": allocation.status,
            "joined_at": allocation.created_at.isoformat() if allocation.created_at else None,
        })

    return {
        "master_id": str(master.id),
        "total_followers": len(followers),
        "total_aum": sum(f["allocation_amount"] for f in followers),
        "followers": followers,
    }


async def get_provider_followers(
    provider_id: UUID, db: AsyncSession, user_id: UUID | None = None,
) -> dict:
    """Public view of a provider's followers.

    B3: any authenticated user can call this (providers are listed on the
    leaderboard), so it returns AGGREGATES only (follower count, average
    profit %) plus the caller's OWN allocation row when they follow this
    provider — never other investors' rows, names or capital."""
    master_result = await db.execute(
        select(MasterAccount).where(
            MasterAccount.id == provider_id,
            MasterAccount.status.in_(["approved", "active"]),
        )
    )
    master = master_result.scalar_one_or_none()
    if not master:
        raise HTTPException(status_code=404, detail="Provider not found")

    agg = (await db.execute(
        select(
            func.count(InvestorAllocation.id),
            func.coalesce(func.sum(InvestorAllocation.total_profit), 0),
            func.coalesce(func.sum(InvestorAllocation.allocation_amount), 0),
        ).where(
            InvestorAllocation.master_id == master.id,
            InvestorAllocation.status == "active",
        )
    )).one()
    total_followers = int(agg[0] or 0)
    agg_profit = Decimal(str(agg[1] or 0))
    agg_capital = Decimal(str(agg[2] or 0))
    avg_profit_pct = float(agg_profit / agg_capital * 100) if agg_capital > 0 else 0.0

    followers = []
    if user_id is not None:
        own = (await db.execute(
            select(InvestorAllocation).where(
                InvestorAllocation.master_id == master.id,
                InvestorAllocation.investor_user_id == user_id,
                InvestorAllocation.status == "active",
            )
        )).scalars().all()
        for allocation in own:
            copied = (await db.execute(
                select(func.count()).where(CopyTrade.investor_allocation_id == allocation.id)
            )).scalar() or 0
            invested = Decimal(str(allocation.allocation_amount or 0))
            profit = Decimal(str(allocation.total_profit or 0))
            profit_pct = float(profit / invested * 100) if invested > 0 else 0.0
            followers.append({
                "id": str(allocation.id),
                "user_name": "You",
                "is_you": True,
                "allocation_amount": float(invested),
                "total_profit": float(profit),
                "profit_pct": round(profit_pct, 2),
                "total_copied_trades": int(copied),
                "joined_at": allocation.created_at.isoformat() if allocation.created_at else None,
            })

    return {
        "provider_id": str(master.id),
        "total_followers": total_followers,
        "avg_profit_pct": round(avg_profit_pct, 2),
        "total_aum": 0.0,               # hidden — aggregate capital is private
        "followers": followers,         # only the caller's own row(s)
    }


async def my_allocations(user_id: UUID, db: AsyncSession) -> dict:
    result = await db.execute(
        select(InvestorAllocation, MasterAccount, User)
        .join(MasterAccount, InvestorAllocation.master_id == MasterAccount.id)
        .join(User, MasterAccount.user_id == User.id)
        .where(
            InvestorAllocation.investor_user_id == user_id,
            InvestorAllocation.status == "active",
            MasterAccount.master_type.in_(["pamm", "mamm"]),
        )
        .order_by(InvestorAllocation.created_at.desc())
    )
    rows = result.all()

    items = []
    for alloc, master, manager in rows:
        invested = float(alloc.allocation_amount or 0)

        if alloc.copy_type == "pamm":
            # PAMM: no sub-account. Live value = the allocation's units valued
            # at the current NAV (= pool_balance / total_units).
            pool_account = await db.get(TradingAccount, master.account_id) if master.account_id else None
            pool_balance = float(pool_account.balance or 0) if pool_account else 0.0
            total_units_q = await db.execute(
                select(func.coalesce(func.sum(InvestorAllocation.units), 0)).where(
                    InvestorAllocation.master_id == master.id,
                    InvestorAllocation.status == "active",
                    InvestorAllocation.copy_type == "pamm",
                )
            )
            total_units = float(total_units_q.scalar() or 0)
            my_units = float(alloc.units or 0)
            current_value = (pool_balance * my_units / total_units) if total_units > 0 else invested
            total_pnl = current_value - invested
            realized_pnl = total_pnl  # PAMM has no separate realized/unrealized split
            unrealized_pnl = 0.0
        else:
            open_copies = await db.execute(
                select(CopyTrade, Position)
                .join(Position, CopyTrade.investor_position_id == Position.id)
                .where(
                    CopyTrade.investor_allocation_id == alloc.id,
                    CopyTrade.status == "open",
                )
            )
            unrealized_pnl = sum(float(pos.profit or 0) for _, pos in open_copies.all())
            realized_pnl = float(alloc.total_profit or 0)
            total_pnl = realized_pnl + unrealized_pnl
            current_value = invested + total_pnl

        pnl_pct = (total_pnl / invested * 100) if invested > 0 else 0.0

        items.append({
            "id": str(alloc.id),
            "master_id": str(master.id),
            "manager_name": _display_name(manager.first_name, manager.last_name, manager.email),
            "master_type": master.master_type,
            "copy_type": alloc.copy_type,
            "allocation_amount": round(invested, 2),
            "current_value": round(current_value, 2),
            "realized_pnl": round(realized_pnl, 2),
            "unrealized_pnl": round(unrealized_pnl, 2),
            "total_pnl": round(total_pnl, 2),
            "pnl_pct": round(pnl_pct, 2),
            "performance_fee_pct": float(master.performance_fee_pct),
            "joined_at": alloc.created_at.isoformat() if alloc.created_at else None,
            "status": alloc.status,
        })

    total_invested = sum(i["allocation_amount"] for i in items)
    total_current = sum(i["current_value"] for i in items)
    total_pnl_all = sum(i["total_pnl"] for i in items)
    overall_pct = (total_pnl_all / total_invested * 100) if total_invested > 0 else 0.0

    return {
        "items": items,
        "summary": {
            "total_invested": round(total_invested, 2),
            "total_current_value": round(total_current, 2),
            "total_pnl": round(total_pnl_all, 2),
            "overall_pnl_pct": round(overall_pct, 2),
        },
    }


async def master_investors(user_id: UUID, db: AsyncSession) -> dict:
    master_result = await db.execute(
        select(MasterAccount).where(
            MasterAccount.user_id == user_id,
            MasterAccount.status.in_(["approved", "active"]),
            MasterAccount.master_type.in_(["pamm", "mamm"]),
        )
    )
    master = master_result.scalar_one_or_none()
    if not master:
        raise HTTPException(status_code=404, detail="You are not an approved PAMM/MAM manager")

    # LEFT join so an active investor is never dropped just because their
    # investor_account_id is NULL / the account row is missing (same class of
    # bug as get_my_followers above).
    allocations_result = await db.execute(
        select(InvestorAllocation, User, TradingAccount)
        .join(User, InvestorAllocation.investor_user_id == User.id)
        .outerjoin(TradingAccount, InvestorAllocation.investor_account_id == TradingAccount.id)
        .where(
            InvestorAllocation.master_id == master.id,
            InvestorAllocation.status == "active",
        )
        .order_by(InvestorAllocation.created_at.desc())
    )
    allocations = allocations_result.all()

    total_aum = sum(float(alloc.allocation_amount or 0) for alloc, _, _ in allocations)

    investors = []
    for allocation, user, account in allocations:
        invested = float(allocation.allocation_amount or 0)
        pnl = float(allocation.total_profit or 0)
        pnl_pct = (pnl / invested * 100) if invested > 0 else 0.0
        share_pct = (invested / total_aum * 100) if total_aum > 0 else 0.0

        investors.append({
            "id": str(allocation.id),
            "user_id": str(user.id),
            "user_name": _display_name(user.first_name, user.last_name, user.email),
            "user_email": _mask_email(user.email),
            "account_number": account.account_number if account else "—",
            "allocated": round(invested, 2),
            "pnl": round(pnl, 2),
            "pnl_pct": round(pnl_pct, 2),
            "share_pct": round(share_pct, 2),
            "copy_type": allocation.copy_type,
            "joined_at": allocation.created_at.isoformat() if allocation.created_at else None,
        })

    return {
        "master_id": str(master.id),
        "master_type": master.master_type,
        "total_aum": round(total_aum, 2),
        "total_investors": len(investors),
        "investors": investors,
    }


async def master_performance(user_id: UUID, db: AsyncSession) -> dict:
    master_result = await db.execute(
        select(MasterAccount).where(
            MasterAccount.user_id == user_id,
            MasterAccount.master_type.in_(["pamm", "mamm"]),
        )
    )
    master = master_result.scalar_one_or_none()
    if not master:
        raise HTTPException(status_code=404, detail="You are not a PAMM/MAM manager")

    investor_stats = await db.execute(
        select(
            func.count().label("count"),
            func.coalesce(func.sum(InvestorAllocation.allocation_amount), 0).label("total_aum"),
        ).where(
            InvestorAllocation.master_id == master.id,
            InvestorAllocation.status == "active",
        )
    )
    inv_row = investor_stats.one()

    fee_result = await db.execute(
        select(func.coalesce(func.sum(Transaction.amount), 0)).where(
            Transaction.account_id == master.account_id,
            Transaction.type == "performance_fee",
        )
    )
    fee_earnings = float(fee_result.scalar() or 0)

    monthly_result = await db.execute(
        select(
            extract("year", TradeHistory.closed_at).label("year"),
            extract("month", TradeHistory.closed_at).label("month"),
            func.sum(TradeHistory.profit).label("profit"),
        )
        .where(TradeHistory.account_id == master.account_id)
        .group_by("year", "month")
        .order_by("year", "month")
    )

    cumulative = 0.0
    monthly_breakdown = []
    for row in monthly_result.all():
        profit = float(row.profit or 0)
        cumulative += profit
        monthly_breakdown.append({
            "month": f"{int(row.year)}-{int(row.month):02d}",
            "profit": round(profit, 2),
            "cumulative": round(cumulative, 2),
        })

    return {
        "id": str(master.id),
        "status": master.status,
        "master_type": master.master_type,
        "total_aum": float(inv_row.total_aum),
        "total_investors": inv_row.count,
        "fee_earnings": round(fee_earnings, 2),
        "total_return_pct": float(master.total_return_pct),
        "max_drawdown_pct": float(master.max_drawdown_pct),
        "sharpe_ratio": float(master.sharpe_ratio),
        "performance_fee_pct": float(master.performance_fee_pct),
        "management_fee_pct": float(master.management_fee_pct),
        "admin_commission_pct": float(master.admin_commission_pct),
        "min_investment": float(master.min_investment),
        "max_investors": master.max_investors,
        "description": master.description,
        "monthly_breakdown": monthly_breakdown,
    }


async def master_transactions(
    user_id: UUID,
    db: AsyncSession,
    page: int = 1,
    per_page: int = 20,
    filter_type: str = "all",
) -> dict:
    """Paginated transaction history for a Trade Master.

    Returns commission earnings (with the originating follower + symbol),
    withdrawals, account transfers, deposits and bonuses — everything that
    moves money in or out of the master's wallets — in one ordered feed
    so the master can audit earnings against payouts in a single place.
    """

    master_q = await db.execute(
        select(MasterAccount).where(MasterAccount.user_id == user_id)
    )
    master = master_q.scalar_one_or_none()
    if not master or master.status != "approved":
        raise HTTPException(status_code=404, detail="You are not an approved Trade Master")

    page = max(1, page)
    per_page = max(1, min(per_page, 100))

    type_filters: dict[str, list[str]] = {
        "all": ["ib_commission", "withdrawal", "transfer", "deposit", "bonus"],
        "commission": ["ib_commission"],
        "withdrawal": ["withdrawal"],
        "transfer": ["transfer"],
        "deposit": ["deposit", "bonus"],
    }
    allowed_types = type_filters.get(filter_type, type_filters["all"])

    # Scope every query to the master's pool/CT account. Activity on
    # the user's main wallet or other trading accounts is NOT master
    # activity — it already lives in the Funds → Transaction History
    # tab, so surfacing it here would just be duplicate noise.
    master_account_id = master.account_id

    count_q = await db.execute(
        select(func.count()).select_from(Transaction).where(
            Transaction.account_id == master_account_id,
            Transaction.type.in_(allowed_types),
        )
    )
    total = int(count_q.scalar() or 0)

    rows_q = await db.execute(
        select(Transaction).where(
            Transaction.account_id == master_account_id,
            Transaction.type.in_(allowed_types),
        ).order_by(Transaction.created_at.desc())
        .limit(per_page).offset((page - 1) * per_page)
    )
    txns = list(rows_q.scalars().all())

    # Pre-resolve follower + symbol enrichment for commission rows in one
    # shot — Transaction.reference_id on an ib_commission row points to
    # the investor's position, so we can walk position → copy_trade →
    # investor_allocation → user, plus position → instrument → symbol.
    commission_refs = [t.reference_id for t in txns if t.type == "ib_commission" and t.reference_id]
    follower_by_ref: dict[UUID, dict] = {}
    symbol_by_ref: dict[UUID, dict] = {}
    if commission_refs:
        copy_q = await db.execute(
            select(CopyTrade, InvestorAllocation, User)
            .join(InvestorAllocation, InvestorAllocation.id == CopyTrade.investor_allocation_id)
            .join(User, User.id == InvestorAllocation.investor_user_id)
            .where(CopyTrade.investor_position_id.in_(commission_refs))
        )
        for ct, alloc, follower in copy_q.all():
            follower_by_ref[ct.investor_position_id] = {
                "user_id": str(follower.id),
                "name": _display_name(follower.first_name, follower.last_name, follower.email),
                "email": _mask_email(follower.email),
            }

        pos_q = await db.execute(
            select(Position, Instrument)
            .join(Instrument, Instrument.id == Position.instrument_id)
            .where(Position.id.in_(commission_refs))
        )
        for pos, inst in pos_q.all():
            symbol_by_ref[pos.id] = {
                "symbol": inst.symbol,
                "side": str(pos.side).lower() if pos.side else None,
                "lots": float(pos.lots) if pos.lots is not None else None,
                "gross_profit": float(pos.profit) if pos.profit is not None else None,
            }

    perf_pct = float(master.performance_fee_pct or 0)
    admin_pct = float(master.admin_commission_pct or 0)

    items: list[dict] = []
    for t in txns:
        row = {
            "id": str(t.id),
            "created_at": t.created_at.isoformat() if t.created_at else None,
            "type": t.type,
            "amount": float(t.amount or 0),
            "balance_after": float(t.balance_after) if t.balance_after is not None else None,
            "description": t.description,
            "follower": None,
            "symbol": None,
            "side": None,
            "lots": None,
            "gross_profit": None,
            "performance_fee_pct": None,
            "performance_fee_gross": None,
            "admin_commission_pct": None,
            "admin_fee": None,
            "master_net": None,
        }
        if t.type == "ib_commission":
            ref = t.reference_id
            row["follower"] = follower_by_ref.get(ref)
            sym = symbol_by_ref.get(ref) if ref else None
            if sym:
                row["symbol"] = sym["symbol"]
                row["side"] = sym["side"]
                row["lots"] = sym["lots"]
                row["gross_profit"] = sym["gross_profit"]
            # Reconstruct the fee chain using the master's current settings.
            # These can drift if the master edits their % after the fact;
            # we surface the % so the trader can see exactly how their
            # number was derived rather than just a flat amount.
            master_net = float(t.amount or 0)
            row["master_net"] = master_net
            row["performance_fee_pct"] = perf_pct
            row["admin_commission_pct"] = admin_pct
            if admin_pct < 100:
                gross_fee = master_net / (1 - admin_pct / 100) if admin_pct else master_net
                row["performance_fee_gross"] = round(gross_fee, 4)
                row["admin_fee"] = round(gross_fee - master_net, 4)
        items.append(row)

    # Lightweight summary so the dashboard can show totals without a
    # second round-trip. Sums are over the FULL set (not just this
    # page) so they survive pagination.
    summary_q = await db.execute(
        select(Transaction.type, func.coalesce(func.sum(Transaction.amount), 0))
        .where(Transaction.account_id == master_account_id)
        .group_by(Transaction.type)
    )
    summary_raw = {row[0]: float(row[1] or 0) for row in summary_q.all()}
    summary = {
        "total_commission": summary_raw.get("ib_commission", 0),
        "total_withdrawn": abs(summary_raw.get("withdrawal", 0)),
        "total_transferred": summary_raw.get("transfer", 0),
        "total_deposit": summary_raw.get("deposit", 0) + summary_raw.get("bonus", 0),
    }

    return {
        "items": items,
        "page": page,
        "per_page": per_page,
        "total": total,
        "pages": (total + per_page - 1) // per_page if per_page else 1,
        "summary": summary,
    }

