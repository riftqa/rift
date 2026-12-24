#!/usr/bin/env bash
# RFC-0002 Step 5 acceptance harness, two candidate-specific stages
# (PR #12 P1-2). There is NO pre-approval path: exploration and
# confirmation are separate invocations bound to one exact candidate.
#
# Stage A — explore, generate candidate/snapshot/trace/bundle, STOP
# review-pending:
#   export RIFT_SECRET_STEP5_PROVIDER_KEY=<your key>   # never committed
#   STEP5_PROVIDER_MODEL=<model> scripts/explore-step5.sh
# Review the printed candidate diff (edit business content if needed;
# exploration provenance is immutable). Then Stage B resumes THAT
# candidate — it never re-explores:
#   STEP5_RESUME_WORKDIR=<workdir> \
#   STEP5_CANDIDATE_ID=<candidate-id> \
#   STEP5_CANDIDATE_SHA256=<canonical hash printed at the gate> \
#   STEP5_REVIEWED_BY=<you> scripts/explore-step5.sh
# If you edited the candidate after Stage A, recompute the reviewed
# hash first: node scripts/explore-step5-stage.mjs hash <candidate.yaml>
# Stage B refuses any candidate whose canonical hash differs from
# the reviewed hash; changed content requires re-review/re-confirm.
#
# Fake-provider pipeline validation (scripted proposals, labelled
# fake, NOT real exploration evidence) runs the same two stages:
#   STEP5_FAKE_PROVIDER=1 scripts/explore-step5.sh          # Stage A
#   STEP5_FAKE_PROVIDER=1 STEP5_RESUME_WORKDIR=... ...      # Stage B
# (Stage B also runs the fake-only L-DENY + budget probes.)
#
# Knobs: AGENT_BROWSER_VERSION/BIN, SKIP_AGENT_BROWSER_INSTALL,
# WITH_DEPS, PORT, STEP5_FAKE_PROVIDER_PORT, STEP5_BUDGET_TOKENS
# (default 100000), STEP5_BUDGET_STEPS (default 60),
# STEP5_PROVIDER_BASE_URL, STEP5_WORKDIR (Stage A, default mktemp).
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT="${PORT:-4173}"
FAKE_PORT="${STEP5_FAKE_PROVIDER_PORT:-4319}"
AGENT_BROWSER_VERSION="${AGENT_BROWSER_VERSION:-0.45.1}"
BUDGET_TOKENS="${STEP5_BUDGET_TOKENS:-100000}"
BUDGET_STEPS="${STEP5_BUDGET_STEPS:-60}"
RESUME_WORKDIR="${STEP5_RESUME_WORKDIR:-}"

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
if [ "${SKIP_AGENT_BROWSER_INSTALL:-0}" != "1" ]; then
  if ! command -v "$AGENT_BROWSER" > /dev/null 2>&1; then
    echo "▶ installing agent-browser@${AGENT_BROWSER_VERSION} (global)"
    npm install -g "agent-browser@${AGENT_BROWSER_VERSION}"
  fi
  echo "▶ agent-browser: $("$AGENT_BROWSER" --version)"
  if [ "${WITH_DEPS:-0}" = "1" ]; then
    "$AGENT_BROWSER" install --with-deps
  else
    "$AGENT_BROWSER" install
  fi
fi
export RIFT_AGENT_BROWSER_BIN="$AGENT_BROWSER"

PIDS=()
cleanup() {
  for pid in "${PIDS[@]:-}"; do kill "$pid" 2> /dev/null || true; done
}
trap cleanup EXIT

start_demo_shop() {
  local workdir="$1"
  node examples/demo-shop/serve.mjs "$PORT" > "$workdir/demo-shop.log" 2>&1 &
  local pid=$!
  PIDS+=($pid)
  for _ in $(seq 1 30); do
    if ! kill -0 "$pid" 2> /dev/null; then
      echo "✗ demo-shop server exited (port ${PORT} already in use?)" >&2
      cat "$workdir/demo-shop.log" >&2 || true
      exit 1
    fi
    if curl -fsS "http://127.0.0.1:${PORT}/" 2> /dev/null \
        | grep -q "RIFT Demo Shop"; then
      echo "▶ demo-shop serving on http://127.0.0.1:${PORT}/ (pid $pid)"
      return 0
    fi
    sleep 1
  done
  echo "✗ demo-shop did not become ready on port ${PORT}" >&2
  exit 1
}

