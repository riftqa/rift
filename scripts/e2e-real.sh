#!/usr/bin/env bash
# Real-browser E2E, local equivalent of .github/workflows/e2e-real.yml
# (Hardening P1-1). Runs the demo-shop checkout regression and candidate
# verification against a REAL agent-browser + Chrome — no fake CLI, no
# LLM calls. Default CI stays fake/deterministic; this script (and the
# weekly/manual workflow) exists to catch upstream browser drift.
#
# Usage:
#   scripts/e2e-real.sh
#
# Environment knobs:
#   AGENT_BROWSER_VERSION  npm version to install (default 0.45.1, the
#                          Phase 1 verified version; bump deliberately)
#   AGENT_BROWSER_BIN      use this agent-browser binary instead of
#                          installing/finding one on PATH
#   SKIP_AGENT_BROWSER_INSTALL=1
#                          never install agent-browser or Chrome
#                          (assume both are already present)
#   WITH_DEPS=1            pass --with-deps to `agent-browser install`
#                          (Linux system libraries; uses sudo if needed)
#   PORT                   demo-shop port (default 4173; the example
#                          project's `local` environment points at 4173,
#                          so changing it requires editing the copied
#                          project's rift.yaml baseUrl to match)
#   KEEP_WORKDIR=1         keep the copied project + evidence even on
#                          success (default: kept always, path printed;
#                          set to 0 to delete on success)
#
# Prerequisites: Node >= 20, pnpm (only if the CLI is not built yet),
# network access for the one-time agent-browser/Chrome download.
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT="${PORT:-4173}"
AGENT_BROWSER_VERSION="${AGENT_BROWSER_VERSION:-0.45.1}"

# Fixture credentials for examples/demo-shop only (see its README) —
# not real secrets. Respect caller-provided values if already set.
export RIFT_SECRET_DEMO_USERNAME="${RIFT_SECRET_DEMO_USERNAME:-demo-user}"
export RIFT_SECRET_DEMO_PASSWORD="${RIFT_SECRET_DEMO_PASSWORD:-demo-pass}"

if [ ! -f apps/cli/dist/main.js ]; then
  echo "▶ building RIFT CLI (apps/cli/dist/main.js missing)"
  pnpm install --frozen-lockfile
  pnpm build
fi

AGENT_BROWSER="${AGENT_BROWSER_BIN:-agent-browser}"
if [ "${SKIP_AGENT_BROWSER_INSTALL:-0}" != "1" ]; then
  if ! command -v "$AGENT_BROWSER" > /dev/null 2>&1; then
    echo "▶ installing agent-browser@${AGENT_BROWSER_VERSION} (global)"
    npm install -g "agent-browser@${AGENT_BROWSER_VERSION}"
  fi
  echo "▶ agent-browser: $("$AGENT_BROWSER" --version)"
  echo "▶ installing Chrome via agent-browser (no-op if present)"
  if [ "${WITH_DEPS:-0}" = "1" ]; then
    "$AGENT_BROWSER" install --with-deps
  else
    "$AGENT_BROWSER" install
  fi
fi
# The runner adapter shells out to this binary; make the choice explicit
# so a stray fake can never silently stand in for the real browser.
export RIFT_AGENT_BROWSER_BIN="$AGENT_BROWSER"

WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/rift-e2e-real.XXXXXX")"
PROJECT="$WORKDIR/project"
cp -r examples/demo-shop/project "$PROJECT"
echo "▶ project copy: $PROJECT (evidence lands in $PROJECT/evidence)"

node examples/demo-shop/serve.mjs "$PORT" > "$WORKDIR/demo-shop.log" 2>&1 &
SERVER_PID=$!
cleanup() {
  kill "$SERVER_PID" 2> /dev/null || true
}
trap cleanup EXIT

for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${PORT}/" > /dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS "http://127.0.0.1:${PORT}/" > /dev/null
echo "▶ demo-shop serving on http://127.0.0.1:${PORT}/ (log: $WORKDIR/demo-shop.log)"

CLI="node $ROOT/apps/cli/dist/main.js"
$CLI validate "$PROJECT"
$CLI compile checkout.happy_path --project "$PROJECT"
$CLI compile account.view_orders --project "$PROJECT"
for i in $(seq -w 1 10); do
  $CLI regression checkout.happy_path --project "$PROJECT" \
    --run-id "closure-real-$i"
done
$CLI regression account.view_orders --project "$PROJECT" \
  --run-id closure-real-reuse
$CLI verify checkout-submit-order-v2 --project "$PROJECT" \
  --run-id e2e-real-verify

node "$ROOT/scripts/sha256-manifest.mjs" "$PROJECT/evidence" "$PROJECT/.rift/runs" \
  > "$WORKDIR/sha256.txt"

echo "✓ real-browser E2E passed (regression + candidate verify)"
echo "  evidence: $PROJECT/evidence/closure-real-01.json"
echo "  sha256 manifest: $WORKDIR/sha256.txt"
if [ "${KEEP_WORKDIR:-1}" = "0" ]; then
  rm -rf "$WORKDIR"
  echo "  workdir removed (KEEP_WORKDIR=0)"
else
  echo "  workdir kept: $WORKDIR"
fi
