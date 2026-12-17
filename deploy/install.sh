#!/bin/bash
# Run from a newly extracted release directory as root. No public domain changes here.
set -euo pipefail
base=/opt/steelstructure
store=/var/lib/steelstructure
release=$(pwd -P)
[[ "$release" =~ ^/opt/steelstructure/releases/steel-[0-9]{17}$ ]]
test -x "$base/node/node"
test -f public/index.html
test -f deploy/refresh.py
test -s seed/data/epc-news.json
test -s /etc/steelstructure/epc-watch.json
test -x "$base/codex/bin/codex"
test -x "$base/codex/bin/codex-code-mode-host"
test -d /opt/steel-mail/codex-home
id steelmail >/dev/null
id steelbrief >/dev/null
for p in automation community scripts seed deploy public; do
    test -z "$(find "$p" \( -type l -o -type b -o -type c -o -type p \) -print -quit)"
done
chmod 755 "$release"
find public automation community scripts seed deploy -type d -exec chmod 755 {} +
find public automation community scripts seed deploy -type f -exec chmod 644 {} +
chmod 750 seed
install -d -m 0700 -o steelbrief -g steelbrief "$store/state"
install -d -m 0755 -o steelbrief -g steelbrief /srv/steelstructure/feeds
install -d -m 0755 "$store/site" "$store/site/scripts"
install -m 0644 scripts/publish-brief.js "$store/site/scripts/publish-brief.js"
if [[ ! -e "$store/site/data" ]]; then
    cp -r seed/data "$store/site/data"
    chown -R steelbrief:steelbrief "$store/site/data"
else
    # Runtime data wins on redeploy. Never roll back newer issues to the seed.
    install -m 0644 -o steelbrief -g steelbrief seed/data/map-locations.json "$store/site/data/map-locations.json"
fi
if [[ ! -f "$store/site/data/epc-news.json" ]]; then
    install -m 0644 -o steelbrief -g steelbrief seed/data/epc-news.json "$store/site/data/epc-news.json"
fi
for unit in deploy/steelstructure*.timer deploy/steelstructure@.service deploy/steel-community.service deploy/steel-backup.* deploy/steel-editor* deploy/steel-publish@.service; do
    install -m 0644 "$unit" "/etc/systemd/system/$(basename "$unit")"
done
install -D -m 0644 deploy/editor-evening.conf /etc/systemd/system/steel-editor@evening.service.d/10-collection.conf
systemctl daemon-reload
prior=$(readlink -f "$base/current" || true)
if [[ -L "$base/current" && "$prior" != "$release" ]]; then ln -sfnT "$prior" "$base/previous"; fi
ln -s "$release" "$base/link.$$"
mv -Tf "$base/link.$$" "$base/current"
systemctl enable steel-community.service
if ! systemctl is-active --quiet steel-community.service || ! cmp -s "$prior/community/server.py" community/server.py || ! cmp -s "$prior/deploy/steel-community.service" deploy/steel-community.service; then
    systemctl restart steel-community.service
fi
if ! systemctl start steelstructure@brief.service; then
    journalctl -u steelstructure@brief.service -n 12 --no-pager
    if [[ -L "$base/previous" ]]; then ln -sfnT "$prior" "$base/current"; fi
    exit 1
fi
journalctl -u steelstructure@brief.service -n 4 --no-pager
test -s /srv/steelstructure/feeds/current/briefs/latest.json
cd "$release/deploy"
if systemctl is-active --quiet steelstructure-preview.service; then systemctl stop steelstructure-preview.service; fi
# An isolated, loopback-only Caddy process checks the exact public route tree.
caddy validate --adapter caddyfile --config preview.caddy
runuser -u caddy -- caddy run --adapter caddyfile --config preview.caddy > /var/backups/steelstructure/preview.log 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
sleep 1
kill -0 "$pid"
for page in index.html epc.html daily.html hot-projects-map.html community.html api/community/health api/community/threads community/sitemap.xml guides/sitemap.xml guides/materials-zh.html data/announcements.json data/epc-news.json data/map-locations.json data/intelligence/projects-index.json data/briefs/latest.json js/public-announcements.js favicon.ico apple-touch-icon.png assets/brand/favicon.svg; do
    curl -fsS "http://127.0.0.1:18490/$page" -o /dev/null
done
[[ $(curl -fsS -o /dev/null -w '%{content_type}' http://127.0.0.1:18490/site.webmanifest) == application/manifest+json* ]]
for page in .git/config automation/run.cjs automation/editor.py deploy/publish.py data/epc-watch.json scripts/publish-brief.js data/intelligence/owners-index.json state/inbox.json; do
    [[ $(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:18490/$page") == 404 ]]
done
systemctl start steel-backup.service
systemctl enable --now steel-backup.timer steelstructure-brief.timer steelstructure-collect.timer steel-editor.timer
systemctl restart steelstructure-collect.timer
systemctl list-timers --no-pager 'steelstructure-*' 'steel-editor.timer'
echo 'RELEASE READY'
