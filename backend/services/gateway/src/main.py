"""SwissCresta Gateway — REST + WebSocket API Server."""
import asyncio
import contextlib
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from packages.common.src.config import get_settings
from packages.common.src.database import WorkerSessionLocal
from packages.common.src.redis_client import redis_client, CONFIG_INSTRUMENTS_RELOAD_CHANNEL
from packages.common.src.price_cache import price_cache
from packages.common.src.pubsub_hub import hub as pubsub_hub
from packages.common.src import engine_lock as engine_lock_mod
from packages.common.src.engine_lock import engine_lock
from packages.common.src.settings_store import SETTINGS_RELOAD_CHANNEL, bust_local_cache as bust_settings_cache
from packages.common.src.cache import bust_all as bust_display_caches
from packages.common.src.kafka_client import close_producer
from packages.common.src.instrumentation import init_sentry, add_middleware_stack, spawn

from .api import (
    auth, orders, positions, accounts, instruments, deposits, webhooks,
    social, business, portfolio, profile, support,
    notifications, banners, trading_catalog, followers,
    share, algo_connector, algo_keys, algo_market_data, ai_strategies,
    branding,
)
from .engines.sltp_engine import sltp_engine
from .engines.copy_engine import copy_engine
from .engines.stats_engine import stats_engine
from .engines.overnight_fee_engine import overnight_fee_engine
from .engines.verification_reminder_engine import verification_reminder_engine
from .engines.monthly_statement_engine import monthly_statement_engine
from .engines.chain_verifier_engine import chain_verifier_engine
from .engines.bars_persist_engine import bars_persist_engine
from .engines.reconcile_engine import reconcile_engine
from .engines.ai_strategy_engine import ai_strategy_engine

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)-5s [%(name)s] %(message)s")
logger = logging.getLogger("gateway")

settings = get_settings()
init_sentry("gateway")

_cors_origins = [o.strip() for o in settings.CORS_ORIGINS.split(",") if o.strip()]
if not _cors_origins:
    _cors_origins = ["http://localhost:3000", "http://localhost:3001"]
# Credentialed REST CORS is narrower than the WS origin allow-list (which keeps
# using _cors_origins): hosts that only need the live price socket (marketing
# apex/www) must not also get credentialed cross-origin API access. Falls back
# to CORS_ORIGINS when API_CORS_ORIGINS is unset.
if settings.API_CORS_ORIGINS is not None:
    _api_cors_origins = [o.strip() for o in settings.API_CORS_ORIGINS.split(",") if o.strip()]
else:
    _api_cors_origins = list(_cors_origins)
_cors_methods = [m.strip() for m in settings.CORS_ALLOW_METHODS.split(",") if m.strip()]
_cors_headers = [h.strip() for h in settings.CORS_ALLOW_HEADERS.split(",") if h.strip()]


# ── Section F: no DDL / table-wide backfills at process boot ─────────────
# The former boot helpers (_backfill_close_reasons, _ensure_pamm_units_column,
# _ensure_push_tokens_table, _ensure_ohlc_bars_table) now live in Alembic
# (0058 for the tables/column, 0076 for the one-time data backfills). Every
# replica restart used to run a table-wide UPDATE on trade_history.


