"""Admin Trades — positions, orders, history, modify, close (split)."""
from ._helpers import *  # noqa: F401,F403
from ._helpers import _get_live_price, _fresh_close_quote, _same_minute  # noqa: F401


async def list_positions(
    page: int, per_page: int, status_filter: str, db: AsyncSession,
    user_id: uuid.UUID | None = None,
    user_ids: list | None = None,
    account_id: uuid.UUID | None = None,
):
    # Exclude demo-account activity from admin views (demo trades are practice-only).
    query = (
        select(Position)
        .join(TradingAccount, Position.account_id == TradingAccount.id)
        .where(TradingAccount.is_demo == False)
    )
    # Per-user filter for the user-detail ledger page. Joined on
    # TradingAccount (positions are scoped to accounts, not users
    # directly) so this picks up every account the user owns.
    if user_id is not None:
        query = query.where(TradingAccount.user_id == user_id)
    # Narrows further to one of that user's accounts for the per-account
    # drill-down on the user-detail page (CT vs PM vs CF etc.).
    if account_id is not None:
        query = query.where(Position.account_id == account_id)
    # White-label pool scoping (broker actors); None = unscoped.
    if user_ids is not None:
        query = query.where(TradingAccount.user_id.in_(user_ids))
    if status_filter == "open":
        query = query.where(Position.status == PositionStatus.OPEN.value)
    elif status_filter == "closed":
        query = query.where(Position.status == PositionStatus.CLOSED.value)

    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    query = query.order_by(Position.created_at.desc()).offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)
    positions = result.scalars().all()

    items = []
    for pos in positions:
        acc_q = await db.execute(select(TradingAccount).where(TradingAccount.id == pos.account_id))
        acc = acc_q.scalar_one_or_none()

        user_email = None
        user_id = None
        account_number = None
        book_type = None
        is_demo = False
        if acc:
            account_number = acc.account_number
            is_demo = bool(acc.is_demo)
            user_q = await db.execute(select(User).where(User.id == acc.user_id))
            usr = user_q.scalar_one_or_none()
            if usr:
                user_email = usr.email
                user_id = str(usr.id)
                book_type = (usr.book_type or "B").upper()
        # LP-forwarded when a LIVE account belongs to an A-book user —
        # demo trades always stay internal (b-book engine), never hit LP.
        is_lp_forwarded = (book_type == "A") and not is_demo

        inst_q = await db.execute(select(Instrument).where(Instrument.id == pos.instrument_id))
        inst = inst_q.scalar_one_or_none()

        side_val = pos.side.value if hasattr(pos.side, "value") else str(pos.side)
        status_val = pos.status.value if hasattr(pos.status, "value") else str(pos.status)
        current_price = None
        profit = float(pos.profit or 0)

        if status_val == "open" and inst:
            tick = await _get_live_price(inst.symbol)
            if tick:
                current_price = float(tick["bid"]) if side_val == "buy" else float(tick["ask"])
                contract_size = float(inst.contract_size or 100000)
                lots = float(pos.lots or 0)
                open_p = float(pos.open_price or 0)
                if side_val == "buy":
                    profit = (current_price - open_p) * lots * contract_size
                else:
                    profit = (open_p - current_price) * lots * contract_size

        items.append(PositionOut(
            id=str(pos.id),
            account_id=str(pos.account_id),
            instrument_symbol=inst.symbol if inst else None,
            side=side_val,
            status=status_val,
            lots=float(pos.lots or 0),
            open_price=float(pos.open_price or 0),
            close_price=current_price if status_val == "open" else (float(pos.close_price) if pos.close_price else None),
            stop_loss=float(pos.stop_loss) if pos.stop_loss is not None else None,
            take_profit=float(pos.take_profit) if pos.take_profit is not None else None,
            swap=float(pos.swap or 0),
            commission=float(pos.commission or 0),
            profit=round(profit, 2),
            contract_size=float(inst.contract_size) if inst and inst.contract_size is not None else None,
            pip_size=float(inst.pip_size) if inst and inst.pip_size is not None else None,
            digits=int(inst.digits) if inst and inst.digits is not None else None,
            spread_override=float(pos.spread_override) if pos.spread_override is not None else None,
            spread_override_type=pos.spread_override_type,
            comment=pos.comment,
            is_admin_modified=pos.is_admin_modified or False,
            created_at=pos.created_at,
            user_email=user_email,
            user_id=user_id,
            account_number=account_number,
            book_type=book_type,
            is_demo=is_demo,
            is_lp_forwarded=is_lp_forwarded,
        ))

    return PaginatedResponse(items=items, total=total, page=page, per_page=per_page)


