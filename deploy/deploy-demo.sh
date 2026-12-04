#!/usr/bin/env bash
# Deploy the DEMO showcase (mock data, no sign-in) from a separate checkout at ~/aetherismarkets-demo.
# demo.aetherismarkets.com / demo-trade.aetherismarkets.com / demo-admin.aetherismarkets.com → ports 4000 / 4002 / 4001.
set -euo pipefail
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NODE_OPTIONS=--max-old-space-size=6144
[ -d ~/aetherismarkets-demo/.git ] || git clone -q "$(git -C ~/aetherismarkets remote get-url origin)" ~/aetherismarkets-demo
cd ~/aetherismarkets-demo
git pull --ff-only
for app in crm admin terminal; do
  f=apps/$app/.env.production.local
  {
    echo "NEXT_PUBLIC_AETHERIS_MODE=demo"
    echo "NEXT_PUBLIC_MARKET_DATA_URL=https://api.aetherismarkets.com"
    echo "NEXT_PUBLIC_TERMINAL_URL=https://demo-trade.aetherismarkets.com"
    echo "NEXT_PUBLIC_CLIENT_AREA_URL=https://demo.aetherismarkets.com"
  } > "$f"
done
pnpm install --frozen-lockfile
pnpm turbo run build --filter=@aetherismarkets/crm --filter=@aetherismarkets/admin --filter=@aetherismarkets/terminal --concurrency=1
sudo cp ~/aetherismarkets/deploy/systemd/aetherismarkets-demo-*.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable aetherismarkets-demo-crm aetherismarkets-demo-admin aetherismarkets-demo-terminal >/dev/null
sudo systemctl restart aetherismarkets-demo-crm aetherismarkets-demo-admin aetherismarkets-demo-terminal
sleep 5
for p in 4000 4001 4002; do printf "demo :%s %s\n" $p "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$p/login)"; done
