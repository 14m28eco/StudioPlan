#!/usr/bin/env bash
# #21 Automated Postgres + Redis backup
set -euo pipefail
STAMP=$(date +%Y%m%d_%H%M%S)
mkdir -p backups
pg_dump "${DATABASE_URL:-postgres://studioplan:strongpassword@localhost:5432/studioplan}" > "backups/db_${STAMP}.sql"
redis-cli -u "${REDIS_URL:-redis://localhost:6379}" SAVE
echo "Backup saved: backups/db_${STAMP}.sql"
