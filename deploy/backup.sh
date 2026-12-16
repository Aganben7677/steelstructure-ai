#!/bin/bash
# Local host recovery copies only. Do not export private data to the code repository.
set -euo pipefail
umask 077
base=/var/backups/steelstructure
test -d "$base"
stamp=$(date -u +%Y%m%d-%H%M%S)
dest=$(mktemp -d "$base/.backup-XXXXXXXX")
for pair in /var/lib/steel-community/community.sqlite3 /var/lib/steelstructure/state/projects.sqlite3; do
  [[ -s "$pair" ]]
  db="$dest/$(basename "$pair")"
  sqlite3 -readonly "$pair" ".backup $db"
  [[ $(sqlite3 -readonly "$db" 'pragma quick_check') == ok ]]
done
tar -czf "$dest/issues.tar.gz" -C /var/lib/steelstructure site/data state/inbox.json state/config.json
tar -tzf "$dest/issues.tar.gz" >/dev/null
mv -T "$dest" "$base/daily-$stamp"
find "$base" -regextype posix-extended -maxdepth 1 -mindepth 1 -type d -regex '.*/daily-[0-9]{8}-[0-9]{6}' -mtime +14 -execdir rm -r -- {} +
echo "Database integrity checked, $stamp"
