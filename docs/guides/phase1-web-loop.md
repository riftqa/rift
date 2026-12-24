# Phase 1 — Web deterministic execution loop

RFC-0001 §16 Phase 1: a real Web scenario runs end to end —
Scenario → Capability → Recipe → Compiler → Execution Plan → Web Runner
(agent-browser CLI) → Assertion + Evidence — with zero LLM calls in
regression, and candidates verified independently through gates
G1/G2/G4/G6 before promotion.

## Try it (example project)

```bash
pnpm install && pnpm build
node examples/demo-shop/serve.mjs 4173 &        # tiny static demo site
export RIFT_SECRET_DEMO_USERNAME=demo-user      # secret refs, never in Git
export RIFT_SECRET_DEMO_PASSWORD=demo-pass
RIFT="node apps/cli/dist/main.js"
$RIFT validate examples/demo-shop/project
$RIFT compile checkout.happy_path --project examples/demo-shop/project
$RIFT regression checkout.happy_path --project examples/demo-shop/project
$RIFT regression account.view_orders --project examples/demo-shop/project
$RIFT verify checkout-submit-order-v2 --project examples/demo-shop/project
```

`compile` writes `generated/<scenario>.plan.json` (derived artifact with
provenance: scenario hash, recipe versions, compiler/adapter version,
environment profile hash, generated_at). `regression` refuses UNVERIFIED
recipes, prints per-step and per-assertion results, and writes an evidence
index to `evidence/<runId>.json`; artifacts (screenshot, DOM snapshot) live
in `.rift/runs/<runId>/` and are referenced by URI + SHA-256.
`verify` promotes a candidate UNVERIFIED → TESTED only when all gates pass;
STABLE is never automatic (RFC §9.5).

No Chrome handy? Point `RIFT_AGENT_BROWSER_BIN` at the deterministic fake
CLI used by CI: `tests/fixtures/fake-agent-browser.mjs`. It simulates the
demo-shop state machine and the real CLI's output shapes; the adapter code
path is identical.

## How the pieces map to the RFC

- **Semantic steps (§4)** — recipes declare `scope` (app/page/container),
  `semantic` (role + accessible name + purpose), ordered
  `locator_candidates` (role_name, test_id), and a Phase 1 `action`
  (`open`/`click`/`fill`/`press`/`wait_visible`/`assert`, optional
  `extract` of evidence fields). Fill values come from `value_from.secret`
  references resolved from `RIFT_SECRET_<REF>` environment variables and
  are never logged (§12.2).
- **Ambiguity (§4.4, G1)** — agent-browser `find` clicks the first match
  silently (verified against 0.45.1), so the adapter counts matches first
  (snapshot refs / `get count`) inside the step's container scope. A later
  locator candidate may disambiguate; if none is unique the step fails with
  `AMBIGUOUS_LOCATOR` and nothing is clicked. The demo checkout has two
  提交订单 buttons (order-summary + footer) proving this both ways.
- **Compiler (§5)** — deterministic plan/DAG (sequential `dependsOn`),
  lifecycle policy enforced at compile time, provenance on every plan.
  Recipe remains the only trusted source; plans are regenerated, not edited.
- **Assertion Engine (§7)** — `business_state` contracts require named
  evidence fields (e.g. `order_id`, `order_status`); missing required
  evidence fails (§7.4). Weak kinds (visible/url_contains/…) evaluate but
  cannot be the sole proof — G6 rejects weak-only sets (§7.3).
- **Gates (§10)** — `rift verify` runs G4 (dynamic-value anchor rejection,
  static), G6 (assertion strength, static), then G2 (independent
  compile+execute+assert in a fresh browser session) with G1 (uniqueness
  observed during that run). Per-gate results are printed and recorded in
  the candidate file with verifier, timestamp, run id and evidence index.
- **Evidence (§7.4)** — screenshot + DOM snapshot per run, SHA-256
  referenced from `evidence/<runId>.json` together with extracted fields,
  step and assertion results.

## Not in Phase 1

`explore`/`diagnose`/`repair` (Phase 3), knowledge registry/metrics
(Phase 2), API/mobile/performance adapters (Phase 4/5). The CLI reports
these as not implemented (exit 2) rather than faking behavior. G3/G5 land
with Phase 3; the ambiguity handling above is G1, not a G3 negative-case
suite.
