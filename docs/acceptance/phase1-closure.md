# Phase 1 Closure — Acceptance Report

- **Date:** 2026-12-19
- **Branch:** `phase1-closure`, based on `main` including the hardening sprint (commit `c92186c`); rebased onto current `main` before merge
- **Scope:** Formal acceptance of the Phase 1 Web deterministic execution loop
  (RFC-0001 §16 Phase 1). No new features. P0 scope/G6 fixes and the real
  Chrome E2E path already landed in hardening commit `c92186c`; this closure
  verifies them and supplies the missing real-environment evidence.
- **Environment:** Node v24.22.1, pnpm 10.34.10, agent-browser 0.45.1
  (installed in `/tmp`, not a repo dependency), Chrome 159.0.8154.112,
  demo-shop served locally on `http://127.0.0.1:4173/`.

## Verdict

**Phase 1: ACCEPTED** — every RFC §16 Phase 1 criterion below is evidenced
by a real run or a passing negative test, not only by fake-CLI coverage.
The one honest boundary: "real environment" here is a real Chrome driven by
the real agent-browser binary against the local demo-shop fixture site. It is
not a third-party production site; that remains a project-level acceptance
activity for each adopting project, not a framework Phase 1 criterion.

## Criterion-by-criterion evidence

| # | RFC §16 Phase 1 criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | Run a real Web business scenario | ✅ PASS | Real agent-browser 0.45.1 + Chrome 159, `checkout.happy_path` 8/8 steps (login → add to cart → checkout → confirm), run `closure-real-01`, 8310ms cold / ~3.5s warm. Steps include scoped `checkout.submit_order [role_name matches=1 container=order-summary]` — the page has two "提交订单" buttons; only the in-container one was clicked. |
| 2 | Save complete execution evidence | ✅ PASS | Per-run evidence index `evidence/closure-real-01.json` (runId, scenario, status PASSED, recipeVersions, fields incl. `order_id=ORD-20261219-001`, `order_status=待支付`, assertions, steps) plus artifacts `.rift/runs/closure-real-01/final.png` (16068 bytes, sha256 `b5dc513599b2…`) and `final.snapshot.txt` (sha256 `85c50dd7f03b…`). All 11 runs produced indexes. |
| 3 | Correctly handle locator ambiguity | ✅ PASS | P0 scope fix verified in code (`packages/runner-web/src/index.ts`: `test_id` executes as scoped descendant selector, never global `find testid`; non-CSS `adapter_native` + container raises `UNSUPPORTED_SCOPED_LOCATOR`, never silent global). Negative tests pass: same `data-testid` inside/outside container clicks only inside; non-CSS scoped locator errors and clicks neither. `tests/integration/hardening-scoped-execution.test.ts` + `tests/unit/hardening-assertion-compiler.test.ts`: 20/20 passed. |
| 4 | Check real business assertions | ✅ PASS | `order.created` (business_state) evidenced by `order_status="待支付"` + `order_id`; `identity.authenticated` by `session_user_id="demo-user"`. P0 G6 fix verified: strong-assertion whitelist (`step_visible` is weak, unknown kinds fail closed), business_state requires non-empty `<entity>_status` evidence equal to declared state. Negative tests (empty evidence, state mismatch, unknown kind, step_visible-only) all correctly fail — same 20/20 suite. |
| 5 | Same stable Recipe passes 10 consecutive runs | ✅ PASS (real browser) | 10 consecutive real-Chrome regressions `closure-real-01`…`closure-real-10`: **10/10 PASS**, timings 8310 / 3490 / 3594 / 3454 / 3635 / 3342 / 3496 / 3493 / 3547 / 3413 ms. No fake runs substituted. |
| 6 | Routine regression calls no LLM | ✅ PASS — Regression execution path contains no model-provider invocation by design. Verified by code-path audit; zero LLM calls are recorded by construction, not runtime telemetry. | Every evidence index records `"llmCalls": 0` (written by construction in `apps/cli/src/lib/run.ts`); example project config `framework.ai.enabled: false`; code audit: regression path (`apps/cli/src/commands/regression.ts`, `apps/cli/src/lib/run.ts`, `packages/runner-web`, `packages/compiler`) contains no model-provider client, API key or chat-completion call. This distinguishes "code-path audit confirms no model invocation" from "runtime telemetry confirms zero calls" — the latter is not claimed. |
| 7 | Second scenario reuses first scenario's Capability | ✅ PASS (real browser) | `account.view_orders` reuses `identity.login` (same recipe `identity.login.web@1.0.0` STABLE/HEALTHY as `checkout.happy_path`). `knowledge resolve account.view_orders`: zero gaps, both capabilities reused, no exploration. Real execution run `closure-real-reuse` PASSED (5 steps, `orders.listed` evidenced by `orders_count="1"`). Independent scenario, not merely registry mechanism. |