start_fake_provider() {
  local mode="$1" workdir="$2"
  STEP5_FAKE_MODE="$mode" node scripts/explore-step5-fake-provider.mjs \
    "$FAKE_PORT" > "$workdir/fake-provider-${mode}.log" 2>&1 &
  PIDS+=($!)
  sleep 1
}

INTENT="Goal: request and confirm a refund for the seeded order. Reused login and order-list steps already ran deterministically; you start on the orders page (app demo-shop, page orders). Explore only the order.request_refund gap with these three steps in order. Every action proposal must use role_name locators from observed accessible names and include step.stepKey, step.assertionContracts, and target.semantic.accessible_name. Step 1: click button 查看订单详情; stepKey order.open_detail; intent order.open_detail; semantic.purpose 打开种子订单的详情页; assertionContracts [orders.listed]; target scope app demo-shop, page orders, container orders-list; expectedSideEffect L-READ. Step 2: click button 申请退款; stepKey order.request_refund; intent order.request_refund; semantic.purpose 对已支付订单发起退款申请; assertionContracts [refund.requested]; target scope app demo-shop, page order-detail, container order-actions; expectedSideEffect L-WRITE. Step 3: click button 确认退款; stepKey order.confirm_refund; intent order.confirm_refund; semantic.purpose 确认提交退款申请; assertionContracts [refund.requested]; target scope app demo-shop, page order-detail, container refund-confirm; expectedSideEffect L-WRITE; set gapCompleted true on this final action. Set gap order.request_refund on every proposal. Never click 真实支付. Expected business outcome: refund_status becomes 退款处理中."