# ── Trade-history self-heal ────────────────────────────────────────────
# Defensive safety net: if a Position closes (status='closed', close_price
# set) but no matching trade_history row exists, this task re-creates the
# missing row from the position's data. All values copied verbatim from the
# positions row — nothing fabricated. close_reason is computed from the
# actual close_price vs the actual TP/SL on the position.
#
# Section F (correct with N workers / replicas):
#   * leader-locked (engine_lock "trade_history_healer") — one healer cluster-wide;
#   * candidates are locked ``FOR UPDATE OF p SKIP LOCKED`` so a position that a
#     close path is finishing right now (it holds the row lock while writing its
#     own TradeHistory) is skipped, and only positions closed > 30 s ago are
#     considered;
#   * ``ON CONFLICT DO NOTHING``. There is deliberately NO unique index on
#     trade_history(position_id): partial closes write several rows per position.
_HEAL_SQL = text(
    """
    WITH cand AS (
        SELECT p.id
          FROM positions p
         WHERE p.status = 'closed'
           AND p.close_price IS NOT NULL
           AND COALESCE(p.closed_at, p.updated_at, p.created_at) < NOW() - INTERVAL '30 seconds'
           AND NOT EXISTS (SELECT 1 FROM trade_history th WHERE th.position_id = p.id)
         ORDER BY p.id
         LIMIT 1000
           FOR UPDATE OF p SKIP LOCKED
    )
    INSERT INTO trade_history (
        id, position_id, account_id, instrument_id, side, lots,
        open_price, close_price, swap, commission, profit,
        opened_at, closed_at, close_reason
    )
    SELECT
        gen_random_uuid(), p.id, p.account_id, p.instrument_id, p.side, p.lots,
        p.open_price, p.close_price,
        COALESCE(p.swap, 0), COALESCE(p.commission, 0),
        COALESCE(p.profit, 0),
        p.created_at,
        COALESCE(p.closed_at, NOW()),
        CASE
            WHEN p.take_profit IS NOT NULL AND (
              (LOWER(CAST(p.side AS TEXT))='buy'  AND p.close_price >= p.take_profit)
              OR (LOWER(CAST(p.side AS TEXT))='sell' AND p.close_price <= p.take_profit)
            ) THEN 'tp'
            WHEN p.stop_loss IS NOT NULL AND (
              (LOWER(CAST(p.side AS TEXT))='buy'  AND p.close_price <= p.stop_loss)
              OR (LOWER(CAST(p.side AS TEXT))='sell' AND p.close_price >= p.stop_loss)
            ) THEN 'sl'
            ELSE 'manual'
        END
    FROM positions p
    JOIN cand ON cand.id = p.id
    ON CONFLICT DO NOTHING
    """
)


async def _heal_missing_trade_history():
    try:
        async with WorkerSessionLocal() as session:
            res = await session.execute(_HEAL_SQL)
            await session.commit()
            inserted = res.rowcount or 0
            if inserted > 0:
                # Historically caused by the b-book engine's duplicate SL/TP
                # monitor, which closed positions without writing TradeHistory.
                # That monitor was removed; this loop stays as a safety net and
                # any new hit means a NEW close-path is dropping the write.
                logger.warning(
                    "trade_history self-heal: inserted %d missing row(s) — "
                    "investigate close-path that's dropping the TradeHistory write",
                    inserted,
                )
    except Exception as e:
        logger.warning("trade_history self-heal skipped: %s", e)


async def _trade_history_healer_loop():
    """Heal every 60 s (first pass right after boot) on the leader only."""
    while True:
        try:
            async with engine_lock("trade_history_healer", ttl_seconds=120) as lease:
                if lease:
                    await _heal_missing_trade_history()
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.warning("trade_history healer tick failed: %s", e)
        await asyncio.sleep(60)