async def list_orders(
    page: int, per_page: int, status_filter: str, db: AsyncSession,
    user_ids: list | None = None,
):
    query = (
        select(Order)
        .join(TradingAccount, Order.account_id == TradingAccount.id)
        .where(TradingAccount.is_demo == False)
    )
    if user_ids is not None:
        query = query.where(TradingAccount.user_id.in_(user_ids))
    if status_filter == "pending":
        query = query.where(Order.status == OrderStatus.PENDING)
    elif status_filter == "filled":
        query = query.where(Order.status == OrderStatus.FILLED)

    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    query = query.order_by(Order.created_at.desc()).offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)
    orders = result.scalars().all()

    items = []
    for o in orders:
        acc_q = await db.execute(select(TradingAccount).where(TradingAccount.id == o.account_id))
        acc = acc_q.scalar_one_or_none()
        user_email = None
        account_number = None
        if acc:
            account_number = acc.account_number
            user_q = await db.execute(select(User).where(User.id == acc.user_id))
            usr = user_q.scalar_one_or_none()
            if usr:
                user_email = usr.email

        inst_q = await db.execute(select(Instrument).where(Instrument.id == o.instrument_id))
        inst = inst_q.scalar_one_or_none()

        items.append(OrderOut(
            id=str(o.id),
            account_id=str(o.account_id),
            instrument_symbol=inst.symbol if inst else None,
            order_type=o.order_type.value if hasattr(o.order_type, "value") else str(o.order_type),
            side=o.side.value if hasattr(o.side, "value") else str(o.side),
            status=o.status.value if hasattr(o.status, "value") else str(o.status),
            lots=float(o.lots or 0),
            price=float(o.price) if o.price else None,
            stop_loss=float(o.stop_loss) if o.stop_loss else None,
            take_profit=float(o.take_profit) if o.take_profit else None,
            filled_price=float(o.filled_price) if o.filled_price else None,
            commission=float(o.commission or 0),
            swap=float(o.swap or 0),
            comment=o.comment,
            is_admin_created=o.is_admin_created or False,
            created_at=o.created_at,
            user_email=user_email,
            account_number=account_number,
        ))

    return PaginatedResponse(items=items, total=total, page=page, per_page=per_page)


