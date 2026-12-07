#!/usr/bin/env bash
# One-time (idempotent) Let's Encrypt setup for the AetherisMarkets app hosts — NO Cloudflare, Hostinger DNS direct.
# Obtains ONE SAN certificate at the stable lineage `aetheris` covering every app host, so the nginx platform.conf
# (which hardcodes /etc/letsencrypt/live/aetheris/) loads on the very first `nginx -t` in install.sh.
#
# Run as root ON THE SERVER, AFTER the 5 hosts' DNS A records point at this box, BEFORE deploy.sh/install.sh:
#   sudo bash deploy/certbot-aetheris.sh [admin-email]
#
# Safe to re-run: it reuses a still-valid cert (--keep-until-expiring) and only adds hosts that are missing.
# Renewals afterwards are automatic: certbot's systemd timer renews via the webroot /var/www/acme, which the
# platform.conf port-80 block serves; the deploy-hook reloads nginx.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }

EMAIL=${1:-admin@aetherismarkets.com}
WEBROOT=/var/www/acme
HOSTS=(app trade admin api ib)

command -v certbot >/dev/null || { export DEBIAN_FRONTEND=noninteractive; apt-get update -qq; apt-get install -y -qq certbot >/dev/null; }

install -d -m 755 "$WEBROOT/.well-known/acme-challenge"

# Temporary HTTP-only vhost that serves ONLY the ACME challenge for these hosts (does not touch the other sites on
# this nginx). Removed again below so it never collides with the platform.conf port-80 block that deploy installs.
TMP=/etc/nginx/sites-enabled/aetherismarkets-acme-bootstrap.conf
cat > "$TMP" <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name aetherismarkets.com www.aetherismarkets.com app.aetherismarkets.com trade.aetherismarkets.com admin.aetherismarkets.com api.aetherismarkets.com ib.aetherismarkets.com;
    location /.well-known/acme-challenge/ { root $WEBROOT; }
    location / { return 404; }
}
EOF
nginx -t
systemctl reload nginx

args=(-d aetherismarkets.com -d www.aetherismarkets.com); for h in "${HOSTS[@]}"; do args+=(-d "$h.aetherismarkets.com"); done
set +e
certbot certonly --webroot -w "$WEBROOT" --cert-name aetheris "${args[@]}" \
  --non-interactive --agree-tos --keep-until-expiring --expand -m "$EMAIL"
rc=$?
set -e

rm -f "$TMP"
nginx -t && systemctl reload nginx

[ $rc -eq 0 ] || { echo "certbot failed (rc=$rc) — check DNS points the 5 hosts here, then re-run." >&2; exit $rc; }
echo "OK: cert at /etc/letsencrypt/live/aetheris/. Now run deploy.sh (build) then install.sh (edge + services)."
