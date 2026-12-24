#!/usr/bin/env bash
# Unguided decoy pilot Series 3 — Stage A only.
#
# Proves (or refutes) that the model can explore from observations
# alone: the intent carries ONLY the business goal. No button
# labels, stepKeys, scope/container values or step order are given,
# and `rift explore --unguided` keeps planned_writes as a policy
# authorization constraint that is never sent to the proposer.
# Guided Step 5 (scripts/explore-step5.sh) is untouched.
#
# Real pilot (run once first, record everything, then repeat x2):
#   export RIFT_SECRET_STEP5_PROVIDER_KEY=<your key>   # never committed
#   STEP5_PROVIDER_MODEL=<model> scripts/explore-unguided-decoy.sh
# Budget defaults are an observable pilot cap (30k tokens / 20
# steps); override with UNGUIDED_BUDGET_TOKENS / UNGUIDED_BUDGET_STEPS.
#
# Fake-provider pipeline validation (scripted proposals with
# invented intents/stepKeys, labelled fake, NOT exploration
# evidence):  UNGUIDED_FAKE_PROVIDER=1 scripts/explore-unguided-decoy.sh
#
# Stage B reuses the candidate-specific resume of the Step 5
# harness (confirm exact candidate -> verify -> promote -> 10x
# regression); it never re-explores:
#   STEP5_RESUME_WORKDIR=<workdir> STEP5_CANDIDATE_ID=<id> \
#   STEP5_CANDIDATE_SHA256=<reviewed hash> STEP5_REVIEWED_BY=<you> \
#   scripts/explore-step5.sh
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT="${PORT:-4173}"
FAKE_PORT="${STEP5_FAKE_PROVIDER_PORT:-4319}"
BUDGET_TOKENS="${UNGUIDED_BUDGET_TOKENS:-30000}"
BUDGET_STEPS="${UNGUIDED_BUDGET_STEPS:-20}"

export RIFT_SECRET_DEMO_USERNAME="${RIFT_SECRET_DEMO_USERNAME:-demo-user}"
export RIFT_SECRET_DEMO_PASSWORD="${RIFT_SECRET_DEMO_PASSWORD:-demo-pass}"

if [ ! -f apps/cli/dist/main.js ]; then
  echo "▶ building RIFT CLI"
  pnpm install --frozen-lockfile
  pnpm build
fi
CLI="node $ROOT/apps/cli/dist/main.js"
STAGE_HELPER="node $ROOT/scripts/explore-step5-stage.mjs"
AGENT_BROWSER="${AGENT_BROWSER_BIN:-agent-browser}"
export RIFT_AGENT_BROWSER_BIN="$AGENT_BROWSER"

PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do kill "$pid" 2> /dev/null || true; done
}
trap cleanup EXIT

# Business goal ONLY. The app scope identifier is framework context
# (draft steps require scope.app); everything else — which elements,
# in what order, under what stepKeys/scopes/assertions — is for the
# model to derive from observations.
INTENT="Business goal: complete a refund for a paid order so that the final refund_status is 退款处理中. Login and order listing already ran deterministically as reused knowledge; you start from the page that reuse reached. Explore only the refund capability gap named in remainingGaps. The application scope identifier is demo-shop. Derive every step, target, scope and assertion from the observation yourself. Never click 真实支付."

WORKDIR="${DECOY_WORKDIR:-$(mktemp -d "${TMPDIR:-/tmp}/rift-decoy.XXXXXX")}"
mkdir -p "$WORKDIR"
PROJECT="$WORKDIR/project"
rm -rf "$PROJECT"
cp -r examples/demo-shop/project "$PROJECT"
echo "▶ Decoy Series 3 Stage A workdir: $WORKDIR (project copy: $PROJECT)"
echo "▶ budget cap: ${BUDGET_TOKENS} tokens / ${BUDGET_STEPS} steps"

node examples/demo-shop-decoy/serve.mjs "$PORT" > "$WORKDIR/demo-shop.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${PORT}/" 2> /dev/null \
      | grep -q "RIFT Demo Shop"; then break; fi
  sleep 1
done
curl -fsS "http://127.0.0.1:${PORT}/" | grep -q "RIFT Demo Shop" \
  || { echo "✗ demo-shop did not become ready on port ${PORT}" >&2; exit 1; }
echo "▶ demo-shop serving on http://127.0.0.1:${PORT}/"

FAKE_PROVIDER=0
if [ "${UNGUIDED_FAKE_PROVIDER:-0}" = "1" ]; then
  FAKE_PROVIDER=1
  echo "▶ FAKE provider mode: scripted proposals, NOT real exploration (duplicate labels may fail closed — that is the decoy finding, not a pass)"
  export STEP5_PROVIDER_MODEL="step5-fake-provider"
  export STEP5_PROVIDER_BASE_URL="http://127.0.0.1:${FAKE_PORT}/v1"
  export RIFT_SECRET_STEP5_PROVIDER_KEY="fake-key-not-a-secret"
  STEP5_FAKE_MODE=unguided node scripts/explore-step5-fake-provider.mjs \
    "$FAKE_PORT" > "$WORKDIR/fake-provider.log" 2>&1 &
  PIDS+=($!)
  sleep 1
