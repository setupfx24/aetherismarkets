"""SL/TP Monitoring Engine — Auto-closes positions when Stop Loss or Take Profit is hit.

Subscribes to the Redis price channel and checks all open positions with SL/TP
against every incoming tick. Closes positions at the SL/TP price (not market price)
to match MT5 behavior.
"""
import asyncio
import json
import logging
from datetime import datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from packages.common.src.instrumentation import spawn
from packages.common.src.database import AsyncSessionLocal
from packages.common.src.redis_client import redis_client, is_tick_stale, get_latest_ticks
from packages.common.src.models import (
    Position, Transaction, TradeHistory,
)
from packages.common.src.notify import create_notification
from packages.common.src.engine_lock import engine_lock
from packages.common.src.row_locks import lock_account
from ..services import wallet_service

logger = logging.getLogger("gateway.sltp")

CHECK_INTERVAL = 1.0


def _side_val(side) -> str:
    return side.value if hasattr(side, 'value') else str(side)


class SLTPEngine:
    def __init__(self):
        self._running = False
        self._task = None
        self._prices: dict[str, dict] = {}

    async def start(self):
        self._running = True
        self._task = spawn(self._run(), name="sltp_engine")
        logger.info("SL/TP engine started")

    async def stop(self):
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        logger.info("SL/TP engine stopped")

    async def _run(self):
        while self._running:
            try:
                await self._load_prices()
                await self._check_positions()
                await asyncio.sleep(CHECK_INTERVAL)
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error("SL/TP engine error: %s", e)
                await asyncio.sleep(3)

    async def _load_prices(self):
        """Load latest prices from Redis (one HGETALL of ticks:latest).

        Section F: no keyspace SCAN every second — publish_price maintains the
        ticks:latest hash. Entries there never expire, but stale ones are
        rejected per position by is_tick_stale() (ts_ms age / stale flag), the
        same guard the TTL'd tick: keys relied on."""
        try:
            latest = await get_latest_ticks()
            if not latest:
                return
            for val in latest.values():
                if val:
                    try:
                        data = json.loads(val)
                        self._prices[data["symbol"]] = data
                    except (json.JSONDecodeError, KeyError):
                        pass
        except Exception as e:
            logger.warning("Failed to load prices: %s", e)

    async def _check_positions(self):
        if not self._prices:
            return

        # Leader-election: only one gateway worker runs this tick.
        # See packages.common.src.engine_lock for the why.
        async with engine_lock("sltp", ttl_seconds=10) as is_leader:
            if not is_leader:
                return
            await self._check_positions_locked()

    async def _check_positions_locked(self):
        async with AsyncSessionLocal() as db:
            # SKIP LOCKED so the gateway's `--workers N` uvicorn fleet
            # doesn't double-process the same trigger. Worker A takes a
            # row-level lock on the open SL/TP positions for this tick;
            # Worker B's identical SELECT skips those rows and only sees
            # whatever's left. Without this, every TP/SL hit was
            # inserting one TradeHistory + one Transaction row PER WORKER,
            # crediting the user the P&L twice and showing two rows in
            # the trade history.
            result = await db.execute(
                select(Position)
                .where(Position.status == "open")
                .where(
                    (Position.stop_loss.isnot(None)) | (Position.take_profit.isnot(None))
                )
                .with_for_update(skip_locked=True)
                .execution_options(populate_existing=True)
            )
            positions = result.scalars().all()

            if positions:
                logger.info("Checking %d positions with SL/TP", len(positions))

            for pos in positions:
                symbol = pos.instrument.symbol if pos.instrument else None
                if not symbol or symbol not in self._prices:
                    continue

                tick = self._prices[symbol]
                # Stale-price guard: a dead feed (or a refresher republish)
                # must never trigger an SL/TP close at a frozen price.
                if is_tick_stale(tick):
                    continue
                bid = Decimal(str(tick["bid"]))
                ask = Decimal(str(tick["ask"]))
                side = _side_val(pos.side)

                # Trigger on the MID, never the spread-adjusted bid/ask. bid/ask
                # move with the platform spread, so triggering on them let a
                # spread change — including an admin widening the spread while
                # the market itself never moved — fire a user's SL/TP at a level
                # the real market never reached. The mid is the true market
                # reference, so an SL/TP now fires only on genuine price
                # movement. Fills still book at the SL/TP level itself (below),
                # so the trader is never closed at a worse price than their own
                # level. (Same principle as the risk engine's mid-based
                # stop-out: an artificial spread must not auto-close a trade.)
                mid = (bid + ask) / Decimal("2")

                triggered = None

                # Trigger purely on side + level. SL and TP are already
                # distinct fields, so the direction is unambiguous without
                # comparing to the open price.
                #
                # The old code guarded each with `sl < open_price` /
                # `tp > open_price`. That silently broke every stop moved into
                # profit — a break-even or trailing SL sits ABOVE entry on a
                # buy, so `sl < open_price` was false and the stop NEVER fired
                # even as price fell back through it. set-time validation
                # (trading_service.check_sltp_levels) deliberately validates
                # against the CURRENT price, not the open, precisely to allow
                # those stops — so the trigger side must match, or a level the
                # platform accepts can never execute. It also guarantees a level
                # is never already-through when set, so comparing by side alone
                # here cannot fire one prematurely.
                if pos.stop_loss:
                    sl = Decimal(str(pos.stop_loss))
                    if side == "buy" and mid <= sl:
                        triggered = "sl"
                    elif side == "sell" and mid >= sl:
                        triggered = "sl"

                if not triggered and pos.take_profit:
                    tp = Decimal(str(pos.take_profit))
                    if side == "buy" and mid >= tp:
                        triggered = "tp"
                    elif side == "sell" and mid <= tp:
                        triggered = "tp"

                if triggered:
                    # Close at the SL/TP price itself (not market price) — MT5 behavior
                    if triggered == "sl":
                        close_price = Decimal(str(pos.stop_loss))
                    else:
                        close_price = Decimal(str(pos.take_profit))
                    await self._close_position(db, pos, close_price, triggered)

            await db.commit()

    async def _close_position(
        self, db: AsyncSession, pos: Position, close_price: Decimal, reason: str
    ):
        # Defensive: re-acquire the row with FOR UPDATE and confirm it's
        # still open before doing anything. Even with SKIP LOCKED on the
        # outer SELECT, a manual close (POST /positions/{id}/close) on
        # the same position could land between our SELECT and our close
        # work. Without this guard the manual close + the engine would
        # BOTH write a TradeHistory row.
        locked_q = await db.execute(
            select(Position).where(Position.id == pos.id).with_for_update()
            .execution_options(populate_existing=True)
        )
        locked = locked_q.scalar_one_or_none()
        if not locked:
            return
        cur_status = locked.status.value if hasattr(locked.status, "value") else str(locked.status)
        if cur_status != "open":
            return  # Already closed by another worker / manual close.
        pos = locked

        side = _side_val(pos.side)
        contract_size = pos.instrument.contract_size if pos.instrument else Decimal("100000")

        if side == "buy":
            profit = (close_price - pos.open_price) * pos.lots * contract_size
        else:
            profit = (pos.open_price - close_price) * pos.lots * contract_size
        from ..services.trading_service import quote_to_account_pnl
        from packages.common.src.trading_service import cross_rate_for
        profit = quote_to_account_pnl(
            profit,
            getattr(pos.instrument, "base_currency", None),
            getattr(pos.instrument, "quote_currency", None),
            close_price,
            symbol=getattr(pos.instrument, "symbol", None),
            cross_rate=await cross_rate_for(pos.instrument),
        )

        pos.status = "closed"
        pos.close_price = close_price
        pos.profit = profit
        pos.closed_at = datetime.utcnow()
        pos.comment = f"Auto-closed by {reason.upper()}"

        # Lock the account row (FOR UPDATE) before mutating balance — otherwise a
        # concurrent close on the same account (manual close, another SL/TP, or a
        # stop-out) can lose-update the balance. Position is already locked above.
        account = await lock_account(db, pos.account_id)
        if account:
            margin_release = (pos.lots * contract_size * pos.open_price) / Decimal(str(account.leverage))
            account.balance += profit
            account.margin_used = max(Decimal("0"), (account.margin_used or Decimal("0")) - margin_release)
            account.equity = account.balance + (account.credit or Decimal("0"))
            account.free_margin = account.equity - account.margin_used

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
            profit=profit,
            close_reason=reason,
            opened_at=pos.created_at,
            closed_at=datetime.utcnow(),
        )
        db.add(history)

        tx = Transaction(
            user_id=account.user_id if account else pos.account_id,
            account_id=pos.account_id,
            type="profit" if profit >= 0 else "loss",
            amount=profit,
            balance_after=account.balance if account else None,
            reference_id=pos.id,
            description=f"{reason.upper()} hit: {pos.instrument.symbol if pos.instrument else ''} {side} {pos.lots} lots @ {close_price}",
        )
        db.add(tx)

        # Bonus wagering — feed the auto-closed lots into the FIFO release
        # queue. Skips demo accounts (function-internal). Errors swallowed
        # so a release bug can never block an SL/TP trigger.
        if account and account.user_id:
            try:
                await wallet_service.release_bonuses_after_trade(
                    user_id=account.user_id,
                    traded_lots=Decimal(str(pos.lots)),
                    is_demo_account=bool(account.is_demo),
                    db=db,
                    position_id=pos.id,
                )
            except Exception as _bonus_exc:
                logger.debug("bonus release after SL/TP close failed: %s", _bonus_exc)

        try:
            await redis_client.publish(f"account:{pos.account_id}", json.dumps({
                "type": "position_closed",
                "position_id": str(pos.id),
                "reason": reason,
                "profit": str(profit),
                "close_price": str(close_price),
            }))
        except Exception:
            pass

        symbol = pos.instrument.symbol if pos.instrument else "?"
        pnl_str = f"+${float(profit):.2f}" if profit >= 0 else f"-${abs(float(profit)):.2f}"
        reason_label = "Stop Loss" if reason == "sl" else "Take Profit"

        if account:
            await create_notification(
                db, account.user_id,
                title=f"{reason_label} Hit — {symbol}",
                message=f"{side.upper()} {pos.lots} lots closed @ {close_price} | P&L: {pnl_str}",
                notif_type="trade",
                action_url="/trading",
                commit=False,
            )

        logger.info(
            "%s triggered: %s %s %s lots @ %s → P&L: %s",
            reason.upper(), symbol, side, pos.lots, close_price, profit
        )

        # (Removed 2026-10-19) A-book Corecen LP SL/TP close forward lived
        # here. See trading_service.open_order for the full story.


sltp_engine = SLTPEngine()