async def list_trade_history(
    page: int, per_page: int, db: AsyncSession,
    user_id: uuid.UUID | None = None,
    user_ids: list | None = None,
    account_id: uuid.UUID | None = None,
):
    query = (
        select(TradeHistory)
        .join(TradingAccount, TradeHistory.account_id == TradingAccount.id)
        .where(TradingAccount.is_demo == False)
    )
    if user_id is not None:
        query = query.where(TradingAccount.user_id == user_id)
    if account_id is not None:
        query = query.where(TradeHistory.account_id == account_id)
    if user_ids is not None:
        query = query.where(TradingAccount.user_id.in_(user_ids))
    count_q = select(func.count()).select_from(query.subquery())
    total = (await db.execute(count_q)).scalar() or 0

    query = query.order_by(TradeHistory.closed_at.desc()).offset((page - 1) * per_page).limit(per_page)
    result = await db.execute(query)
    trades = result.scalars().all()

    # AI-originated positions on this page, in one batched lookup, so the
    # admin can tell a strategy's trade from a hand-placed one. Previously
    # the history view rendered every non-copy trade as "Manual".
    ai_pos_ids: set = set()
    _pos_ids = [t.position_id for t in trades if t.position_id is not None]
    if _pos_ids:
        from packages.common.src.models import AIStrategyTrade
        ai_pos_ids = set((await db.execute(
            select(AIStrategyTrade.position_id)
            .where(AIStrategyTrade.position_id.in_(_pos_ids))
        )).scalars().all())

    items = []
    for t in trades:
        inst_q = await db.execute(select(Instrument).where(Instrument.id == t.instrument_id))
        inst = inst_q.scalar_one_or_none()

        acc_q = await db.execute(select(TradingAccount).where(TradingAccount.id == t.account_id))
        acc = acc_q.scalar_one_or_none()
        user_email = None
        account_number = None
        if acc:
            account_number = acc.account_number
            user_q = await db.execute(select(User).where(User.id == acc.user_id))
            usr = user_q.scalar_one_or_none()
            if usr:
                user_email = usr.email

        # Pull SL/TP off the originating position so the history row
        # carries the limits the trader had set at close time. The
        # Position row stays after close (status flips to 'closed' but
        # the row is preserved for the audit trail), so this read is
        # cheap and accurate.
        pos_sl = None
        pos_tp = None
        if t.position_id:
            pos_q = await db.execute(select(Position).where(Position.id == t.position_id))
            pos = pos_q.scalar_one_or_none()
            if pos:
                pos_sl = float(pos.stop_loss) if pos.stop_loss is not None else None
                pos_tp = float(pos.take_profit) if pos.take_profit is not None else None

        items.append(TradeHistoryOut(
            id=str(t.id),
            account_id=str(t.account_id),
            instrument_symbol=inst.symbol if inst else None,
            side=t.side.value if hasattr(t.side, "value") else str(t.side),
            lots=float(t.lots or 0),
            open_price=float(t.open_price or 0),
            close_price=float(t.close_price or 0),
            stop_loss=pos_sl,
            take_profit=pos_tp,
            swap=float(t.swap or 0),
            commission=float(t.commission or 0),
            profit=float(t.profit or 0),
            close_reason=getattr(t, 'close_reason', None) or "manual",
            is_ai=t.position_id in ai_pos_ids,
            opened_at=t.opened_at,
            closed_at=t.closed_at,
            user_email=user_email,
            account_number=account_number,
        ))

    return PaginatedResponse(items=items, total=total, page=page, per_page=per_page)