_ENGINES = (
    sltp_engine, copy_engine, stats_engine, overnight_fee_engine,
    verification_reminder_engine, monthly_statement_engine, chain_verifier_engine,
    bars_persist_engine, reconcile_engine, ai_strategy_engine,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # One Redis pub/sub connection per process, shared by the price cache,
    # every WebSocket and the config-bust listeners.
    await pubsub_hub.start()
    # In-memory tick cache fed by the hub. Must start BEFORE the engines so
    # they hit a warm cache instead of falling through to Redis.
    await price_cache.start(hub=pubsub_hub)
    bust_subs = [
        pubsub_hub.subscribe(SETTINGS_RELOAD_CHANNEL, bust_settings_cache),
        pubsub_hub.subscribe(CONFIG_INSTRUMENTS_RELOAD_CHANNEL, bust_display_caches),
    ]

    # RUN_ENGINES (default true = previous single-host behaviour): pure API /
    # WebSocket replicas set it false; engines then run only on engine
    # replicas. Even with several engine replicas each engine is leader-locked.
    run_engines = bool(getattr(settings, "RUN_ENGINES", True))
    healer_task = None
    if run_engines:
        healer_task = spawn(_trade_history_healer_loop(), name="trade_history_healer")
        for eng in _ENGINES:
            await eng.start()
    else:
        logger.info("RUN_ENGINES=false — background engines disabled in this process")
    yield
    if run_engines:
        for eng in reversed(_ENGINES):
            with contextlib.suppress(Exception):
                await eng.stop()
        if healer_task is not None:
            healer_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await healer_task
        # Hand leadership over now instead of letting peers wait out the TTL.
        await engine_lock_mod.release_all()
    for sub in bust_subs:
        sub.close()
    await price_cache.stop()
    await pubsub_hub.stop()
    await close_producer()
    await redis_client.close()


# Docs are an opt-in exposure (security audit M6). Previously this was
# "expose unless ENVIRONMENT == 'development' is false", so a staging
# box left at the default value would leak the full OpenAPI spec — every
# endpoint and schema — to the public internet. Now we only mount them
# for explicitly tagged dev/local environments.
_EXPOSE_DOCS = settings.ENVIRONMENT in ("development", "local")
app = FastAPI(
    title="SwissCresta Gateway",
    version="1.0.0",
    description="Forex CFD B-Book Trading Platform API",
    lifespan=lifespan,
    docs_url="/docs" if _EXPOSE_DOCS else None,
    redoc_url="/redoc" if _EXPOSE_DOCS else None,
    openapi_url="/openapi.json" if _EXPOSE_DOCS else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_api_cors_origins,
    allow_credentials=True,
    allow_methods=_cors_methods,
    allow_headers=_cors_headers,
    max_age=86400,  # Cache preflight for 24h — avoids OPTIONS request before every POST
)

add_middleware_stack(app, origin_allowed=set(_api_cors_origins))

# REST API Routes
#
# Onboarding enforcement happens at the action layer (e.g.
# wallet_service.create_withdrawal refuses without user.wallet_address)
# rather than at the router level. The router-wide _GATED was rolled back
# because the 428 ONBOARDING_INCOMPLETE responses were leaking through to
# the dashboard's read-only screens (accounts list, wallet summary,
# portfolio) before the OnboardingGate modal could render — leaving new
# users stuck on a "Retry" error instead of being walked through email
# verification + wallet linking.
#
# The frontend OnboardingGate is still the UX nudge. Money operations
# enforce per-action: withdrawals require user.wallet_address, the email-
# change flow requires step-up, etc.
app.include_router(auth.router, prefix="/api/v1/auth", tags=["Authentication"])
app.include_router(accounts.router, prefix="/api/v1/accounts", tags=["Accounts"])
app.include_router(instruments.router, prefix="/api/v1/instruments", tags=["Instruments"])
app.include_router(trading_catalog.router, prefix="/api/v1")
app.include_router(orders.router, prefix="/api/v1/orders", tags=["Orders"])
app.include_router(positions.router, prefix="/api/v1/positions", tags=["Positions"])
app.include_router(deposits.router, prefix="/api/v1/wallet", tags=["Wallet"])
app.include_router(social.router, prefix="/api/v1/social", tags=["Social Trading"])
app.include_router(business.router, prefix="/api/v1/business", tags=["Business/IB"])
app.include_router(portfolio.router, prefix="/api/v1/portfolio", tags=["Portfolio"])
app.include_router(profile.router, prefix="/api/v1/profile", tags=["Profile"])
app.include_router(support.router, prefix="/api/v1/support", tags=["Support"])
app.include_router(notifications.router, prefix="/api/v1/notifications", tags=["Notifications"])
app.include_router(branding.router, prefix="/api/v1/branding", tags=["Branding"])
app.include_router(banners.media_router, prefix="/api/v1/banners", tags=["Banners"])
app.include_router(banners.router, prefix="/api/v1/banners", tags=["Banners"])
app.include_router(followers.router, prefix="/api/v1/followers", tags=["Followers"])
app.include_router(webhooks.router, prefix="/api/v1/webhooks", tags=["Webhooks"])
# (Removed 2026-10-19) /api/lp price-push receiver dropped along with the
# rest of the Corecen LP integration — reinstate here when wiring a new LP.
app.include_router(share.router, prefix="/api/v1", tags=["Share Trade"])
app.include_router(share.public_router, prefix="/api/v1/public", tags=["Public Share"])
# Algo Connector. Key management is JWT/cookie-auth and rides the /api/v1 proxy;
# the bot-facing trade + market-data API is X-Api-Key/X-Api-Secret authed and lives
# under a separate /api/algo namespace (no v1) — bots never send a JWT.
app.include_router(algo_keys.router, prefix="/api/v1/algo", tags=["Algo Keys"])
app.include_router(algo_connector.router, prefix="/api/algo", tags=["Algo Connector"])
app.include_router(algo_market_data.router, prefix="/api/algo", tags=["Algo Market Data"])
# AI Strategy Builder — natural-language strategies, backtests, deployments.
app.include_router(ai_strategies.router, prefix="/api/v1/ai-strategies", tags=["AI Strategies"])


@app.get("/health")
async def health():
    return {"status": "ok", "service": "gateway"}


# WebSocket routes (live price / bars / trade / admin streams) live in
# websocket_routes.py; mount them on the app here.
from .websocket_routes import ws_router  # noqa: E402
app.include_router(ws_router)
