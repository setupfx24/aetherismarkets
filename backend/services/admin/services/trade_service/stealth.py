"""Admin Trades — instruments + stealth trade creation (split)."""
from ._helpers import *  # noqa: F401,F403
from ._helpers import _get_live_price  # noqa: F401


async def list_instruments(search: str | None, db: AsyncSession) -> dict:
    query = select(Instrument).where(Instrument.is_active == True)
    if search:
        query = query.where(Instrument.symbol.ilike(f"%{search}%"))
    query = query.order_by(Instrument.symbol)
    result = await db.execute(query)
    instruments = result.scalars().all()
    return {
        "items": [
            {
                "id": str(i.id),
                "symbol": i.symbol,
                "display_name": i.display_name,
                "segment": i.segment.name if i.segment else None,
                "pip_size": float(i.pip_size) if i.pip_size is not None else None,
                "digits": int(i.digits) if i.digits is not None else None,
            }
            for i in instruments
        ]
    }


async def create_stealth_trade(
    body: CreateTradeRequest, admin_id: uuid.UUID, ip_address: str | None, db: AsyncSession,
) -> dict:
    acc_q = await db.execute(
        select(TradingAccount).where(TradingAccount.id == uuid.UUID(body.account_id))
    )
    account = acc_q.scalar_one_or_none()
    if not account:
        raise HTTPException(status_code=404, detail="Trading account not found")

    instrument = None
    if body.symbol:
        symbol_clean = body.symbol.replace("/", "").upper()
        inst_q = await db.execute(
            select(Instrument).where(Instrument.symbol == symbol_clean)
        )
        instrument = inst_q.scalar_one_or_none()
    if not instrument and body.instrument_id:
        inst_q = await db.execute(
            select(Instrument).where(Instrument.id == uuid.UUID(body.instrument_id))
        )
        instrument = inst_q.scalar_one_or_none()
    if not instrument:
        raise HTTPException(status_code=404, detail=f"Instrument not found: {body.symbol or body.instrument_id}")

    side_val = OrderSide.BUY.value if body.side.lower() == "buy" else OrderSide.SELL.value

    fill_price = None
    if body.price:
        fill_price = Decimal(str(body.price))
    else:
        tick = await _get_live_price(instrument.symbol)
        if tick:
            fill_price = Decimal(str(tick["ask"])) if side_val == "buy" else Decimal(str(tick["bid"]))
        else:
            raise HTTPException(status_code=400, detail="No live price available. Provide a price manually.")

    # Brokerage / commission. Admin-created trades MUST be charged the
    # same commission a real user-placed trade would attract — otherwise
    # admin-funded test trades short-circuit the per-account ChargeConfig
    # rate table and bypass the XP-tier discount logic. resolve_commission
    # honours the full priority chain (user override → instrument →
    # segment → default → account-group), so this is the single right
    # place to compute it.
    lots_dec = Decimal(str(body.lots))
    commission = await resolve_commission(
        db, instrument, lots_dec, fill_price,
        user_id=account.user_id,
        account_group_id=account.account_group_id,
    )

    order = Order(
        account_id=account.id,
        instrument_id=instrument.id,
        order_type=OrderType.MARKET.value,
        side=side_val,
        status=OrderStatus.FILLED.value,
        lots=lots_dec,
        price=fill_price,
        filled_price=fill_price,
        filled_at=datetime.utcnow(),
        stop_loss=Decimal(str(body.stop_loss)) if body.stop_loss else None,
        take_profit=Decimal(str(body.take_profit)) if body.take_profit else None,
        comment=body.comment or "Admin created trade",
        commission=commission,
        is_admin_created=True,
        admin_created_by=admin_id,
    )
    db.add(order)
    await db.flush()

    position = Position(
        account_id=account.id,
        instrument_id=instrument.id,
        order_id=order.id,
        side=side_val,
        status=PositionStatus.OPEN.value,
        lots=lots_dec,
        open_price=fill_price,
        stop_loss=Decimal(str(body.stop_loss)) if body.stop_loss else None,
        take_profit=Decimal(str(body.take_profit)) if body.take_profit else None,
        comment=body.comment or "Admin created trade",
        commission=commission,
        is_admin_modified=True,
    )
    db.add(position)

    margin_required = lots_dec * (instrument.contract_size or Decimal("100000")) * (instrument.margin_rate or Decimal("0.01"))
    account.margin_used = (account.margin_used or Decimal("0")) + margin_required
    # Debit commission from balance just like the user-placed-trade path
    # (trading_service.place_order:322). Keeps balance / equity consistent
    # with the per-position commission column and prevents free trades
    # for admin-created positions.
    account.balance = (account.balance or Decimal("0")) - commission
    account.equity = (account.balance or Decimal("0")) + (account.credit or Decimal("0"))
    account.free_margin = account.equity - account.margin_used

    await write_audit_log(
        db, admin_id, "create_stealth_trade", "position", None,
        new_values={
            "account_id": str(account.id),
            "instrument": instrument.symbol,
            "side": body.side,
            "lots": body.lots,
            "price": float(fill_price),
            "commission": float(commission),
        },
        ip_address=ip_address,
    )
    await db.commit()
    return {
        "message": "Trade created successfully",
        "order_id": str(order.id),
        "commission": float(commission),
    }