async def modify_position(
    position_id: uuid.UUID, body: ModifyPositionRequest,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
    *, allow_risk_edits: bool = False,
) -> dict:
    """Edit an OPEN position. SL/TP, commission, swap and the spread override
    are open to `trades.modify`; changing the trade's economics — open_price,
    lots, side or open_time — additionally needs a risk role (C2): the caller
    passes allow_risk_edits=True only for super_admin / risk_manager. Values
    equal to the current ones are not changes (the admin UI pre-fills them)."""
    result = await db.execute(
        select(Position).where(Position.id == position_id)
        .with_for_update().execution_options(populate_existing=True)
    )
    pos = result.scalar_one_or_none()
    if not pos:
        raise HTTPException(status_code=404, detail="Position not found")
    if (pos.status.value if hasattr(pos.status, 'value') else pos.status) != PositionStatus.OPEN.value:
        raise HTTPException(status_code=400, detail="Position is not open")

    # A-book guard: positions on a non-demo account whose owner is book_type='A'
    # are forwarded to the LP — admin cannot edit them locally because the
    # broker no longer owns the risk. Only B-book (internal) trades are editable.
    acc_q = await db.execute(select(TradingAccount).where(TradingAccount.id == pos.account_id))
    acc = acc_q.scalar_one_or_none()
    if acc and not acc.is_demo:
        usr_q = await db.execute(select(User).where(User.id == acc.user_id))
        usr = usr_q.scalar_one_or_none()
        if usr and (usr.book_type or "B").upper() == "A":
            raise HTTPException(
                status_code=403,
                detail="A-book trade — forwarded to LP, cannot be edited from admin.",
            )

    def _side_str(s) -> str:
        return s.value if hasattr(s, "value") else str(s)

    # ── C2: which economics fields does this request ACTUALLY change? ──
    new_open_price = Decimal(str(body.open_price)) if body.open_price is not None else None
    new_lots = Decimal(str(body.lots)) if body.lots is not None else None
    new_side = None
    if body.side is not None:
        new_side = body.side.strip().lower()
        if new_side not in ("buy", "sell"):
            raise HTTPException(status_code=400, detail="side must be 'buy' or 'sell'")
    cur_side = _side_str(pos.side).lower() if pos.side is not None else None
    open_price_changed = new_open_price is not None and (
        pos.open_price is None or new_open_price != Decimal(str(pos.open_price))
    )
    lots_changed = new_lots is not None and (
        pos.lots is None or new_lots != Decimal(str(pos.lots))
    )
    side_changed = new_side is not None and new_side != cur_side
    open_time_changed = body.open_time is not None and not _same_minute(body.open_time, pos.created_at)
    risk_fields = [
        name for name, changed in (
            ("open_price", open_price_changed), ("lots", lots_changed),
            ("side", side_changed), ("open_time", open_time_changed),
        ) if changed
    ]
    if risk_fields and not allow_risk_edits:
        raise HTTPException(
            status_code=403,
            detail=(
                "Changing " + ", ".join(risk_fields) + " on an open position "
                "requires super_admin or risk_manager."
            ),
        )

    old_values = {
        "stop_loss": float(pos.stop_loss) if pos.stop_loss is not None else None,
        "take_profit": float(pos.take_profit) if pos.take_profit is not None else None,
        "open_price": float(pos.open_price) if pos.open_price else None,
        "commission": float(pos.commission) if pos.commission else 0,
        "swap": float(pos.swap) if pos.swap else 0,
        "lots": float(pos.lots) if pos.lots else None,
        "side": _side_str(pos.side) if pos.side else None,
        "created_at": pos.created_at.isoformat() if pos.created_at else None,
    }

    # For SL/TP we need to distinguish "field omitted" (don't touch)
    # from "field explicitly null" (clear it). Pydantic v2 tracks
    # which keys were actually present in the request body via
    # `model_fields_set`; we use that to decide whether to write.
    # Without this, admin clearing the SL/TP input on the Edit modal
    # silently does nothing because `stop_loss is not None` short-
    # circuits the clear case. Reported bug: "TP/SL edit nahi hota,
    # purana SL TP show karta rehta hai".
    fields_set = body.model_fields_set
    if "stop_loss" in fields_set:
        pos.stop_loss = Decimal(str(body.stop_loss)) if body.stop_loss is not None else None
    if "take_profit" in fields_set:
        pos.take_profit = Decimal(str(body.take_profit)) if body.take_profit is not None else None
    if open_price_changed:
        pos.open_price = new_open_price
    if body.commission is not None:
        pos.commission = Decimal(str(body.commission))
    if body.swap is not None:
        pos.swap = Decimal(str(body.swap))
    if lots_changed:
        pos.lots = new_lots
    if open_time_changed:
        pos.created_at = body.open_time

    # Temporary per-trade spread override. Omitted-vs-null: present + null clears
    # it (revert to config spread). Setting it makes THIS trade's live quote use
    # this spread while it stays open; it drops the moment the trade closes.
    spread_override_changed = False
    if "spread_override" in fields_set:
        if body.spread_override is not None:
            pos.spread_override = Decimal(str(body.spread_override))
            pos.spread_override_type = (body.spread_override_type or "pips").lower()
        else:
            pos.spread_override = None
            pos.spread_override_type = None
        spread_override_changed = True

    # Side flip — buy ↔ sell. The position object stores an enum so we
    # coerce the string from the body into OrderSide. We do NOT touch
    # the unrealized P&L here: it's computed from side + current price
    # on every tick, so the sign reverses naturally on the next read.
    # SL/TP semantics also reverse (was-buy-with-TP-above-open becomes
    # sell-with-TP-below-open if admin doesn't also update the SL/TP),
    # so admins are expected to set sensible SL/TP in the same call
    # when flipping side.
    if side_changed:
        pos.side = OrderSide.BUY if new_side == "buy" else OrderSide.SELL

    pos.is_admin_modified = True
    pos.updated_at = datetime.utcnow()

    new_values = {
        "stop_loss": float(pos.stop_loss) if pos.stop_loss is not None else None,
        "take_profit": float(pos.take_profit) if pos.take_profit is not None else None,
        "open_price": float(pos.open_price) if pos.open_price else None,
        "commission": float(pos.commission) if pos.commission else 0,
        "swap": float(pos.swap) if pos.swap else 0,
        "lots": float(pos.lots) if pos.lots else None,
        "side": _side_str(pos.side) if pos.side else None,
        "created_at": pos.created_at.isoformat() if pos.created_at else None,
    }

    copy_trades_q = await db.execute(
        select(CopyTrade).where(
            CopyTrade.master_position_id == position_id,
            CopyTrade.status == "open",
        )
    )
    updated_copies = 0
    for ct in copy_trades_q.scalars().all():
        inv_pos = await db.get(Position, ct.investor_position_id)
        if not inv_pos:
            continue
        inv_status = inv_pos.status.value if hasattr(inv_pos.status, 'value') else str(inv_pos.status)
        if inv_status != "open":
            continue
        if open_price_changed:
            inv_pos.open_price = new_open_price
        # Same omitted-vs-null treatment for the mirrored follower:
        # clearing on master clears on follower.
        if "stop_loss" in fields_set:
            inv_pos.stop_loss = Decimal(str(body.stop_loss)) if body.stop_loss is not None else None
        if "take_profit" in fields_set:
            inv_pos.take_profit = Decimal(str(body.take_profit)) if body.take_profit is not None else None
        # Mirror the side flip onto the follower so the copy stays
        # aligned with the master after admin's correction.
        if side_changed:
            inv_pos.side = pos.side
        inv_pos.is_admin_modified = True
        inv_pos.updated_at = datetime.utcnow()
        updated_copies += 1

    await write_audit_log(
        db, admin_id, "modify_position", "position", position_id,
        old_values=old_values,
        new_values={
            **new_values, "copies_updated": updated_copies,
            "risk_fields_changed": risk_fields, "reason": body.reason,
        },
        ip_address=ip_address,
    )
    await db.commit()
    # An admin spread override on a running trade must show LIVE on the owner's
    # /ws/prices stream (price + chart + P&L) at once, not on the 30s poll.
    if spread_override_changed:
        try:
            await publish_instrument_config_reload()
        except Exception:
            pass
    return {"message": f"Position modified successfully. {updated_copies} copy trades updated."}


