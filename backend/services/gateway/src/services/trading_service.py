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
from . import wallet_service
from packages.common.src.database import AsyncSessionLocal
from packages.common.src.redis_client import redis_client, is_tick_stale, publish_instrument_config_reload
from packages.common.src.price_cache import price_cache
from packages.common.src.kafka_client import produce_event, KafkaTopics
from packages.common.src.notify import create_notification
from packages.common.src.market_hours import is_market_open
from packages.common.src import corecen_trade_client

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


# ─── Orders ───────────────────────────────────────────────────────────────

async def place_order(
    req,
    request: Request,
    user_id: UUID,
    ip_address: str | None,
    db: AsyncSession,
) -> dict:
    from packages.common.src.settings_store import get_bool_setting, get_int_setting, get_float_setting
    from ..engines.ib_engine import distribute_ib_commission

    # --- Parallel: settings from Redis (no DB session needed) ---
    # Global platform caps sit on top of per-instrument limits (InstrumentConfig).
    maintenance, max_trades, max_pending, global_max_lot, global_min_lot = await asyncio.gather(
        get_bool_setting("maintenance_mode", False),
        get_int_setting("max_open_trades", 200),
        get_int_setting("max_pending_orders", 100),
        get_float_setting("max_lot_size", 100.0),
        get_float_setting("min_lot_size", 0.01),
    )
    if maintenance:
        raise HTTPException(status_code=503, detail="Platform is under maintenance. Trading is temporarily disabled.")

    # --- Sequential DB queries (AsyncSession doesn't support concurrent queries) ---
    account = await validate_account(req.account_id, user_id, db)
    # B2: platform-created copy / MAM sub-accounts are driven by the copy
    # engine only — a manual (or algo-key) order there is refused.
    assert_manual_trading_allowed(account)

    # Re-acquire the account row WITH a lock for the margin check +
    # margin-used write below. validate_account() does the visibility
    # check (does this account exist and belong to this user) but
    # intentionally doesn't lock — it's also called from read-only
    # paths like list_positions. Without the lock here, two concurrent
    # market orders both read the same free_margin, both pass the
    # sufficiency check at `required_margin > real_free_margin`
    # further down, and both fill — over-leveraging the account
    # beyond its actual balance. The lock is released on commit at
    # the end of place_order(), so SL/TP / risk-engine ticks block
    # briefly rather than racing on the same margin pool.
    locked_q = await db.execute(
        select(TradingAccount)
        .options(selectinload(TradingAccount.account_group))
        .where(TradingAccount.id == account.id)
        .with_for_update().execution_options(populate_existing=True)
    )
    locked = locked_q.scalar_one_or_none()
    if locked is not None:
        # Replace the read-only `account` with the locked row so the
        # rest of place_order() reads + writes against the locked
        # version (and the lock is actually held). We re-eager-load
        # `account_group` to match validate_account()'s selectinload
        # — otherwise the very next line (account.account_group
        # access) triggers an async lazy-load and raises MissingGreenlet.
        account = locked

    # NOTE: the account-group minimum_deposit is an ACCOUNT-OPENING
    # requirement only. It is deliberately NOT re-checked here — once the
    # account exists, the user may trade with whatever balance remains
    # (margin checks below are the only funding gate). A previous version
    # blocked trading when balance dipped under the tier minimum, which
    # locked users out of their own funded accounts.

    instrument = await get_instrument(req.symbol, db)

    open_count_q = await db.execute(
        select(func.count(Position.id)).where(
            Position.account_id == account.id,
            Position.status == "open",
        )
    )
    if (open_count_q.scalar() or 0) >= max_trades:
        raise HTTPException(status_code=400, detail=f"Maximum open trades ({max_trades}) reached")

    # Global pending-order cap (in addition to open-trade cap above).
    if req.order_type != "market":
        pending_count_q = await db.execute(
            select(func.count(Order.id)).where(
                Order.account_id == account.id,
                Order.status == "pending",
            )
        )
        if (pending_count_q.scalar() or 0) >= max_pending:
            raise HTTPException(
                status_code=400,
                detail=f"Maximum pending orders ({max_pending}) reached",
            )

    # Global lot-size caps (platform-wide floor/ceiling on top of per-instrument limits).
    lots_f = float(req.lots)
    if lots_f > global_max_lot:
        raise HTTPException(
            status_code=400,
            detail=f"Lot size exceeds platform maximum ({global_max_lot})",
        )
    if lots_f < global_min_lot:
        raise HTTPException(
            status_code=400,
            detail=f"Lot size below platform minimum ({global_min_lot})",
        )

    if req.order_type == "market":
        segment_name = instrument.segment.name if instrument.segment else ""
        market_open, closed_reason = is_market_open(
            instrument.symbol, segment_name, instrument.trading_hours
        )
        if not market_open:
            raise HTTPException(
                status_code=400,
                detail=closed_reason or f"Market is closed for {instrument.symbol}. "
                       "You can still place pending (limit/stop) orders.",
            )

    ic_row = await db.execute(
        select(InstrumentConfig).where(InstrumentConfig.instrument_id == instrument.id)
    )
    ic = ic_row.scalar_one_or_none()
    min_lot = ic.min_lot_size if ic and ic.min_lot_size is not None else instrument.min_lot
    max_lot = ic.max_lot_size if ic and ic.max_lot_size is not None else instrument.max_lot
    if ic and ic.is_enabled is False:
        raise HTTPException(status_code=400, detail=f"Trading disabled for {instrument.symbol}")

    if req.lots < min_lot or req.lots > max_lot:
        raise HTTPException(status_code=400, detail=f"Lot size must be between {min_lot} and {max_lot}")

    bid, ask = await get_current_price(instrument.symbol)

    # Per-user execution spread (opt-in). Re-derive THIS user's bid/ask from the
    # broadcast mid so the fill reflects their resolved (per-user / per-tier)
    # spread. Off by default → bid/ask stay the global broadcast quote.
    if _get_settings().USER_SPREAD_AT_EXECUTION:
        try:
            bid, ask = await resolve_user_quote(
                db, instrument, bid, ask,
                user_id=user_id, account_group_id=account.account_group_id,
                trading_account_id=account.id,
            )
        except Exception as _uq_exc:
            logger.warning("user quote (open) failed for %s, using broadcast: %s",
                           instrument.symbol, _uq_exc)

    order = Order(
        account_id=account.id,
        instrument_id=instrument.id,
        order_type=req.order_type,
        side=req.side,
        lots=req.lots,
        price=req.price,
        stop_loss=req.stop_loss,
        take_profit=req.take_profit,
        stop_limit_price=getattr(req, 'stop_limit_price', None),
        comment=req.comment,
        magic_number=getattr(req, 'magic_number', None),
    )

    if req.order_type == "market":
        fill_price = ask if req.side == "buy" else bid

        # Placement validates against the expected FILL price (§4); modify
        # validates against the current close price. Same shared helper.
        check_sltp_levels(req.side == "buy", req.stop_loss, req.take_profit, fill_price, "fill price")

        # Pass account_group_id so the commission_pct on the user's account
        # tier (Micro/Standard/Pro/Elite) acts as the fallback rack rate when
        # no admin ChargeConfig matches. XP discount also applies.
        commission = await resolve_commission(
            db, instrument, req.lots, fill_price,
            user_id=user_id,
            account_group_id=account.account_group_id,
        )

        contract_size = instrument.contract_size or Decimal("100000")
        required_margin = calc_margin(req.lots, fill_price, contract_size, account.leverage)

        unrealized_pnl = Decimal("0")
        # Margin actually in use = sum of OPEN positions' margin, RECOMPUTED here
        # (never trust the stored account.margin_used — a close that didn't
        # release correctly leaves it stuck/inflated, which wrongly rejected new
        # orders with "Insufficient margin" even on a nearly-empty account).
        open_margin = Decimal("0")
        open_pos_result = await db.execute(
            select(Position).where(
                Position.account_id == account.id,
                Position.status == "open",
            )
        )
        open_positions = open_pos_result.scalars().all()

        # Reads come from the in-memory PriceCache (~µs each). The
        # legacy mget batched Redis I/O to amortise round-trips, but
        # the in-process cache makes per-symbol lookups effectively
        # free, so we just iterate.
        if open_positions:
            pos_symbols = list({
                pos.instrument.symbol for pos in open_positions
                if pos.instrument
            })
            price_map: dict[str, tuple[Decimal, Decimal]] = {}
            for sym in pos_symbols:
                val = await price_cache.get(sym)
                if val:
                    try:
                        d = json.loads(val)
                        price_map[sym] = (Decimal(str(d["bid"])), Decimal(str(d["ask"])))
                    except (json.JSONDecodeError, KeyError):
                        pass

            for pos in open_positions:
                cs = pos.instrument.contract_size if pos.instrument else Decimal("100000")
                # Count this open position's margin toward the (recomputed) total.
                open_margin += (pos.lots * cs * pos.open_price) / Decimal(str(account.leverage))
                sym = pos.instrument.symbol if pos.instrument else None
                if not sym or sym not in price_map:
                    continue
                p_bid, p_ask = price_map[sym]
                pos_side = pos.side.value if hasattr(pos.side, 'value') else str(pos.side)
                cp = p_bid if pos_side == "buy" else p_ask
                if pos_side == "buy":
                    pos_pnl = (cp - pos.open_price) * pos.lots * cs
                else:
                    pos_pnl = (pos.open_price - cp) * pos.lots * cs
                # Convert quote-currency P&L into the account currency like every
                # other P&L site (risk engine, close path, SL/TP). Without this,
                # a JPY-quoted position inflated/deflated equity ~150× in the
                # margin-sufficiency check below.
                unrealized_pnl += quote_to_account_pnl(
                    pos_pnl,
                    getattr(pos.instrument, "base_currency", None),
                    getattr(pos.instrument, "quote_currency", None),
                    cp,
                    symbol=sym,
                    cross_rate=await cross_rate_for(pos.instrument),
                )
        real_equity = (account.balance or Decimal("0")) + (account.credit or Decimal("0")) + unrealized_pnl
        # Use the RECOMPUTED open-position margin, not the (possibly stuck) stored
        # account.margin_used — this both fixes the check AND self-heals the
        # stored value on the next order.
        real_free_margin = real_equity - open_margin

        account.equity = real_equity
        account.free_margin = real_free_margin

        if required_margin > real_free_margin:
            raise HTTPException(status_code=400, detail="Insufficient margin")

        order.status = "filled"
        order.filled_price = fill_price
        order.filled_at = datetime.utcnow()
        order.commission = commission

        position = Position(
            account_id=account.id,
            instrument_id=instrument.id,
            order_id=order.id,
            side=req.side,
            lots=req.lots,
            open_price=fill_price,
            stop_loss=req.stop_loss,
            take_profit=req.take_profit,
            status="open",
            commission=commission,
        )
        db.add(position)

        # Recomputed total = existing open-position margin + this new one (never
        # increment the stored value, which can drift/stick over many trades).
        account.margin_used = open_margin + required_margin
        account.balance -= commission
        account.equity = (account.balance or Decimal("0")) + (account.credit or Decimal("0")) + unrealized_pnl
        account.free_margin = account.equity - account.margin_used

    else:
        if not req.price:
            raise HTTPException(status_code=400, detail="Price required for pending orders")
        px = Decimal(str(req.price))
        side_s = str(req.side).lower()

        if req.order_type == "limit":
            if side_s == "buy" and px >= ask:
                raise HTTPException(
                    status_code=400,
                    detail=f"Buy limit must be below the current ask ({ask}). To buy at market, use a market order.",
                )
            if side_s == "sell" and px <= bid:
                raise HTTPException(
                    status_code=400,
                    detail=f"Sell limit must be above the current bid ({bid}). To sell at market, use a market order.",
                )
        elif req.order_type == "stop":
            if side_s == "buy" and px <= ask:
                raise HTTPException(
                    status_code=400,
                    detail=f"Buy stop must be above the current ask ({ask}).",
                )
            if side_s == "sell" and px >= bid:
                raise HTTPException(
                    status_code=400,
                    detail=f"Sell stop must be below the current bid ({bid}).",
                )
        elif req.order_type == "stop_limit":
            if not req.stop_limit_price:
                raise HTTPException(status_code=400, detail="stop_limit_price required for stop-limit orders")
            slp = Decimal(str(req.stop_limit_price))
            if side_s == "buy":
                if px <= ask:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Buy stop price must be above the current ask ({ask}).",
                    )
                if slp >= px:
                    raise HTTPException(
                        status_code=400,
                        detail="Buy stop-limit: limit price must be below the stop price.",
                    )
            else:
                if px >= bid:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Sell stop price must be below the current bid ({bid}).",
                    )
                if slp <= px:
                    raise HTTPException(
                        status_code=400,
                        detail="Sell stop-limit: limit price must be above the stop price.",
                    )

        order.status = "pending"

    db.add(order)
    ua_hdr = (request.headers.get("user-agent") or "").strip()
    db.add(
        UserAuditLog(
            user_id=user_id,
            action_type="ORDER_PLACED",
            ip_address=ip_address,
            device_info=ua_hdr[:2048] if ua_hdr else None,
        )
    )
    await db.commit()

    # Fire-and-forget: email the user that a trade was placed. Captures
    # only what we need from the request-scoped objects so the background
    # task doesn't depend on the soon-to-be-closed DB session. Skips
    # demo accounts and wallet-placeholder addresses so the inbox doesn't
    # get spammed during testing/onboarding.
    _email_payload = {
        "user_id": user_id,
        "is_demo": bool(account.is_demo),
        "symbol": instrument.symbol,
        "side": str(req.side),
        "lots": float(req.lots),
        "order_type": str(req.order_type),
        "status": str(order.status),
        "price": float(req.price) if req.price else None,
        "filled_price": float(order.filled_price) if order.filled_price else None,
        "stop_loss": float(req.stop_loss) if req.stop_loss else None,
        "take_profit": float(req.take_profit) if req.take_profit else None,
    }

    async def _send_trade_placed_email():
        if _email_payload["is_demo"]:
            return
        try:
            from packages.common.src.smtp_mail import send_email, smtp_configured
            if not smtp_configured():
                return
            from packages.common.src.email_templates import render_trade_placed
            from packages.common.src.config import get_settings
            from datetime import datetime, timezone
            async with AsyncSessionLocal() as bg_db:
                u = (await bg_db.execute(
                    select(User).where(User.id == _email_payload["user_id"])
                )).scalar_one_or_none()
                await apply_email_brand(bg_db, u)
            if not u or not u.email:
                return
            if u.email.lower().endswith("@wallet.swisscresta.local"):
                return
            st = get_settings()
            subject, html, text = render_trade_placed(
                first_name=u.first_name,
                symbol=_email_payload["symbol"],
                side=_email_payload["side"],
                lots=_email_payload["lots"],
                order_type=_email_payload["order_type"],
                status=_email_payload["status"],
                price=_email_payload["price"],
                filled_price=_email_payload["filled_price"],
                stop_loss=_email_payload["stop_loss"],
                take_profit=_email_payload["take_profit"],
                when_utc=datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
                trader_app_url=st.TRADER_APP_URL or "https://trade.swisscresta.com",
            )
            await send_email(u.email, subject, html, text=text)
        except Exception as e:
            logger.warning("trade-placed email send failed: %s", e)

    asyncio.create_task(_send_trade_placed_email())

    # Fire-and-forget: notification + IB commission run in background (don't block response)
    if req.order_type == "market":
        # ── A-Book: forward trade to Corecen LP ──────────────────────────
        _pos_id_for_lp = str(position.id)
        _user_id_str = str(user_id)
        _symbol = instrument.symbol
        _side = req.side
        _lots = float(req.lots)
        _fill_price = float(fill_price)
        _sl = float(req.stop_loss) if req.stop_loss else None
        _tp = float(req.take_profit) if req.take_profit else None
        _leverage = account.leverage
        _contract_size = float(instrument.contract_size or 100000)
        _acct_id_str = str(account.id)
        _is_demo = bool(account.is_demo)

        async def _maybe_forward_to_corecen():
            # Demo account trades are always B-book — never forward to LP,
            # regardless of the user's A/B book_type flag.
            if _is_demo:
                return
            try:
                async with AsyncSessionLocal() as bg_db:
                    u = (await bg_db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
                    if u and (u.book_type or "B") == "A":
                        user_name = " ".join(filter(None, [u.first_name, u.last_name])) or ""
                        await corecen_trade_client.forward_trade_open(
                            position_id=_pos_id_for_lp,
                            user_id=_user_id_str,
                            user_email=u.email,
                            user_name=user_name,
                            symbol=_symbol,
                            side=_side,
                            volume=_lots,
                            open_price=_fill_price,
                            sl=_sl,
                            tp=_tp,
                            leverage=_leverage,
                            contract_size=_contract_size,
                            trading_account_id=_acct_id_str,
                        )
            except Exception as e:
                logger.error("[A-BOOK] Failed to forward trade open to Corecen: %s", e)

        asyncio.create_task(_maybe_forward_to_corecen())

        async def _post_order_tasks():
            async with AsyncSessionLocal() as bg_db:
                try:
                    await create_notification(
                        bg_db, user_id,
                        title=f"Order Filled — {instrument.symbol}",
                        message=f"{req.side.upper()} {req.lots} lots @ {order.filled_price}",
                        notif_type="trade", action_url="/trading",
                    )
                except Exception as e:
                    logger.warning("Post-order notification error: %s", e)
                try:
                    await distribute_ib_commission(
                        bg_db, user_id, order.id, req.lots, instrument.symbol
                    )
                except Exception as e:
                    logger.error("IB commission error: %s", e)
                await bg_db.commit()
        asyncio.create_task(_post_order_tasks())

    asyncio.create_task(fire_event(KafkaTopics.ORDERS, str(order.id), {
        "event": "order_placed",
        "order_id": str(order.id),
        "symbol": instrument.symbol,
        "side": req.side,
        "lots": str(req.lots),
        "status": str(order.status),
    }))

    try:
        await redis_client.publish(f"account:{account.id}", json.dumps({
            "type": "order_update",
            "order_id": str(order.id),
            "status": str(order.status),
        }))
    except Exception:
        pass

    sv = order.side.value if hasattr(order.side, 'value') else str(order.side)
    otype_val = order.order_type.value if hasattr(order.order_type, 'value') else str(order.order_type)
    status_val = order.status.value if hasattr(order.status, 'value') else str(order.status)

    return {
        "id": str(order.id),
        "position_id": str(position.id) if req.order_type == "market" else None,
        "account_id": str(order.account_id),
        "symbol": instrument.symbol,
        "order_type": otype_val,
        "side": sv,
        "status": status_val,
        "lots": float(order.lots),
        "price": float(order.price) if order.price else None,
        "stop_loss": float(order.stop_loss) if order.stop_loss else None,
        "take_profit": float(order.take_profit) if order.take_profit else None,
        "filled_price": float(order.filled_price) if order.filled_price else None,
        "commission": float(order.commission or 0),
        "swap": float(order.swap or 0),
        "comment": order.comment,
        "created_at": order.created_at.isoformat() if order.created_at else None,
    }


async def list_orders(account_id: UUID, user_id: UUID, status: str | None, db: AsyncSession) -> list[dict]:
    await validate_account(account_id, user_id, db)

    query = select(Order).where(Order.account_id == account_id)
    if status:
        query = query.where(Order.status == status)
    query = query.order_by(Order.created_at.desc()).limit(100)

    result = await db.execute(query)
    orders = result.scalars().all()

    items = []
    for o in orders:
        sv = o.side.value if hasattr(o.side, 'value') else str(o.side)
        otype_val = o.order_type.value if hasattr(o.order_type, 'value') else str(o.order_type)
        status_val = o.status.value if hasattr(o.status, 'value') else str(o.status)
        items.append({
            "id": str(o.id),
            "account_id": str(o.account_id),
            "symbol": o.instrument.symbol if o.instrument else "",
            "order_type": otype_val,
            "side": sv,
            "status": status_val,
            "lots": float(o.lots),
            "price": float(o.price) if o.price else None,
            "stop_loss": float(o.stop_loss) if o.stop_loss else None,
            "take_profit": float(o.take_profit) if o.take_profit else None,
            "filled_price": float(o.filled_price) if o.filled_price else None,
            "commission": float(o.commission or 0),
            "swap": float(o.swap or 0),
            "comment": o.comment,
            "created_at": o.created_at.isoformat() if o.created_at else None,
        })
    return items


async def _reject_if_maintenance():
    from packages.common.src.settings_store import get_bool_setting
    if await get_bool_setting("maintenance_mode", False):
        raise HTTPException(
            status_code=503,
            detail="Platform is under maintenance. Trading is temporarily disabled.",
        )


async def modify_order(order_id: UUID, req, user_id: UUID, db: AsyncSession) -> dict:
    await _reject_if_maintenance()
    result = await db.execute(select(Order).where(Order.id == order_id))
    order = result.scalar_one_or_none()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    await validate_account(order.account_id, user_id, db)

    status_val = order.status.value if hasattr(order.status, 'value') else str(order.status)
    if status_val != "pending":
        raise HTTPException(status_code=400, detail="Can only modify pending orders")

    if req.stop_loss is not None:
        order.stop_loss = req.stop_loss
    if req.take_profit is not None:
        order.take_profit = req.take_profit
    if req.price is not None:
        order.price = req.price
    if req.lots is not None:
        order.lots = req.lots

    await db.commit()
    return {"message": "Order modified"}


async def cancel_order(order_id: UUID, user_id: UUID, db: AsyncSession) -> dict:
    await _reject_if_maintenance()
    result = await db.execute(select(Order).where(Order.id == order_id))
    order = result.scalar_one_or_none()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    await validate_account(order.account_id, user_id, db)

    status_val = order.status.value if hasattr(order.status, 'value') else str(order.status)
    if status_val != "pending":
        raise HTTPException(status_code=400, detail="Can only cancel pending orders")

    order.status = "cancelled"
    await db.commit()

    return {"message": "Order cancelled"}


# ─── Positions ────────────────────────────────────────────────────────────

CLOSED_POSITIONS_LIST_CAP = 500


async def list_positions(account_id: UUID, user_id: UUID, status: str, db: AsyncSession) -> list[dict]:
    result = await db.execute(
        select(TradingAccount).where(
            TradingAccount.id == account_id,
            TradingAccount.user_id == user_id,
        )
    )
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Account not found")

    query = select(Position).where(Position.account_id == account_id)
    if status == "open":
        query = query.where(Position.status == "open")
        query = query.order_by(Position.created_at.desc())
    elif status == "closed":
        # Closed history grows forever — cap it to the most recent N (newest
        # closes first) instead of loading an account's entire past every poll.
        query = (
            query.where(Position.status == "closed")
            .order_by(Position.closed_at.desc().nullslast(), Position.created_at.desc())
            .limit(CLOSED_POSITIONS_LIST_CAP)
        )
    else:
        query = query.order_by(Position.created_at.desc())

    result = await db.execute(query)
    positions = result.scalars().all()

    # One query for all copy-trade links instead of one per position (N+1).
    copied_ids: set = set()
    if positions:
        copied_ids = set((await db.execute(
            select(CopyTrade.investor_position_id).where(
                CopyTrade.investor_position_id.in_([p.id for p in positions])
            )
        )).scalars().all())

    response = []
    for pos in positions:
        current_price = None
        profit = float(pos.profit or 0)
        sv = side_val(pos.side)
        contract_size = pos.instrument.contract_size if pos.instrument else Decimal("100000")

        tick_data = await price_cache.get(pos.instrument.symbol)
        pos_status = pos.status.value if hasattr(pos.status, 'value') else str(pos.status)

        if tick_data and pos_status == "open":
            tick = json.loads(tick_data)
            current_price = float(tick["bid"]) if sv == "buy" else float(tick["ask"])
            profit = float(await calc_pnl_live(pos.side, pos.open_price, Decimal(str(current_price)), pos.lots, contract_size, instrument=pos.instrument))

        trade_type = "copy_trade" if pos.id in copied_ids else "self_trade"

        pos_status_val = pos.status.value if hasattr(pos.status, 'value') else str(pos.status)
        response.append({
            "id": str(pos.id),
            "account_id": str(pos.account_id),
            "symbol": pos.instrument.symbol if pos.instrument else "",
            "side": sv,
            "lots": float(pos.lots),
            "open_price": float(pos.open_price),
            "current_price": current_price,
            "stop_loss": float(pos.stop_loss) if pos.stop_loss else None,
            "take_profit": float(pos.take_profit) if pos.take_profit else None,
            "swap": float(pos.swap or 0),
            "commission": float(pos.commission or 0),
            "profit": profit,
            "status": pos_status_val,
            "contract_size": float(contract_size),
            "trade_type": trade_type,
            # Whatever opened the position wrote this. A bot reconciling its
            # own book needs it to tell its positions from the ones the trader
            # opened by hand on the same account.
            "comment": pos.comment or "",
            "created_at": pos.created_at.isoformat() if pos.created_at else None,
            "closed_at": pos.closed_at.isoformat() if getattr(pos, 'closed_at', None) else None,
        })

    return response


async def modify_position(position_id: UUID, req, user_id: UUID, db: AsyncSession) -> dict:
    result = await db.execute(select(Position).where(Position.id == position_id))
    pos = result.scalar_one_or_none()
    if not pos:
        raise HTTPException(status_code=404, detail="Position not found")

    acct_result = await db.execute(
        select(TradingAccount).where(
            TradingAccount.id == pos.account_id,
            TradingAccount.user_id == user_id,
        )
    )
    acct_row = acct_result.scalar_one_or_none()
    if not acct_row:
        raise HTTPException(status_code=403, detail="Not your position")

    pos_status = pos.status.value if hasattr(pos.status, 'value') else str(pos.status)
    if pos_status != "open":
        raise HTTPException(status_code=400, detail="Position is not open")

    # MAM / copy: a follower's mirrored position is driven by the master's
    # strategy, so its SL/TP is NOT the follower's to edit. Reject bracket edits
    # on copied positions (the follower can still CLOSE the position). A copied
    # position is one that appears as a CopyTrade.investor_position_id — the same
    # marker list_positions uses to tag trade_type='copy_trade'.
    is_copy_child = (await db.execute(
        select(CopyTrade.id).where(CopyTrade.investor_position_id == position_id).limit(1)
    )).scalar_one_or_none() is not None
    if is_copy_child:
        raise HTTPException(
            status_code=400,
            detail="This is a copied position — its SL/TP is set by the master strategy and can't be edited here.",
        )

    sv = side_val(pos.side)
    is_buy = sv == "buy"

    # Validate against the price the position would CLOSE at RIGHT NOW — BUY at
    # bid, SELL at ask — the same quote the SL/TP engine triggers on. This is
    # what allows break-even and profit-locking stops (validating against the
    # OPEN price wrongly blocks them). If the feed is dead (missing or stale
    # tick) fall back to the conservative open-price rule rather than accepting
    # blindly, so a level that would instantly trigger is still refused.
    ref = pos.open_price
    ref_label = "open price"
    try:
        tick_raw = await price_cache.get(pos.instrument.symbol) if pos.instrument else None
        if tick_raw:
            tick = json.loads(tick_raw)
            if not is_tick_stale(tick):
                ref = Decimal(str(tick["bid"])) if is_buy else Decimal(str(tick["ask"]))
                ref_label = "current price"
    except Exception as _q_exc:
        logger.debug("modify SL/TP quote lookup failed for %s: %s",
                     getattr(pos.instrument, "symbol", "?"), _q_exc)

    check_sltp_levels(is_buy, req.stop_loss, req.take_profit, Decimal(str(ref)), ref_label)

    # Distinguish "field omitted" from "field explicitly null". Pydantic's
    # model_fields_set holds only the keys the client actually sent, so:
    #   - chart drag sends ONE key   → only that bracket changes
    #   - positions-panel Save sends BOTH keys → each is set, or REMOVED when
    #     the client sends null (an empty SL/TP field = "clear this bracket")
    # A plain `is not None` check made removal impossible — clearing a field
    # left the old level in place, so the chart line never disappeared.
    fields_set = req.model_fields_set
    updated = False
    if "stop_loss" in fields_set:
        pos.stop_loss = req.stop_loss  # None clears it
        updated = True
    if "take_profit" in fields_set:
        pos.take_profit = req.take_profit  # None clears it
        updated = True

    if updated:
        await db.commit()

        # Push a position_updated event so every client on this account (chart
        # lines, positions table, mobile) reflects the new SL/TP live via WS.
        try:
            await redis_client.publish(
                f"account:{acct_row.id}",
                json.dumps({
                    "type": "position_updated",
                    "position_id": str(position_id),
                    "stop_loss": float(pos.stop_loss) if pos.stop_loss else None,
                    "take_profit": float(pos.take_profit) if pos.take_profit else None,
                }),
            )
        except Exception as _pub_exc:
            logger.debug("position_updated publish failed: %s", _pub_exc)

        # ── A-Book: forward SL/TP update to Corecen LP ──────────────────
        _pos_id_str = str(position_id)
        _new_sl = float(pos.stop_loss) if pos.stop_loss else None
        _new_tp = float(pos.take_profit) if pos.take_profit else None
        _is_demo = bool(acct_row.is_demo)

        async def _maybe_forward_update_to_corecen():
            if _is_demo:
                return
            try:
                async with AsyncSessionLocal() as bg_db:
                    u = (await bg_db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
                    if u and (u.book_type or "B") == "A":
                        await corecen_trade_client.forward_trade_update(
                            position_id=_pos_id_str,
                            sl=_new_sl,
                            tp=_new_tp,
                        )
            except Exception as e:
                logger.error("[A-BOOK] Failed to forward SL/TP update to Corecen: %s", e)

        asyncio.create_task(_maybe_forward_update_to_corecen())

    return {
        "message": "Position modified",
        "stop_loss": float(pos.stop_loss) if pos.stop_loss else None,
        "take_profit": float(pos.take_profit) if pos.take_profit else None,
    }


async def close_position(
    position_id: UUID, req, user_id: UUID, db: AsyncSession,
    close_reason_override: str | None = None,
) -> dict:
    result = await db.execute(select(Position).where(Position.id == position_id))
    pos = result.scalar_one_or_none()
    if not pos:
        raise HTTPException(status_code=404, detail="Position not found")

    acct_result = await db.execute(
        select(TradingAccount).where(
            TradingAccount.id == pos.account_id,
            TradingAccount.user_id == user_id,
        )
    )
    account = acct_result.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=403, detail="Not your position")

    pos_status = pos.status.value if hasattr(pos.status, 'value') else str(pos.status)
    if pos_status != "open":
        raise HTTPException(status_code=400, detail="Position is not open")

    # Idempotent close guard (race-safe). Two concurrent closers — manual vs
    # manual (double-click / retry), manual vs the SL/TP engine, manual vs the
    # copy engine — could each pass the status check above and both book P&L +
    # write a duplicate TradeHistory row. Lock the row AND refresh its status
    # from the DB in one shot: FOR UPDATE serializes the closers on this row,
    # so the loser blocks until the winner commits; the refresh then pulls the
    # freshly-committed status into our already-loaded instance so the recheck
    # actually sees the race. (A plain re-select would return the stale
    # identity-map copy — status still 'open' in memory — and miss it. The
    # status column is a Postgres enum {open,closed,partially_closed} with no
    # intermediate 'closing' value, so the lock, not a marker state, provides
    # mutual exclusion. Same guarantee as sltp_engine._close_position, which is
    # safe with a plain re-select only because it runs in a fresh per-tick
    # session with an empty identity map.)
    await db.refresh(pos, attribute_names=["status"], with_for_update=True)
    locked_status = pos.status.value if hasattr(pos.status, "value") else str(pos.status)
    if locked_status != "open":
        raise HTTPException(status_code=409, detail="Position is already being closed")

    # Lock the ACCOUNT row before any balance read/mutate below. place_order
    # locks the account FOR UPDATE, but close_position previously only locked the
    # Position row — so two concurrent closes on the SAME account both read the
    # pre-close balance under MVCC and the last commit overwrote the first (lost
    # update). A trader could close a winning + losing hedge at once and have the
    # loss erased, manufacturing funds. Lock position→account (matches the SL/TP
    # and stop-out engines; place_order locks only the account, so no deadlock).
    account = await lock_account(db, pos.account_id, user_id=user_id)
    if account is None:
        raise HTTPException(status_code=403, detail="Not your position")

    # MAM gives followers independent control of their own allocated account:
    # a follower CAN close their mirrored position (it lives on the follower's
    # account). If the master later closes the original, the copy engine looks
    # this position up, finds it already closed, and skips it — no divergence
    # error. (Previously this raised 403 and only the master could close.)

    tick_data = await price_cache.get(pos.instrument.symbol)
    if not tick_data:
        raise HTTPException(status_code=400, detail="No price available")

    tick = json.loads(tick_data)
    # C-TRADE-5: refuse to settle a close against a stale quote (market closed
    # or feed frozen). get_current_price() and modify_position() already guard
    # this; close_position read the cache directly and could realise P&L at an
    # old price. Same is_tick_stale() check keeps every execution path aligned.
    if is_tick_stale(tick):
        raise HTTPException(status_code=400, detail="Price feed is stale; try again shortly")
    sv = side_val(pos.side)
    c_bid = Decimal(str(tick["bid"]))
    c_ask = Decimal(str(tick["ask"]))
    had_spread_override = pos.spread_override is not None
    if had_spread_override and pos.instrument:
        # Per-trade override: close at the SAME spread the trader saw live while
        # this position was open (admin set it on the running trade), re-centered
        # around the current mid. Takes precedence over the per-user config
        # spread so what they saw is what they realise.
        mid = (c_bid + c_ask) / Decimal("2")
        pip = Decimal(str(pos.instrument.pip_size or "0.0001"))
        digits = int(pos.instrument.digits or 5)
        c_bid, c_ask = symmetric_quote_from_mid(
            mid, Decimal(str(pos.spread_override)),
            (pos.spread_override_type or "pips"), pip, digits, Decimal("0"),
        )
    elif _get_settings().USER_SPREAD_AT_EXECUTION and pos.instrument:
        # Per-user execution spread (opt-in) — mirror the open fill so the spread
        # is crossed exactly once per round trip at the user's own rate. Off by
        # default → close uses the global broadcast bid/ask.
        try:
            c_bid, c_ask = await resolve_user_quote(
                db, pos.instrument, c_bid, c_ask,
                user_id=user_id, account_group_id=account.account_group_id,
                trading_account_id=account.id,
            )
        except Exception as _uq_exc:
            logger.warning("user quote (close) failed for %s, using broadcast: %s",
                           pos.instrument.symbol, _uq_exc)
    close_price = c_bid if sv == "buy" else c_ask
    contract_size = pos.instrument.contract_size if pos.instrument else Decimal("100000")

    # C-TRADE-2: the schema bounds lots to 0 < lots <= 100; reject an explicit
    # request to close MORE than the open size (previously silently clamped,
    # which masked client bugs). None = close the whole position.
    if req.lots is not None and Decimal(str(req.lots)) > pos.lots:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot close {req.lots} lots; position holds {pos.lots}.",
        )
    close_lots = Decimal(str(req.lots)) if req.lots and Decimal(str(req.lots)) < pos.lots else pos.lots
    is_partial = close_lots < pos.lots

    full_profit = await calc_pnl_live(pos.side, pos.open_price, close_price, pos.lots, contract_size, instrument=pos.instrument)

    # If the market price has already crossed the position's SL/TP level, label
    # this close as SL/TP in trade history instead of "manual" — covers the case
    # where the SL/TP engine was racing and the user's close request landed first.
    detected_reason = "manual"
    if pos.stop_loss:
        sl = Decimal(str(pos.stop_loss))
        if sv == "buy" and close_price <= sl:
            detected_reason = "sl"
        elif sv == "sell" and close_price >= sl:
            detected_reason = "sl"
    if detected_reason == "manual" and pos.take_profit:
        tp = Decimal(str(pos.take_profit))
        if sv == "buy" and close_price >= tp:
            detected_reason = "tp"
        elif sv == "sell" and close_price <= tp:
            detected_reason = "tp"
    # Caller-supplied audit label (e.g. "algo_close") — only replaces the
    # default "manual"; a detected SL/TP crossing always wins.
    if close_reason_override and detected_reason == "manual":
        detected_reason = close_reason_override

    if is_partial:
        ratio = close_lots / pos.lots
        partial_profit = full_profit * ratio
        partial_commission = (pos.commission or Decimal("0")) * ratio
        partial_swap = (pos.swap or Decimal("0")) * ratio

        pos.lots -= close_lots
        # Attribute the already-charged commission / accrued swap to the
        # portion being realized vs. the portion that remains. Without this
        # the row display and later full-close history both carried the
        # original full-size commission on the shrunken position (observed
        # end-to-end test 2026-10-16: 0.10 lots × $3.36 open commission,
        # closed 70%, remaining 0.03 position still displayed $3.36 instead
        # of the correct $1.01). Pure accounting field — no money moves,
        # commission was collected once at open.
        remaining_ratio = Decimal("1") - ratio
        pos.commission = (pos.commission or Decimal("0")) * remaining_ratio
        pos.swap = (pos.swap or Decimal("0")) * remaining_ratio

        history = TradeHistory(
            position_id=pos.id,
            account_id=pos.account_id,
            instrument_id=pos.instrument_id,
            side=pos.side,
            lots=close_lots,
            open_price=pos.open_price,
            close_price=close_price,
            swap=partial_swap,
            commission=partial_commission,
            profit=partial_profit,
            close_reason=detected_reason,
            opened_at=pos.created_at,
            closed_at=datetime.utcnow(),
        )
        db.add(history)

        account.balance += partial_profit
        partial_margin = (close_lots * contract_size * pos.open_price) / Decimal(str(account.leverage))
        account.margin_used = max(Decimal("0"), (account.margin_used or Decimal("0")) - partial_margin)

        result_msg = f"Partial close: {close_lots} lots"
        result_profit = partial_profit
    else:
        pos.status = "closed"
        pos.close_price = close_price
        pos.profit = full_profit
        pos.closed_at = datetime.utcnow()

        history = TradeHistory(
            position_id=pos.id,
            account_id=pos.account_id,
            instrument_id=pos.instrument_id,
            side=pos.side,
            lots=pos.lots,
            open_price=pos.open_price,
            close_price=close_price,
            swap=pos.swap or Decimal("0"),
            commission=pos.commission or Decimal("0"),
            profit=full_profit,
            close_reason=detected_reason,
            opened_at=pos.created_at,
            closed_at=datetime.utcnow(),
        )
        db.add(history)

        account.balance += full_profit
        margin_release = (pos.lots * contract_size * pos.open_price) / Decimal(str(account.leverage))
        account.margin_used = max(Decimal("0"), (account.margin_used or Decimal("0")) - margin_release)

        result_msg = "Position closed"
        result_profit = full_profit

    # Recompute margin_used from the REMAINING open positions instead of trusting
    # the incremental subtraction above — over many trades the running value can
    # drift/stick, which then wrongly blocks new orders with "Insufficient
    # margin" on an account that actually has plenty free. This self-heals it.
    _rem = await db.execute(
        select(Position).options(selectinload(Position.instrument)).where(
            Position.account_id == account.id, Position.status == "open",
        )
    )
    _om = Decimal("0")
    for _p in _rem.scalars().all():
        _cs = (_p.instrument.contract_size if _p.instrument else None) or Decimal("100000")
        _om += (_p.lots * _cs * _p.open_price) / Decimal(str(account.leverage))
    account.margin_used = _om
    account.equity = account.balance + (account.credit or Decimal("0"))
    account.free_margin = account.equity - (account.margin_used or Decimal("0"))

    tx = Transaction(
        user_id=user_id,
        account_id=account.id,
        type="profit" if result_profit >= 0 else "loss",
        amount=result_profit,
        balance_after=account.balance,
        reference_id=pos.id,
        description=f"{'Partial ' if is_partial else ''}Close {pos.instrument.symbol} {sv} {close_lots} lots @ {close_price}",
    )
    db.add(tx)

    # Bonus wagering — feed this trade's lots into the FIFO release queue.
    # Demo accounts skipped inside the function so users can't farm demo
    # volume to release real bonus money. Errors swallowed so a bonus
    # release bug can never block a close.
    try:
        await wallet_service.release_bonuses_after_trade(
            user_id=user_id,
            traded_lots=Decimal(str(close_lots)),
            is_demo_account=bool(account.is_demo),
            db=db,
        )
    except Exception as _bonus_exc:
        logger.debug("bonus release after close failed: %s", _bonus_exc)

    await db.commit()

    # A fully-closed trade that carried a per-trade spread override no longer
    # drives the owner's live quote — revert it instantly (the override is
    # keyed on OPEN positions). A partial close keeps the position open, so its
    # override stays in force and we must NOT revert.
    if had_spread_override and not is_partial:
        try:
            await publish_instrument_config_reload()
        except Exception:
            pass

    # Fire-and-forget: notification, Kafka event, Redis publish — don't block response
    _pos_symbol = pos.instrument.symbol if pos.instrument else ""
    _pos_id = str(pos.id)
    _acct_id = str(account.id)
    _profit_str = str(result_profit)
    pnl_str = f"+${float(result_profit):.2f}" if result_profit >= 0 else f"-${abs(float(result_profit)):.2f}"

    async def _post_close_tasks():
        async with AsyncSessionLocal() as bg_db:
            try:
                await create_notification(
                    bg_db, user_id,
                    title=f"{'Partial Close' if is_partial else 'Position Closed'} — {_pos_symbol}",
                    message=f"{sv.upper()} {close_lots} lots @ {close_price} | P&L: {pnl_str}",
                    notif_type="trade", action_url="/trading",
                )
            except Exception:
                pass
        try:
            await redis_client.publish(f"account:{_acct_id}", json.dumps({
                "type": "position_closed",
                "position_id": _pos_id,
                "profit": _profit_str,
            }))
        except Exception:
            pass

    asyncio.create_task(_post_close_tasks())
    asyncio.create_task(fire_event(KafkaTopics.TRADES, _pos_id, {
        "event": "position_closed",
        "position_id": _pos_id,
        "symbol": _pos_symbol,
        "profit": _profit_str,
        "partial": is_partial,
    }))

    # ── A-Book: forward close to Corecen LP ──────────────────────────
    _close_price_f = float(close_price)
    _result_profit_f = float(result_profit)
    _close_reason = detected_reason.upper() if detected_reason != "manual" else "USER"
    _is_demo = bool(account.is_demo)

    async def _maybe_forward_close_to_corecen():
        if _is_demo:
            return
        try:
            async with AsyncSessionLocal() as bg_db:
                u = (await bg_db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
                if u and (u.book_type or "B") == "A":
                    await corecen_trade_client.forward_trade_close(
                        position_id=_pos_id,
                        close_price=_close_price_f,
                        pnl=_result_profit_f,
                        closed_by=_close_reason,
                    )
        except Exception as e:
            logger.error("[A-BOOK] Failed to forward trade close to Corecen: %s", e)

    asyncio.create_task(_maybe_forward_close_to_corecen())

    return {
        "message": result_msg,
        "close_price": float(close_price),
        "profit": float(result_profit),
        "lots_closed": float(close_lots),
        "remaining_lots": float(pos.lots) if is_partial else 0,
        "balance": float(account.balance),
    }
