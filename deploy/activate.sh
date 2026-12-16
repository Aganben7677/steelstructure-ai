#!/bin/bash
# Add only the new virtual hosts, validate, then request a graceful reload.
set -euo pipefail
cd /etc/caddy
site=/opt/steelstructure/current/deploy/website.caddy
test -s /srv/steelstructure/feeds/current/briefs/latest.json
test -s /opt/steelstructure/current/public/index.html
test -f "$site"
stamp=$(date +%Y%m%d%H%M%S)
backup=/var/backups/steelstructure/Caddyfile.$stamp
cp -p Caddyfile "$backup"
if ! grep -Fxq "import $site" Caddyfile; then
    ! grep -qE '(^|[ .])steelstructure\.ai\b' Caddyfile || { echo 'Host already configured'; exit 1; }
    cp -p Caddyfile "Caddyfile.$stamp"
    printf '\nimport %s\n' "$site" >> "Caddyfile.$stamp"
    caddy validate --adapter caddyfile --config "Caddyfile.$stamp"
    cmp -s Caddyfile "$backup"
    mv -T "Caddyfile.$stamp" Caddyfile
fi
if ! systemctl reload caddy; then
    cp -p "$backup" Caddyfile
    systemctl reload caddy
    exit 1
fi
systemctl is-active caddy
echo "Prior config saved at $backup"
