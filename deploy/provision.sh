#!/usr/bin/env bash
# One-time setup of an Ubuntu server for AetherisMarkets. Run as root:
#   bash provision.sh [super-admin email] [git url]
# Installs the build tools, Node + pnpm, PostgreSQL, a non-root `aetherismarkets` user with Rust, one database role for the
# services (each creates its own database on first start; CREATEROLE lets the gateway create its tenant RLS role),
# the checkout at /home/aetherismarkets/aetherismarkets and its first .env.local. Then build, install and start:
#   sudo -iu aetherismarkets /home/aetherismarkets/aetherismarkets/deploy/deploy.sh && bash /home/aetherismarkets/aetherismarkets/deploy/install.sh
set -euo pipefail
ADMIN_EMAIL=${1:-admin@aetherismarkets.com}
REPO_URL=${2:-https://github.com/ovenaitech-web/aetherismarkets.git}
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq build-essential pkg-config libssl-dev cmake clang git curl ca-certificates openssl postgresql >/dev/null
# Node 22 LTS from NodeSource — the apt `nodejs` is too old for Next.js 16 / React 19. Skipped if a Node >=20 is already present.
NODE_MAJOR=$(node -v 2>/dev/null | sed 's/^v\([0-9]*\).*/\1/') || true
if [ -z "${NODE_MAJOR:-}" ] || [ "${NODE_MAJOR:-0}" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
command -v pnpm >/dev/null || npm i -g -s pnpm@12.6.0
id aetherismarkets >/dev/null 2>&1 || useradd -m -s /bin/bash aetherismarkets
sudo -iu aetherismarkets bash -c '[ -x ~/.cargo/bin/cargo ] || curl --proto =https --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal -q'
systemctl enable --now postgresql >/dev/null 2>&1

[ -d /home/aetherismarkets/aetherismarkets/.git ] || sudo -iu aetherismarkets git clone -q "$REPO_URL" /home/aetherismarkets/aetherismarkets

ENV_FILE=/home/aetherismarkets/aetherismarkets/.env.local
if [ ! -s "$ENV_FILE" ]; then
  PGPW=$(openssl rand -hex 24)
  if sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname = 'aetherismarkets'" | grep -q 1; then
    sudo -u postgres psql -qc "ALTER ROLE aetherismarkets WITH LOGIN CREATEDB CREATEROLE PASSWORD '$PGPW'"
  else
    sudo -u postgres psql -qc "CREATE ROLE aetherismarkets WITH LOGIN CREATEDB CREATEROLE PASSWORD '$PGPW'"
  fi
  # upper + lower case, a digit and a symbol (the gateway's password rules)
  ADMIN_PW="Ez#$(openssl rand -hex 10)9"
  (umask 077; cat > "$ENV_FILE" <<EOF
# AetherisMarkets services (read by every unit; deploy.sh adds the generated secrets and the per-service database URLs)
GATEWAY_DATABASE_URL=postgres://aetherismarkets:$PGPW@127.0.0.1:5432/aetherismarkets_core
DATABASE_URL=postgres://aetherismarkets:$PGPW@127.0.0.1:5432/aetherismarkets
SUPER_ADMIN_EMAIL=$ADMIN_EMAIL
SUPER_ADMIN_PASSWORD=$ADMIN_PW
SUPER_ADMIN_NAME="AetherisMarkets Admin"
# Live prices: the Infoway API key (https://infoway.io). Empty = no live feed yet.
INFOWAY_API_KEY=
EOF
  )
  chown aetherismarkets:aetherismarkets "$ENV_FILE"
  echo "Back Office super admin: $ADMIN_EMAIL / $ADMIN_PW  (shown once; change it after the first sign-in)"
fi
echo "Provisioned. Next: sudo -iu aetherismarkets /home/aetherismarkets/aetherismarkets/deploy/deploy.sh && bash /home/aetherismarkets/aetherismarkets/deploy/install.sh"