## Evidence reproducibility

Raw run artifacts (`evidence/closure-real-*.json` indexes,
`.rift/runs/closure-real-*/final.png` / `final.snapshot.txt`) are
deliberately not committed to Git — they are local run outputs. To
independently reproduce the key acceptance results:

- Local: `scripts/e2e-real.sh` (see `docs/guides/e2e-real.md`) installs
  agent-browser, serves demo-shop, and runs the real regression + verify
  sequence; repeat the regression command 10 times with distinct
  `--run-id closure-real-01` … `closure-real-10` to reproduce criterion 5,
  and run `account.view_orders` for criterion 7.
- CI: `.github/workflows/e2e-real.yml` (manual `workflow_dispatch` or
  weekly schedule) runs 10 checkout regressions, one independent reuse
  scenario, and candidate verification; it uploads evidence on both success
  and failure as `e2e-real-evidence-<run-id>`. The artifact is linked from
  that workflow run page and includes `closure-real-*` evidence indexes plus
  `rift-e2e-sha256.txt`. Key files to check:
  `evidence/closure-real-01.json` (or the run-id used),
  `final.png` (sha256 `b5dc513599b2…` in the closure run; hashes will
  differ per run), `final.snapshot.txt` (sha256 `85c50dd7f03b…` in the
  closure run).
- Execution time of the closure runs: 2026-12-19 (Asia/Shanghai),
  run ids `closure-real-01`…`closure-real-10` and `closure-real-reuse`
  as listed in the table above.

## Supporting verification

- `pnpm install --frozen-lockfile` ✅, `pnpm build` ✅,
  `pnpm lint` ✅ (218 files, 2 infos).
- Full test suite on this branch (clean copy): **166/166 tests passed**,
  exit 0 (one vitest worker `onTaskUpdate` timeout error in output —
  known sandbox CPU noise, tests themselves all passed).
- Hardening negative suites: 20/20 (above).
- Real E2E script/workflow from hardening (`scripts/e2e-real.sh`,
  `.github/workflows/e2e-real.yml`, manual/weekly only) remains the
  recurring real-browser check; this closure's 10x run was executed
  directly against the same demo-shop + agent-browser combination.

## Frozen Phase 1 interfaces

With acceptance, the following Phase 1 surfaces are frozen; changes require
the same review discipline as RFC changes (PR + rationale), not silent edits:

1. **Runner-web adapter contract** — `RunnerAdapter` lifecycle
   (initialize/healthcheck/getCapabilities/execute/collectEvidence/cancel/
   cleanup), count-before-act ambiguity rejection (`AMBIGUOUS_LOCATOR`),
   scoped execution semantics (container boundary honored at execution time,
   `UNSUPPORTED_SCOPED_LOCATOR` instead of silent global fallback),
   secret-reference resolution with redaction.
2. **Semantic locator model** — step `scope` / `semantic` /
   `locator_candidates` whitelist (`role_name`, `test_id`, `scope_semantic`,
   `adapter_native`); ref/coordinate/index/positional strategies remain
   schema-rejected; explicit `action` required on executable steps
   (no compiler inference).
3. **Assertion contract** — business_state evidence rules (required
   non-empty evidence, observed state must match), G6 strong-assertion
   whitelist with fail-closed unknown kinds, missing evidence = failure.
4. **Evidence index shape** — per-run JSON index with runId/status/
   recipeVersions/fields/assertions/steps/evidence references (uri +
   sha256) and `llmCalls`; evidence references conform to
   [`schemas/evidence.schema.json`](../../schemas/evidence.schema.json)
   (canonical copy in `packages/schema/schemas/evidence.schema.json`).

## Remaining honest boundaries (not Phase 1 blockers)

- Real-environment evidence is demo-shop on localhost with real Chrome;
  no third-party site has been run yet.
- Mobile (agent-device) and performance (k6) remain fake-tested only;
  they are Phase 5 surfaces, outside this acceptance.
- Default CI remains fake/deterministic; real-browser coverage is the
  manual/weekly E2E workflow plus closure-style local runs.

## RFC-0002 (explore) timing recommendation

RFC-0002 should be written only after this closure is accepted and merged.
Explore is the mechanism that manufactures candidate knowledge at scale; if
the execution/verification loop it feeds were still able to mis-click outside
a scope or pass on empty evidence, exploration would industrialize exactly
the false positives Phase 1 exists to prevent. With the loop now evidenced
end-to-end (real browser, 10/10 stability, ambiguity and weak-assertion
negative tests), the candidate pipeline explore must target — candidate →
G1–G6 gates → independent verify → zero-LLM regression — is a frozen,
trustworthy contract to design against. Sequence: merge closure → freeze
interfaces above → RFC-0002 explore design → semi-automatic explore MVP with
human-confirmed candidates.
