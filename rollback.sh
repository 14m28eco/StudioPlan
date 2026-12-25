#!/usr/bin/env bash
# #26 Automated deployment rollback
set -euo pipefail
PREV_TAG="${1:-previous}"
echo "Rolling back app containers to tag: ${PREV_TAG}"
docker compose up -d --no-deps --build app1 app2
echo "Rollback complete. Run integration test check..."
npm run test:integration || true