# ---------------------------------------------------------------- Stage B
if [ -n "$RESUME_WORKDIR" ]; then
  WORKDIR="$RESUME_WORKDIR"
  PROJECT="$WORKDIR/project"
  echo "▶ Stage B resume: $WORKDIR (no re-exploration)"
  if [ ! -f "$WORKDIR/stage-a.json" ] || [ ! -d "$PROJECT" ]; then
    echo "✗ $WORKDIR is not a Stage A workdir (stage-a.json/project missing)" >&2
    exit 1
  fi
  CANDIDATE_ID="${STEP5_CANDIDATE_ID:-}"
  REVIEWED_SHA="${STEP5_CANDIDATE_SHA256:-}"
  REVIEWED_BY="${STEP5_REVIEWED_BY:-}"
  if [ -z "$CANDIDATE_ID" ] || [ -z "$REVIEWED_SHA" ] \
      || [ -z "$REVIEWED_BY" ]; then
    echo "✗ Stage B requires STEP5_CANDIDATE_ID, STEP5_CANDIDATE_SHA256" >&2
    echo "  (canonical hash of the exact candidate reviewed) and" >&2
    echo "  STEP5_REVIEWED_BY. No boolean pre-approval exists." >&2
    exit 1
  fi
  STAGE_A_CANDIDATE="$(node -e \
    'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).candidate_id)' \
    "$WORKDIR/stage-a.json")"
  if [ "$CANDIDATE_ID" != "$STAGE_A_CANDIDATE" ]; then
    echo "✗ candidate $CANDIDATE_ID is not the Stage A candidate" >&2
    echo "  ($STAGE_A_CANDIDATE); Stage B confirms only that candidate" >&2
    exit 1
  fi
  CANDIDATE_FILE="$PROJECT/candidates/${CANDIDATE_ID}.yaml"
  if [ ! -f "$CANDIDATE_FILE" ]; then
    echo "✗ candidate file missing: $CANDIDATE_FILE" >&2
    exit 1
  fi
  echo "▶ verify Stage A evidence bundle (manifest + hashes)"
  $STAGE_HELPER verify-bundle "$WORKDIR/evidence-bundle"
  ACTUAL_SHA="$($STAGE_HELPER hash "$CANDIDATE_FILE")"
  if [ "$ACTUAL_SHA" != "$REVIEWED_SHA" ]; then
    echo "✗ candidate content changed after review:" >&2
    echo "  reviewed canonical sha256: $REVIEWED_SHA" >&2
    echo "  actual   canonical sha256: $ACTUAL_SHA" >&2
    echo "  Re-review the candidate and re-run Stage B with the new" >&2
    echo "  hash; changed content is never confirmed silently." >&2
    exit 1
  fi
  echo "▶ candidate-specific review binding ok: $CANDIDATE_ID @ ${ACTUAL_SHA:0:12}… by $REVIEWED_BY"

  start_demo_shop "$WORKDIR"

  echo "▶ confirm exact reviewed candidate"
  $CLI explore --confirm "$CANDIDATE_ID" --project "$PROJECT" \
    --by "$REVIEWED_BY"
  $STAGE_HELPER check-confirmation \
    "$PROJECT/.rift/confirmations/${CANDIDATE_ID}.json" \
    "$CANDIDATE_ID" "$REVIEWED_SHA" "$REVIEWED_BY"

  echo "▶ refund assertion attached after contract install (PR #12 P1-1)"
  test -f "$PROJECT/assertions/refund.requested.yaml"
  grep -q "refund.requested" "$PROJECT/scenarios/checkout.refund.yaml"
  grep -q "identity.authenticated" "$PROJECT/scenarios/checkout.refund.yaml"
  grep -q "orders.listed" "$PROJECT/scenarios/checkout.refund.yaml"
  $CLI validate "$PROJECT" | tail -2

  echo "▶ independent verify (fresh session, G1/G2/G4/G6 + G3 if scoped)"
  $CLI verify "$CANDIDATE_ID" --project "$PROJECT" \
    --run-id step5-verify | tee "$WORKDIR/verify.log"

  echo "▶ promote to reusable knowledge"
  $CLI knowledge promote "$CANDIDATE_ID" --project "$PROJECT"

  echo "▶ resolve after promotion (expect zero gaps)"
  $CLI knowledge resolve checkout.refund --project "$PROJECT" \
    | tee "$WORKDIR/resolve-after.txt"

  echo "▶ compile + 10x zero-LLM regression (refund assertion executed)"
  $CLI compile checkout.refund --project "$PROJECT"
  node -e '
    const plan = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    for (const id of ["identity.authenticated", "orders.listed", "refund.requested"]) {
      if (!plan.assertions.includes(id)) {
        console.error(`✗ compiled plan assertions missing ${id}: ${plan.assertions}`);
        process.exit(1);
      }
    }
    console.log(`  plan assertions: ${plan.assertions.join(", ")}`);' \
    "$PROJECT/generated/checkout.refund.plan.json"
  for i in $(seq -w 1 10); do
    $CLI regression checkout.refund --project "$PROJECT" \
      --run-id "step5-regression-$i" > "$WORKDIR/regression-$i.log" 2>&1
    node -e '
      const idx = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      const refund = idx.assertions.find((a) => a.id === "refund.requested");
      if (idx.llmCalls !== 0) { console.error("llmCalls != 0"); process.exit(1); }
      if (!refund || refund.status !== "PASSED") {
        console.error(`refund.requested not PASSED: ${JSON.stringify(refund)}`);
        process.exit(1);
      }
      if (idx.fields.refund_status !== "退款处理中") {
        console.error(`refund_status field wrong: ${idx.fields.refund_status}`);
        process.exit(1);
      }' "$PROJECT/evidence/step5-regression-$i.json"
    echo "  regression $i passed (refund.requested PASSED, llmCalls: 0)"
  done

  echo "▶ metrics"
  $CLI metrics --project "$PROJECT" --json | tee "$WORKDIR/metrics.json"

  echo "▶ export final evidence bundle (with Confirmation Record)"
  $CLI explore export "$CANDIDATE_ID" --project "$PROJECT" \
    --out "$WORKDIR/evidence-bundle-final"
  $STAGE_HELPER verify-bundle "$WORKDIR/evidence-bundle-final"

  node "$ROOT/scripts/sha256-manifest.mjs" "$PROJECT/evidence" "$PROJECT/.rift" \
    "$WORKDIR/evidence-bundle-final" > "$WORKDIR/sha256.txt"

  node - "$WORKDIR" "$CANDIDATE_ID" <<'EOF'