async def close_position(
    position_id: uuid.UUID, body: ClosePositionRequest,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
    *, allow_supplied_price: bool = False, enforce_price_band: bool = True,
) -> dict:
    """Admin close of an OPEN position (C2).

    * No close_price → books at the FRESH market quote (400 if stale/missing).
    * A supplied close_price needs a risk role (allow_supplied_price) and,
      unless enforce_price_band=False (super_admin), must be within 5% of a
      fresh quote — no fresh quote means no supplied-price close.
    * A-book positions (forwarded to the LP) are never closed locally.
    * Position then account are row-locked (same order as the trader close),
      and the realised P&L is written to the ledger like any other close.
    """
    result = await db.execute(
        select(Position).where(Position.id == position_id)
        .with_for_update().execution_options(populate_existing=True)
    )
    pos = result.scalar_one_or_none()
    if not pos:
        raise HTTPException(status_code=404, detail="Position not found")
    if (pos.status.value if hasattr(pos.status, 'value') else pos.status) != PositionStatus.OPEN.value:
        raise HTTPException(status_code=400, detail="Position is not open")

    side_val = (pos.side.value if hasattr(pos.side, "value") else str(pos.side)).lower()

    acc = (
        await db.execute(
            select(TradingAccount).where(TradingAccount.id == pos.account_id)
            .with_for_update().execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()

    # A-book guard — same rule as modify_position: the LP holds the risk, a
    # local close would desync the book.
    if acc is not None and not acc.is_demo:
        owner = (await db.execute(select(User).where(User.id == acc.user_id))).scalar_one_or_none()
        if owner is not None and (owner.book_type or "B").upper() == "A":
            raise HTTPException(
                status_code=403,
                detail="A-book trade — forwarded to LP, cannot be closed from admin.",
            )

    inst_q = await db.execute(select(Instrument).where(Instrument.id == pos.instrument_id))
    inst = inst_q.scalar_one_or_none()
    contract_size = Decimal(str(inst.contract_size)) if inst and inst.contract_size else Decimal("100000")

    market_px = await _fresh_close_quote(getattr(inst, "symbol", None), side_val)
    supplied = body.close_price is not None
    if supplied:
        if not allow_supplied_price:
            raise HTTPException(
                status_code=403,
                detail="Closing at a supplied price requires super_admin or risk_manager. "
                       "Omit close_price to close at market.",
            )
        close_price = Decimal(str(body.close_price))
        if not close_price.is_finite() or close_price <= 0:
            raise HTTPException(status_code=422, detail="close_price must be a positive number")
        if enforce_price_band:
            if market_px is None:
                raise HTTPException(
                    status_code=409,
                    detail="No fresh market quote to validate the supplied close price.",
                )
            if abs(close_price - market_px) > market_px * ADMIN_CLOSE_PRICE_BAND:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"Close price {close_price} is more than "
                        f"{int(ADMIN_CLOSE_PRICE_BAND * 100)}% away from the market ({market_px})."
                    ),
                )
    else:
        if market_px is None:
            raise HTTPException(status_code=400, detail="No fresh market price available")
        close_price = market_px

    open_price = pos.open_price or Decimal("0")
    lots = pos.lots or Decimal("0")

    if side_val == "buy":
        profit = (close_price - open_price) * lots * contract_size
    else:
        profit = (open_price - close_price) * lots * contract_size
    from packages.common.src.trading_service import quote_to_account_pnl
    profit = quote_to_account_pnl(
        profit,
        getattr(inst, "base_currency", None),
        getattr(inst, "quote_currency", None),
        close_price,
        symbol=getattr(inst, "symbol", None),
    )

    pos.status = PositionStatus.CLOSED.value
    pos.close_price = close_price
    pos.profit = profit
    pos.closed_at = datetime.utcnow()
    pos.is_admin_modified = True

    if acc:
        acc.balance = (acc.balance or Decimal("0")) + profit
        margin_release = (lots * contract_size * open_price) / Decimal(str(acc.leverage))
        acc.margin_used = max(Decimal("0"), (acc.margin_used or Decimal("0")) - margin_release)
        acc.equity = acc.balance + (acc.credit or Decimal("0"))
        acc.free_margin = acc.equity - acc.margin_used

    # Detect whether the close price has already crossed the position's
    # SL/TP — covers two cases where admin clicks Close:
    #   1. Admin races the SL/TP engine and lands the close request first
    #      (the engine's next tick would have stamped 'sl' or 'tp').
    #   2. Admin overrides body.close_price to the SL/TP level explicitly
    #      (e.g. honouring a TP that the engine missed because of a feed
    #      gap).
    # If neither matches, default the reason to 'admin' (NOT 'manual')
    # so support can distinguish admin-closed trades from
    # trader-clicked-Close manual closes. The frontend already renders
    # an 'Admin' badge for this value (admin/trades/page.tsx).
    detected_reason = "admin"
    if pos.stop_loss:
        sl = Decimal(str(pos.stop_loss))
        if side_val == "buy" and close_price <= sl:
            detected_reason = "sl"
        elif side_val == "sell" and close_price >= sl:
            detected_reason = "sl"
    if detected_reason == "admin" and pos.take_profit:
        tp = Decimal(str(pos.take_profit))
        if side_val == "buy" and close_price >= tp:
            detected_reason = "tp"
        elif side_val == "sell" and close_price <= tp:
            detected_reason = "tp"

    trade_rec = TradeHistory(
        position_id=pos.id,
        account_id=pos.account_id,
        instrument_id=pos.instrument_id,
        side=pos.side,
        lots=pos.lots,
        open_price=pos.open_price,
        close_price=close_price,
        swap=pos.swap or Decimal("0"),
        commission=pos.commission or Decimal("0"),
        profit=profit,
        close_reason=detected_reason,
        opened_at=pos.created_at,
        closed_at=datetime.utcnow(),
    )
    db.add(trade_rec)

    # C2: the realised P&L moved the balance — leave a ledger row, exactly as
    # a trader / engine close does (type profit|loss, reference = position),
    # stamped with the acting admin.
    if acc:
        db.add(Transaction(
            user_id=acc.user_id,
            account_id=acc.id,
            type="profit" if profit >= 0 else "loss",
            amount=profit,
            balance_after=acc.balance,
            reference_id=pos.id,
            description=(
                f"Admin close {getattr(inst, 'symbol', '') or ''} {side_val} {lots} lots @ {close_price}"
                + (" (admin price)" if supplied else "")
                + (f": {body.reason}" if body.reason else "")
            )[:500],
            created_by=admin_id,
        ))

    await write_audit_log(
        db, admin_id, "close_position", "position", position_id,
        new_values={
            "close_price": str(close_price), "profit": str(profit),
            "supplied_price": supplied,
            "market_price": str(market_px) if market_px is not None else None,
            "reason": body.reason,
        },
        ip_address=ip_address,
    )
    await db.commit()
    return {"message": "Position closed successfully", "profit": float(profit)}


