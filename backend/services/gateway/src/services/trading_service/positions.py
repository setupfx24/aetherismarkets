"""Trading Service — position management & close (split from trading_service.py)."""
from ._helpers import *  # noqa: F401,F403
from ._helpers import _get_settings  # noqa: F401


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

        # (Removed 2026-10-19) The A-book Corecen LP SL/TP forward lived
        # here. See the open-trade note in trading_service for the full
        # story — if an LP integration comes back later it should mirror
        # the pattern that was here, dispatched off the user's book_type.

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
            position_id=pos.id,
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

    # (Removed 2026-10-19) A-book Corecen LP close forward lived here.

    return {
        "message": result_msg,
        "close_price": float(close_price),
        "profit": float(result_profit),
        "lots_closed": float(close_lots),
        "remaining_lots": float(pos.lots) if is_partial else 0,
        "balance": float(account.balance),
    }

