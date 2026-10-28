"""Trading Service — order placement & lifecycle (split from trading_service.py)."""
from ._helpers import *  # noqa: F401,F403
from ._helpers import _get_settings, _reject_if_maintenance  # noqa: F401


async def place_order(
    req,
    request: Request,
    user_id: UUID,
    ip_address: str | None,
    db: AsyncSession,
) -> dict:
    from packages.common.src.settings_store import get_bool_setting, get_int_setting, get_float_setting
    from ...engines.ib_engine import distribute_ib_commission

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
        # NOTE (2026-10-19): the per-trade A-book → Corecen LP forward was
        # removed. A/B book is still tagged on every user; the engine routes
        # by that flag. If a real LP integration is picked up again later
        # it should be re-added here (open + sltp/risk-engine close +
        # trading_service.modify_sltp). Keeping the old scaffolding would
        # just confuse the next person maintaining this flow.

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

