#!/bin/sh
# Nightly logical backup (pg_dump custom format) with retention. Restore: see docs/SELF_HOSTING.md.
set -eu
mkdir -p /backups
# On a fresh install the app applies migrations after the database is up; wait for them (up to ~10 min) so
# the first backup isn't an empty dump that looks like a successful one.
i=0
until [ "$(psql -h db -U bangon -d bangon -tAc "select count(*) from drizzle.__drizzle_migrations" 2>/dev/null || echo 0)" -gt 0 ] || [ $i -ge 60 ]; do
  i=$((i+1)); sleep 10
done
while true; do
  f="/backups/bangon-$(date -u +%Y%m%dT%H%M%SZ).dump"
  if pg_dump -h db -U bangon -d bangon --format=custom --no-owner --no-privileges -f "$f"; then
    sha256sum "$f" > "$f.sha256"; echo "backup written $f"
  else echo "backup failed"; rm -f "$f"; fi
  find /backups -name 'bangon-*.dump*' -mtime +"${BACKUP_KEEP_DAYS:-14}" -delete
  sleep 86400
done
