#!/usr/bin/env bash
# Start the whole Aetheris Markets stack locally (after a reboot or crash). Safe to re-run: anything already
# listening is left alone. Logs go to ~/.aetherismarkets-local/<name>.log.
#
#   scripts/dev-services.sh            # Postgres + all services + the three apps
#   scripts/dev-services.sh services   # Postgres + services only
#
# Local market-data runs in relay mode (MARKET_DATA_UPSTREAM in .env.local): the provider allows one
# connection per key, which belongs to production.
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
LOGS=~/.aetherismarkets-local
mkdir -p "$LOGS"
export PATH="$HOME/.cargo/bin:$PATH"

up() { lsof -iTCP:"$1" -sTCP:LISTEN -n -P >/dev/null 2>&1; }

# ---- Postgres (dedicated Aetheris Markets cluster; port AETHERIS_PG_PORT, default 5433 — the *_DATABASE_URL
#      settings in .env.local must use the same port) ----
PG_BIN=${AETHERIS_PG_BIN:-$HOME/.aetherismarkets-local/postgres/bin}
PG_DATA=${AETHERIS_PG_DATA:-$HOME/.aetherismarkets-local/pgdata}
PG_PORT=${AETHERIS_PG_PORT:-5433}
if up "$PG_PORT"; then
  echo "postgres   :$PG_PORT already up"
else
  "$PG_BIN/pg_ctl" -D "$PG_DATA" -o "-p $PG_PORT" -l "$LOGS/pg.log" start >/dev/null && echo "postgres   :$PG_PORT started"
  for _ in $(seq 1 20); do up "$PG_PORT" && break; sleep 1; done
fi

# ---- Rust services (name:port) — market-data and gateway first, others depend on them ----
SERVICES="market-data:8081 gateway:8080 trading:8090 wallet:8095 ib:8096 prop:8097 academy:8098 algo:8099 support:8100 growth:8101 reports:8102 news:8103 options:8104 staking:8105"
for entry in $SERVICES; do
  name=${entry%%:*}; port=${entry##*:}
  if up "$port"; then echo "$(printf '%-10s' "$name") :$port already up"; continue; fi
  if ! cargo build -q -p "$name" >"$LOGS/$name.build.log" 2>&1; then
    echo "$(printf '%-10s' "$name") :$port BUILD FAILED (see $LOGS/$name.build.log)"; continue
  fi
  (cd "$ROOT/services/$name" && RUST_LOG=${RUST_LOG:-info} nohup "$ROOT/target/debug/$name" >"$LOGS/$name.log" 2>&1 &)
  for _ in $(seq 1 30); do up "$port" && break; sleep 1; done
  if up "$port"; then echo "$(printf '%-10s' "$name") :$port started"; else echo "$(printf '%-10s' "$name") :$port FAILED TO START (see $LOGS/$name.log)"; fi
done

[ "${1:-all}" = "services" ] && exit 0

# ---- Next.js apps ----
# ports: AETHERIS_CRM_PORT / AETHERIS_ADMIN_PORT / AETHERIS_TERMINAL_PORT (defaults 3000 / 3001 / 3002); the apps' .env.local
# NEXT_PUBLIC_*_URL settings must match
for entry in crm:${AETHERIS_CRM_PORT:-3000} admin:${AETHERIS_ADMIN_PORT:-3001} terminal:${AETHERIS_TERMINAL_PORT:-3002}; do
  app=${entry%%:*}; port=${entry##*:}
  if up "$port"; then echo "$(printf '%-10s' "$app") :$port already up"; continue; fi
  (cd "$ROOT/apps/$app" && nohup pnpm exec next dev --turbopack -p "$port" >"$LOGS/$app-dev.log" 2>&1 &)
  echo "$(printf '%-10s' "$app") :$port starting (first page compile takes a minute)"
done