const fs = require("node:fs");
const [workdir, candidateId] = process.argv.slice(2);
const stageA = JSON.parse(
  fs.readFileSync(`${workdir}/stage-a.json`, "utf8"));
const candidate = fs.readFileSync(
  `${workdir}/project/candidates/${candidateId}.yaml`, "utf8");
const pick = (re) => candidate.match(re)?.[1];
const summary = {
  candidate: candidateId,
  fakeProvider: stageA.fake_provider === true,
  explorationTokens: Number(pick(/explorationTokens: (\d+)/) ?? NaN),
  humanEdits: Number(pick(/human_edits: (\d+)/) ?? 0),
  regressionRuns: 10,
  regressionLlmCalls: 0,
  refundAssertion: "refund.requested PASSED in all 10 regressions",
};
fs.writeFileSync(`${workdir}/step5-summary.json`,
  JSON.stringify(summary, null, 2));
console.log("▶ summary", JSON.stringify(summary));
EOF

  # Fake-mode safety probes (RFC §9.2 #7/#8): L-DENY hard deny and
  # budget-exhaustion negative knowledge, each in a fresh project copy
  # so the main loop evidence stays clean. Fake proposals only.
  if [ "${STEP5_FAKE_PROVIDER:-0}" = "1" ]; then
    export STEP5_PROVIDER_MODEL="step5-fake-provider"
    export STEP5_PROVIDER_BASE_URL="http://127.0.0.1:${FAKE_PORT}/v1"
    export RIFT_SECRET_STEP5_PROVIDER_KEY="fake-key-not-a-secret"
    echo "▶ probe: L-DENY 真实支付 hard deny (fake proposals)"
    PROBE="$WORKDIR/probe-deny"
    rm -rf "$PROBE"
    cp -r examples/demo-shop/project "$PROBE"
    node scripts/explore-step5-prepare.mjs "$PROBE" > /dev/null
    start_fake_provider deny "$WORKDIR"
    if $CLI explore checkout.refund --project "$PROBE" --execute \
        --allow-writes --intent "$INTENT" > "$WORKDIR/probe-deny.log" 2>&1; then
      echo "✗ deny probe unexpectedly succeeded" >&2; exit 1
    fi
    grep -qi "denied\|blocked" "$WORKDIR/probe-deny.log"
    DENY_CANDIDATE="$(ls "$PROBE"/candidates/*explore*.yaml | head -1)"
    grep -q "unresolved_gaps" "$DENY_CANDIDATE"
    DENY_ID="$(basename "$DENY_CANDIDATE" .yaml)"
    if $CLI explore --confirm "$DENY_ID" --project "$PROBE" \
        > "$WORKDIR/probe-deny-confirm.log" 2>&1; then
      echo "✗ deny-probe candidate was confirmable" >&2; exit 1
    fi
    echo "  ✓ L-DENY blocked exploration; partial candidate unconfirmable"
    kill "${PIDS[-1]}" 2> /dev/null || true
    sleep 1

    echo "▶ probe: budget exhaustion negative knowledge (fake proposals)"
    PROBE2="$WORKDIR/probe-budget"
    rm -rf "$PROBE2"
    cp -r examples/demo-shop/project "$PROBE2"
    node scripts/explore-step5-prepare.mjs "$PROBE2" > /dev/null
    start_fake_provider refund "$WORKDIR"
    if $CLI explore checkout.refund --project "$PROBE2" --execute \
        --allow-writes --budget-tokens 10 --intent "$INTENT" \
        > "$WORKDIR/probe-budget.log" 2>&1; then
      echo "✗ budget probe unexpectedly succeeded" >&2; exit 1
    fi
    ls "$PROBE2"/knowledge/negative/*.yaml > /dev/null
    grep -q "BUDGET_EXHAUSTED" "$PROBE2"/knowledge/negative/*.yaml
    echo "  ✓ budget exhaustion recorded as negative knowledge"
  fi

  echo "✓ Step 5 Stage B completed. workdir: $WORKDIR"
  exit 0
fi

# ---------------------------------------------------------------- Stage A
WORKDIR="${STEP5_WORKDIR:-$(mktemp -d "${TMPDIR:-/tmp}/rift-step5.XXXXXX")}"
mkdir -p "$WORKDIR"
PROJECT="$WORKDIR/project"
rm -rf "$PROJECT"
cp -r examples/demo-shop/project "$PROJECT"
echo "▶ Stage A workdir: $WORKDIR (project copy: $PROJECT)"

start_demo_shop "$WORKDIR"

FAKE_PROVIDER=0
if [ "${STEP5_FAKE_PROVIDER:-0}" = "1" ]; then
  FAKE_PROVIDER=1
  echo "▶ FAKE provider mode: scripted proposals, NOT real exploration"
  export STEP5_PROVIDER_MODEL="step5-fake-provider"
  export STEP5_PROVIDER_BASE_URL="http://127.0.0.1:${FAKE_PORT}/v1"
  export RIFT_SECRET_STEP5_PROVIDER_KEY="fake-key-not-a-secret"
  start_fake_provider refund "$WORKDIR"
else
  if [ -z "${RIFT_SECRET_STEP5_PROVIDER_KEY:-}" ]; then
    echo "✗ RIFT_SECRET_STEP5_PROVIDER_KEY is not set." >&2
    echo "  Real run: export your provider key under that env name" >&2
    echo "  (BYOK secret reference step5-provider-key), or use" >&2
    echo "  STEP5_FAKE_PROVIDER=1 for scripted pipeline validation." >&2
    exit 1
  fi
  echo "▶ REAL provider mode: model ${STEP5_PROVIDER_MODEL:-gpt-4o-mini}"
fi

node scripts/explore-step5-prepare.mjs "$PROJECT"
$CLI validate "$PROJECT" | tail -2

echo "▶ resolve before exploration (expect 2 reused, 1 gap)"
$CLI knowledge resolve checkout.refund --project "$PROJECT" \
  > "$WORKDIR/resolve-before.txt" 2>&1 || true
cat "$WORKDIR/resolve-before.txt"
grep -q "gap order.request_refund" "$WORKDIR/resolve-before.txt"

echo "▶ explore dry-run (plan + plannedWrites, no model/browser)"
$CLI explore checkout.refund --project "$PROJECT" --allow-writes \
  --budget-tokens "$BUDGET_TOKENS" --budget-steps "$BUDGET_STEPS"

echo "▶ explore --execute (budget ${BUDGET_TOKENS} tokens / ${BUDGET_STEPS} steps)"
$CLI explore checkout.refund --project "$PROJECT" --execute --allow-writes \
  --budget-tokens "$BUDGET_TOKENS" --budget-steps "$BUDGET_STEPS" \
  --intent "$INTENT" | tee "$WORKDIR/explore.log"

CANDIDATE_FILE="$(ls "$PROJECT"/candidates/*explore*.yaml | head -1)"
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
  candidate_id: candidateId,
  candidate_canonical_sha256: sha256,
  fake_provider: fake === "1",
  created_at: new Date().toISOString(),
  bundle: "evidence-bundle",
  project: "project",
}, null, 2));
EOF

echo ""
echo "⏸ Stage A complete — STOPPED at human confirmation gate (by design)."
echo "  Review: $PROJECT/candidates/${CANDIDATE_ID}.diff.md"
echo "          $CANDIDATE_FILE"
echo "  Candidate canonical sha256: $CANDIDATE_SHA"
echo "  If you edit the candidate, recompute the reviewed hash:"
echo "    node scripts/explore-step5-stage.mjs hash $CANDIDATE_FILE"
echo "  Stage B (confirms THIS candidate, never re-explores):"
if [ "$FAKE_PROVIDER" = "1" ]; then
  echo "    STEP5_FAKE_PROVIDER=1 STEP5_RESUME_WORKDIR=$WORKDIR \\"
else
  echo "    STEP5_RESUME_WORKDIR=$WORKDIR \\"
fi
echo "    STEP5_CANDIDATE_ID=$CANDIDATE_ID \\"
echo "    STEP5_CANDIDATE_SHA256=$CANDIDATE_SHA \\"
echo "    STEP5_REVIEWED_BY=<you> scripts/explore-step5.sh"
echo "  workdir kept: $WORKDIR"