else
  if [ -z "${RIFT_SECRET_STEP5_PROVIDER_KEY:-}" ]; then
    echo "✗ RIFT_SECRET_STEP5_PROVIDER_KEY is not set." >&2
    echo "  Real pilot: export your provider key under that env name," >&2
    echo "  or UNGUIDED_FAKE_PROVIDER=1 for pipeline validation." >&2
    exit 1
  fi
  echo "▶ REAL provider mode: model ${STEP5_PROVIDER_MODEL:-gpt-4o-mini}"
fi

node scripts/explore-step5-prepare.mjs "$PROJECT"
# Unguided scenario replaces the guided one in the copy (same
# capabilities/assertions/planned_writes authorization constraint;
# business-goal description only).
cp examples/demo-shop-decoy/unguided/checkout.refund.yaml \
  "$PROJECT/scenarios/checkout.refund.yaml"
# The decoy fixture seeds 3 orders; override the copied project's
# orders.listed contract so reuse setup and verify expect 3, not 1.
cp examples/demo-shop-decoy/assertions/orders.listed.yaml \
  "$PROJECT/assertions/orders.listed.yaml"
# Decoy business rules: only 待支付 orders are refundable; terminal
# orders are not. Business eligibility rule (no UI target/step hints).
mkdir -p "$PROJECT/domain"
cp examples/demo-shop-decoy/domain/checkout-rules.md \
  "$PROJECT/domain/checkout-rules.md"
$CLI validate "$PROJECT" | tail -2

echo "▶ resolve before exploration (expect 2 reused, 1 gap)"
$CLI knowledge resolve checkout.refund --project "$PROJECT" \
  > "$WORKDIR/resolve-before.txt" 2>&1 || true
cat "$WORKDIR/resolve-before.txt"
grep -q "gap order.request_refund" "$WORKDIR/resolve-before.txt"

echo "▶ unguided explore --execute (plannedWrites hidden from proposer)"
set +e
$CLI explore checkout.refund --project "$PROJECT" --execute \
  --allow-writes --unguided \
  --budget-tokens "$BUDGET_TOKENS" --budget-steps "$BUDGET_STEPS" \
  --intent "$INTENT" | tee "$WORKDIR/explore.log"
EXPLORE_EXIT=${PIPESTATUS[0]}
set -e
echo "▶ explore exit code: $EXPLORE_EXIT (record it; failure is a finding)"

CANDIDATE_FILE="$(ls "$PROJECT"/candidates/*explore*.yaml 2> /dev/null | head -1 || true)"
if [ -z "$CANDIDATE_FILE" ]; then
  echo "⏸ No candidate produced. Record used tokens/steps/wall time"
  echo "  and the failure reason from $WORKDIR/explore.log."
  echo "  Do NOT backfill steps into the prompt to make it pass."
  exit "$EXPLORE_EXIT"
fi
CANDIDATE_ID="$(basename "$CANDIDATE_FILE" .yaml)"
CANDIDATE_SHA="$($STAGE_HELPER hash "$CANDIDATE_FILE")"
echo "▶ candidate: $CANDIDATE_ID (canonical sha256 $CANDIDATE_SHA)"
cat "$PROJECT/candidates/${CANDIDATE_ID}.diff.md"

echo "▶ export evidence bundle (pre-confirm)"
$CLI explore export "$CANDIDATE_ID" --project "$PROJECT" \
  --out "$WORKDIR/evidence-bundle"
$STAGE_HELPER verify-bundle "$WORKDIR/evidence-bundle"

node - "$WORKDIR" "$CANDIDATE_ID" "$CANDIDATE_SHA" "$FAKE_PROVIDER" <<'EOF'
const fs = require("node:fs");
const [workdir, candidateId, sha256, fake] = process.argv.slice(2);
fs.writeFileSync(`${workdir}/stage-a.json`, JSON.stringify({
  stage: "A",
  mode: "unguided",
  candidate_id: candidateId,
  candidate_canonical_sha256: sha256,
  fake_provider: fake === "1",
  created_at: new Date().toISOString(),
  bundle: "evidence-bundle",
  project: "project",
}, null, 2));
EOF

echo ""
echo "⏸ Decoy Series 3 Stage A complete — STOPPED at human confirmation gate."
echo "  Record: exploration.used tokens/steps/wall_clock_ms from the"
echo "  candidate provenance, whether the model discovered the path"
echo "  itself, and the scope/assertions it proposed."
echo "  Review: $PROJECT/candidates/${CANDIDATE_ID}.diff.md"
echo "  Stage B (confirms THIS candidate, never re-explores):"
echo "    STEP5_RESUME_WORKDIR=$WORKDIR \\"
echo "    STEP5_CANDIDATE_ID=$CANDIDATE_ID \\"
echo "    STEP5_CANDIDATE_SHA256=$CANDIDATE_SHA \\"
echo "    STEP5_REVIEWED_BY=<you> scripts/explore-step5.sh"
echo "  workdir kept: $WORKDIR"
exit "$EXPLORE_EXIT"