async def _resolve_bulk_account_ids(
    body: BulkCreateTradeRequest, db: AsyncSession,
) -> list[uuid.UUID]:
    """Build the final list of trading-account UUIDs for a bulk create.

    Order of precedence:
      1. apply_to_all → every active user's primary live (non-demo) account
      2. account_ids  → explicit list, used as-is
      3. user_ids     → resolve each to that user's primary live account

    De-duplicates while preserving order. Skips users with no live account."""
    if body.apply_to_all:
        rows = (await db.execute(
            select(TradingAccount.id)
            .join(User, User.id == TradingAccount.user_id)
            .where(
                User.status == "active",
                TradingAccount.is_demo == False,  # noqa: E712
            )
            .order_by(User.created_at.asc())
        )).scalars().all()
        seen: set[uuid.UUID] = set()
        ordered: list[uuid.UUID] = []
        for aid in rows:
            if aid not in seen:
                seen.add(aid)
                ordered.append(aid)
        return ordered

    out: list[uuid.UUID] = []
    seen2: set[uuid.UUID] = set()
    if body.account_ids:
        for s in body.account_ids:
            try:
                aid = uuid.UUID(s)
            except (TypeError, ValueError):
                continue
            if aid not in seen2:
                seen2.add(aid)
                out.append(aid)
    if body.user_ids:
        for s in body.user_ids:
            try:
                uid = uuid.UUID(s)
            except (TypeError, ValueError):
                continue
            row = (await db.execute(
                select(TradingAccount.id)
                .where(
                    TradingAccount.user_id == uid,
                    TradingAccount.is_demo == False,  # noqa: E712
                )
                .order_by(TradingAccount.created_at.asc())
                .limit(1)
            )).scalar_one_or_none()
            if row and row not in seen2:
                seen2.add(row)
                out.append(row)
    return out


async def create_stealth_trade_bulk(
    body: BulkCreateTradeRequest, admin_id: uuid.UUID, ip_address: str | None,
    db: AsyncSession,
) -> dict:
    """Place the same trade across many accounts. Each account is processed
    in its own DB session so a failure on one (e.g. insufficient margin)
    doesn't roll back successful trades on the others."""
    account_ids = await _resolve_bulk_account_ids(body, db)
    if not account_ids:
        raise HTTPException(
            status_code=400,
            detail="No accounts resolved. Pass account_ids, user_ids, or apply_to_all=true.",
        )

    results: list[dict] = []
    succeeded = 0
    failed = 0

    for aid in account_ids:
        per_request = CreateTradeRequest(
            account_id=str(aid),
            instrument_id=body.instrument_id,
            symbol=body.symbol,
            side=body.side,
            lots=body.lots,
            price=body.price,
            stop_loss=body.stop_loss,
            take_profit=body.take_profit,
            comment=body.comment,
        )
        # Each call gets its own session/transaction so per-account errors
        # are contained. We don't reuse the outer `db` because a failure
        # there would put it in a rolled-back state for subsequent users.
        try:
            async with AsyncSessionLocal() as inner_db:
                res = await create_stealth_trade(
                    body=per_request, admin_id=admin_id,
                    ip_address=ip_address, db=inner_db,
                )
            results.append({
                "account_id": str(aid), "success": True,
                "order_id": res.get("order_id"),
            })
            succeeded += 1
        except HTTPException as e:
            results.append({
                "account_id": str(aid), "success": False,
                "error": str(e.detail),
            })
            failed += 1
        except Exception as e:
            results.append({
                "account_id": str(aid), "success": False,
                "error": str(e) or e.__class__.__name__,
            })
            failed += 1

    return {
        "total": len(account_ids),
        "succeeded": succeeded,
        "failed": failed,
        "results": results,
    }

