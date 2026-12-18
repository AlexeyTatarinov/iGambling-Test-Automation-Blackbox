#!/usr/bin/env bash
# Checks a running container through its API: sign-in, a test run, saved settings, the PDF report.
# Needs ADMIN_PASSWORD. Used by CI right after the first start, then with --after-restart.
set -euo pipefail
BASE=${BASE:-http://127.0.0.1:8090}
JAR=$(mktemp); OUT=$(mktemp)
trap 'rm -f "$JAR" "$OUT"' EXIT
api() { curl -fsS -b "$JAR" -c "$JAR" -H 'Content-Type: application/json' "$@"; }

api "$BASE/api/health"; echo
test "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/runs")" = 401 && echo "API closed without sign-in"
api -X POST "$BASE/api/auth/login" -d "{\"username\":\"admin\",\"password\":\"$ADMIN_PASSWORD\"}" > /dev/null && echo "signed in"
curl -fsS "$BASE/" | grep -q '<div id="root"' && echo "web app served"

if [ "${1:-}" = --after-restart ]; then
  api "$BASE/api/runs" | jq -e 'any(.status == "passed")' > /dev/null && echo "runs kept"
  api "$BASE/api/env" | jq -e 'any(.key == "PROXY_CO" and .set)' > /dev/null && echo "bot.env kept"
  exit 0
fi

api -X PUT "$BASE/api/env" -d '{"PROXY_CO":"http://127.0.0.1:9"}' > /dev/null && echo "bot.env written"

ID=$(api -X POST "$BASE/api/runs" -d '{"projects":["unit"],"label":"smoke"}' | jq -r .id)
for _ in $(seq 60); do
  STATUS=$(api "$BASE/api/runs/$ID" | jq -r .meta.status)
  case $STATUS in queued|running) sleep 2 ;; *) break ;; esac
done
echo "unit run: $STATUS"
test "$STATUS" = passed

# The PDF is printed by Chromium, so this also proves the browser starts in the container.
api "$BASE/api/reports/bugs.pdf?lang=en" -o "$OUT"
head -c 5 "$OUT" | grep -q '%PDF-' && echo "PDF report ok: $(stat -c %s "$OUT") bytes"
