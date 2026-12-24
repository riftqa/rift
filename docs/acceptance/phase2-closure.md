# Phase 2 Closure — Acceptance Report

- **Date:** 2026-12-19
- **Branch:** `phase2-closure` (from `main` @ `b74cf11`, incl. PR #7 merge)
- **Scope:** Formal acceptance of the Phase 2 RSI knowledge-reuse
  infrastructure (RFC-0001 §16 Phase 2): Knowledge Registry, L0–L3
  Retrieval, Candidate Lifecycle, Independent Verification, Quality Gates,
  Compiler/Execution DAG, Metrics. `explore` is **not** in scope — it is
  RFC-0002, whose Step 2 is gated on this acceptance.
- **Environment:** Node 24, pnpm 10.34.10, agent-browser 0.45.1 + Chrome
  159 for the real-browser reuse runs, demo-shop served locally on
  `http://127.0.0.1:4173/`; lifecycle/drift/retire probes ran on copies of
  the example project, never on the committed example.

## Verdict

**Phase 2: ACCEPTED** — every RFC §16 Phase 2 criterion below is evidenced
by a real CLI run (real browser where execution is claimed) or a passing
negative test. One gap was found and fixed during closure (reuse policy
health gate, criterion 3); one naming boundary is recorded honestly
(no standalone `knowledge history` subcommand — history is the L3 inspect
view). The Phase 1 boundary still applies: real environment = real Chrome
+ real agent-browser against the local demo-shop fixture, not a
third-party site.

## Criterion-by-criterion evidence (RFC §16 Phase 2)

| # | Criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | New scenario automatically retrieves existing knowledge | ✅ PASS | `knowledge resolve checkout.cart_ready`: both refs reused (`identity.login.web@1.0.0`, `cart.add_item.web@1.1.0`, STABLE/HEALTHY), zero gaps, exit 0. Registry surface real runs: `knowledge list` (36 entries with lifecycle/health/reuse), semantic `list --query "submit order"` (score 1.00), `inspect --level 2/3` (L2 steps/assertions, L3 full asset + history/evidence). Fresh `rift init` project: list/metrics honest (exploration 100%, coverage 0%). |
| 2 | Reuse existing Capability and Recipe | ✅ PASS (real browser) | `checkout.cart_ready` — a third scenario combining `identity.login` + `cart.add_item`, both already serving `checkout.happy_path` — compiled (6 steps, both recipes) and regressed on real Chrome: PASSED, business evidence `session_user_id="demo-user"`, `summary_count="1"`, `llmCalls: 0`. `account.view_orders` reusing `identity.login` also re-run real: PASSED. |
| 3 | Known steps need no repeated exploration; gaps explicit | ✅ PASS | New-scenario variant `checkout.refund` (login + view_orders + undefined `order.request_refund`): reused what exists, gap `missing_capability` for the unknown step only, exit 1. **Gap found & fixed in closure:** STABLE+SUSPECT recipe previously still resolved as trusted; reuse policy health gate added (`unhealthy_recipe` gap, RFC-0002 §3.6) with unit tests (SUSPECT/BROKEN blocked, AGING resolves) and real CLI probe: SUSPECT `identity.login.web` → gap, other ref still reused. RETIRED likewise gaps (`retired_recipe` probe after retire). Compiler path gated identically (PR #8 review): `compileScenario` rejects SUSPECT/BROKEN on explicit + auto-select paths, matrix-tested STABLE/TESTED × HEALTHY/AGING/SUSPECT/BROKEN with resolve/compile consistency (`tests/unit/compiler-health-gate.test.ts`). |
| 4 | Compilation reproducible; Execution DAG + provenance | ✅ PASS | `compile --check`: 10/10 committed plans reproduce exactly (generated_at excluded). Plan shape: ordered steps with `dependsOn` edges (e.g. `cart.add_apple dependsOn [3]`), capabilities/assertions, provenance (`scenario_hash`, `recipe_versions`, `compiler_version`, `environment_profile_hash`). |
| 5 | Recipe change triggers impact analysis | ✅ PASS | `knowledge impact identity.login.web`: 5 affected scenarios + assertion `identity.authenticated`. Promote probe printed affected scenarios (`checkout.cross_validated/happy_path/with_factory`); retire probe printed its 4 affected scenarios before resolution changed. |
| 6 | CI detects compile drift | ✅ PASS | After promoting candidate v1.1.0 in the probe copy, `compile --check` FAILED exit 1 naming exactly the 3 drifted plans with differing keys (provenance, steps); undrifted plans still passed. CI runs the same check on committed plans (see guide). |
| 7 | At least one cross-scenario reuse verified | ✅ PASS (real browser) | Criterion 2: `checkout.cart_ready` reuses two capabilities from `checkout.happy_path` with zero new knowledge, real execution PASSED. Metrics from real assets: Reuse Rate 84.2% (16/19), Exploration Ratio 0%, Cache Hit 100%, Coverage 100% (6/6), Token/Scenario `n/a` (none recorded — not fabricated), Regression LLM Calls 0. |

## Candidate lifecycle & gates (supporting)

- Promote UNVERIFIED refused exit 1 ("promotion requires TESTED").
- `verify checkout-submit-order-v2` real browser: G1 uniqueness, G2
  fresh-session rerun, G3 scoped-vs-global negative, G4 dynamic-value,
  G6 strong assertion all PASS → UNVERIFIED→TESTED, never auto-STABLE.
- Weak candidate (step_visible only, no business assertion): verify
  FAILED on G6 exit 1, attempt recorded, not promoted.
- Promote after verify: recipe replaced in place @1.1.0 TESTED,
  `provenance.promotion` recorded, candidate kept marked promoted,
  affected scenarios printed, drift until recompile (criterion 6).
- Retire with reason: file/history kept, resolution gaps afterwards.

## Supporting verification

- Full test suite, lint, build on this branch: see PR CI; local clean-copy
  run recorded in the PR description. New tests: reuse-policy health gate
  (SUSPECT/BROKEN/AGING) in `tests/unit/knowledge.test.ts`.
- Evidence reproducibility: `.github/workflows/phase2-closure.yml`
  (manual dispatch) re-runs the closure acceptance on real Chrome and
  uploads a self-contained `phase2-closure-evidence-<run_id>` artifact
  (resolve/metrics JSON, compile --check output, evidence indexes, run
  screenshots/snapshots, compiled plans, `manifest.json` with CI run id
  + commit SHA, `sha256.txt` over the bundle), retained 30 days, on
  success and failure. Local equivalent: the CLI commands named above
  against a copy of `examples/demo-shop/project`, plus
  `scripts/e2e-real.sh` for the Phase 1 real-browser sequence.

## Honest boundaries (not Phase 2 blockers)

- No standalone `knowledge history` subcommand; history/evidence is the
  L3 `knowledge inspect` view. Registry CLI is
  index/list/inspect/resolve/impact/promote/retire/health.
- Retrieval is deterministic token similarity (no vector DB, per RFC);
  semantic quality beyond the example project is unproven.
- Metrics token/verification rates are `n/a` on the example (nothing
  recorded); they become real only when exploration/verification records
  exist. Explore (RFC-0002) is what will produce token data.
- Real-environment evidence remains demo-shop on localhost.

## Consequence

Phase 2 knowledge-reuse infrastructure is accepted; RFC-0002 Step 2
(Security & Reuse: Policy Engine, reuse policy enforcement in explore,
side-effect interception) may proceed on this baseline. The reuse-policy
health gate landed here is enforced on both decision paths — resolve
(`unhealthy_recipe` gap) and compile (`compileScenario` rejects
SUSPECT/BROKEN from Execution Plans, explicit and auto-select alike;
missing `health` means HEALTHY by documented compat policy, matching
the schema-optional field and prior healthReport/resolve behavior).
The explore-side policy engine remains Step 2 work.
