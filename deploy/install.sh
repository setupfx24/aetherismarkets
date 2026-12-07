#!/usr/bin/env bash
# Install what deploy.sh built: systemd units, the edge config (Caddy or nginx), restarts and health checks. Needs root;
# deploy.sh runs it itself when sudo works without a password, otherwise run it as root after deploy.sh:
#   bash /opt/aetherismarkets/deploy/install.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || exec sudo bash "$0" "$@"
cd "$(dirname "$0")/.."

# market-data holds the price provider's WebSocket connections, which the provider limits per key and keeps
# counting for a while after a restart (reconnects are then refused with HTTP 429). So it restarts only when what it
# runs changed: its binary, its config inputs (instruments, holiday calendars, its unit file, its .env.local
# settings). The fingerprint of what it was last started with is kept in ~aetherismarkets/.aetherismarkets-deploy.
md_fingerprint() {
  {
    if [ -f target/release/market-data ]; then sha256sum target/release/market-data | cut -d' ' -f1; else echo no-binary; fi
    find config/instruments.json config/holidays -type f -print0 | sort -z | xargs -0 sha256sum
    sha256sum deploy/systemd/aetherismarkets-market-data.service
    grep -E '^(INFOWAY_|MARKET_DATA_|INSTRUMENTS_FILE=|HOLIDAYS_DIR=|DATABASE_URL=|STORE_TICKS=|TICKS_RETENTION_HOURS=|BACKFILL_|RUST_LOG=)' .env.local 2>/dev/null | sha256sum
  } | sha256sum | cut -d' ' -f1
}
MD_FP_FILE="$(dirname "$PWD")/.aetherismarkets-deploy/market-data.fingerprint"
mkdir -p "$(dirname "$MD_FP_FILE")"

# service units + edge config (idempotent)
sudo cp deploy/systemd/*.service /etc/systemd/system/
# edge: Caddy on a server of its own (deploy/Caddyfile, automatic HTTPS), else nginx behind Cloudflare with an origin
# certificate (deploy/nginx, when nginx already serves other sites on :80/:443)
if command -v caddy >/dev/null; then
  sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
  EDGE=caddy
else
  sudo cp deploy/nginx/aetherismarkets-proxy.conf /etc/nginx/snippets/aetherismarkets-proxy.conf
  sudo cp deploy/nginx/aetherismarkets-platform.conf /etc/nginx/sites-enabled/aetherismarkets-platform.conf
  sudo install -d -m 755 /srv/aetherismarkets/downloads
  sudo nginx -t
  EDGE=nginx
fi
# Docker publishes ports past UFW (see deploy/docker-firewall.sh). The guard hooks a DROP into the GLOBAL Docker
# DOCKER-USER chain, which affects EVERY container on the host. The AetherisMarkets services are native systemd
# (not Docker) and publish no Docker ports, so on a shared box that also runs other projects' containers this stays
# OFF by default to avoid cutting their public access. Opt in only when this host is AetherisMarkets-only:
#   AETHERIS_DOCKER_FIREWALL=1 bash deploy/install.sh
if [ "${AETHERIS_DOCKER_FIREWALL:-0}" = 1 ] && command -v docker >/dev/null; then
  sudo install -m 755 deploy/docker-firewall.sh /usr/local/sbin/aetherismarkets-docker-firewall
fi

sudo systemctl daemon-reload
if [ "${AETHERIS_DOCKER_FIREWALL:-0}" = 1 ] && command -v docker >/dev/null; then
  sudo systemctl enable --now aetherismarkets-docker-firewall >/dev/null
fi
sudo systemctl enable aetherismarkets-market-data aetherismarkets-gateway aetherismarkets-trading aetherismarkets-ib aetherismarkets-prop aetherismarkets-crm aetherismarkets-admin aetherismarkets-terminal >/dev/null
md_now="$(md_fingerprint)"
if [ "$md_now" != "$(cat "$MD_FP_FILE" 2>/dev/null || true)" ]; then
  echo "market-data changed: restarting it (it closes its provider connections first)"
  sudo systemctl restart aetherismarkets-market-data
  printf '%s\n' "$md_now" > "$MD_FP_FILE"
elif ! sudo systemctl is-active --quiet aetherismarkets-market-data; then
  echo "market-data unchanged but not running: starting it"
  sudo systemctl start aetherismarkets-market-data
else
  echo "market-data unchanged: not restarted (provider connections untouched)"
fi
sudo systemctl restart aetherismarkets-gateway aetherismarkets-trading aetherismarkets-ib aetherismarkets-prop aetherismarkets-crm aetherismarkets-admin aetherismarkets-terminal
sudo systemctl enable aetherismarkets-academy >/dev/null && sudo systemctl restart aetherismarkets-academy
sudo systemctl enable aetherismarkets-algo >/dev/null && sudo systemctl restart aetherismarkets-algo
sudo systemctl enable aetherismarkets-wallet >/dev/null && sudo systemctl restart aetherismarkets-wallet
sudo systemctl enable aetherismarkets-support >/dev/null && sudo systemctl restart aetherismarkets-support
sudo systemctl enable aetherismarkets-growth >/dev/null && sudo systemctl restart aetherismarkets-growth
sudo systemctl enable aetherismarkets-reports >/dev/null && sudo systemctl restart aetherismarkets-reports
sudo systemctl enable aetherismarkets-news >/dev/null && sudo systemctl restart aetherismarkets-news
sudo systemctl enable aetherismarkets-options >/dev/null && sudo systemctl restart aetherismarkets-options
sudo systemctl enable aetherismarkets-staking >/dev/null && sudo systemctl restart aetherismarkets-staking
sudo systemctl enable aetherismarkets-landing >/dev/null && sudo systemctl restart aetherismarkets-landing
sudo systemctl reload "$EDGE" || echo "$EDGE reload timed out (long-lived connections); config is validated, continuing"
sleep 5
for u in 127.0.0.1:8081/health 127.0.0.1:8080/health 127.0.0.1:8090/health 127.0.0.1:8096/health 127.0.0.1:8097/health 127.0.0.1:3000/login 127.0.0.1:3001/login 127.0.0.1:3002/login 127.0.0.1:3003/; do
  printf "%-26s %s\n" "$u" "$(curl -s -o /dev/null -w '%{http_code}' "http://$u")"
done
printf "%-26s %s\n" 127.0.0.1:8098/health "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8098/health)"
printf "%-26s %s\n" 127.0.0.1:8095/health "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8095/health)"
printf "%-26s %s\n" 127.0.0.1:8099/health "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8099/health)"
printf "%-26s %s\n" 127.0.0.1:8100/health "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8100/health)"
printf "%-26s %s\n" 127.0.0.1:8101/health "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8101/health)"
printf "%-26s %s\n" 127.0.0.1:8102/health "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8102/health)"
printf "%-26s %s\n" 127.0.0.1:8103/health "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8103/health)"
printf "%-26s %s\n" 127.0.0.1:8104/health "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8104/health)"
printf "%-26s %s\n" 127.0.0.1:8105/health "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8105/health)"