async def modify_trade_history(
    history_id: uuid.UUID, body: ModifyHistoryRequest,
    admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    """Edit a CLOSED trade and reconcile the account balance.

    A closed trade's `profit` was already credited to the balance at close
    time (TradeHistory.profit == the amount added, no wallet Transaction row).
    So editing it must move the balance by the P&L DELTA only, and must NOT
    write a Transaction row — that mirrors how a normal close behaves and
    keeps the change out of the trader's transaction list. P&L is recomputed
    from the fields (never set directly), so the row's numbers always agree
    with (close-open)*lots*contract_size.
    """
    from packages.common.src.trading_service import quote_to_account_pnl

    def _sv(s) -> str:
        return s.value if hasattr(s, "value") else str(s)

    result = await db.execute(
        select(TradeHistory).where(TradeHistory.id == history_id).with_for_update().execution_options(populate_existing=True)
    )
    th = result.scalar_one_or_none()
    if not th:
        raise HTTPException(status_code=404, detail="Trade history record not found")

    inst_q = await db.execute(select(Instrument).where(Instrument.id == th.instrument_id))
    inst = inst_q.scalar_one_or_none()
    contract_size = Decimal(str(inst.contract_size)) if inst and inst.contract_size else Decimal("100000")

    old_profit = Decimal(str(th.profit or 0))
    old_values = {
        "open_price": float(th.open_price or 0),
        "close_price": float(th.close_price or 0),
        "lots": float(th.lots or 0),
        "commission": float(th.commission or 0),
        "swap": float(th.swap or 0),
        "side": _sv(th.side) if th.side else None,
        "opened_at": th.opened_at.isoformat() if th.opened_at else None,
        "closed_at": th.closed_at.isoformat() if th.closed_at else None,
        "profit": float(old_profit),
    }

    if body.open_price is not None:
        th.open_price = Decimal(str(body.open_price))
    if body.close_price is not None:
        th.close_price = Decimal(str(body.close_price))
    if body.lots is not None:
        th.lots = Decimal(str(body.lots))
    if body.commission is not None:
        th.commission = Decimal(str(body.commission))
    if body.swap is not None:
        th.swap = Decimal(str(body.swap))
    if body.side is not None:
        s = body.side.strip().lower()
        if s not in ("buy", "sell"):
            raise HTTPException(status_code=400, detail="side must be 'buy' or 'sell'")
        th.side = s
    if body.opened_at is not None:
        th.opened_at = body.opened_at
    if body.closed_at is not None:
        th.closed_at = body.closed_at

    # Recompute realised P&L from the (possibly edited) fields, the same way
    # the close path did — gross by side, then cross-rate adjusted to the
    # account currency.
    side_val = _sv(th.side)
    open_p = Decimal(str(th.open_price or 0))
    close_p = Decimal(str(th.close_price or 0))
    lots = Decimal(str(th.lots or 0))
    gross = (close_p - open_p) * lots * contract_size if side_val == "buy" \
        else (open_p - close_p) * lots * contract_size
    new_profit = quote_to_account_pnl(
        gross,
        getattr(inst, "base_currency", None),
        getattr(inst, "quote_currency", None),
        close_p,
        symbol=getattr(inst, "symbol", None),
    )
    th.profit = new_profit

    delta = Decimal(str(new_profit)) - old_profit

    acc_q = await db.execute(
        select(TradingAccount).where(TradingAccount.id == th.account_id).with_for_update().execution_options(populate_existing=True)
    )
    acc = acc_q.scalar_one_or_none()
    if acc and delta != 0:
        acc.balance = (acc.balance or Decimal("0")) + delta
        acc.equity = (acc.balance or Decimal("0")) + (acc.credit or Decimal("0"))
        acc.free_margin = acc.equity - (acc.margin_used or Decimal("0"))
        # H-ADMIN-3: any balance change from editing a closed trade must leave a
        # ledger trail (previously silent), so the delta reconciles in reports
        # and the trader's history.
        db.add(Transaction(
            user_id=acc.user_id,
            account_id=acc.id,
            type="adjustment",
            amount=delta,
            balance_after=acc.balance,
            description=f"Admin edit of closed trade {history_id}"
                        + (f": {body.reason}" if getattr(body, "reason", None) else ""),
            created_by=admin_id,
        ))

    await write_audit_log(
        db, admin_id, "modify_trade_history", "trade_history", history_id,
        old_values=old_values,
        new_values={
            "open_price": float(th.open_price or 0),
            "close_price": float(th.close_price or 0),
            "lots": float(th.lots or 0),
            "commission": float(th.commission or 0),
            "swap": float(th.swap or 0),
            "side": side_val,
            "opened_at": th.opened_at.isoformat() if th.opened_at else None,
            "closed_at": th.closed_at.isoformat() if th.closed_at else None,
            "profit": float(new_profit),
            "balance_delta": float(delta),
            "reason": body.reason,
        },
        ip_address=ip_address,
    )
    await db.commit()
    return {
        "message": "Trade history updated",
        "profit": float(new_profit),
        "balance_delta": float(delta),
    }



