# Unguided Exploration Pilot — Series 2 result record (2026-12-21/22)

Status: **ATTEMPT 2 PASSED STAGE A+B WITH 0 HUMAN EDITS; ATTEMPT 3
(REPEAT, ON MERGED MAIN) ALSO PASSED A+B; STOP-LOSS (3 ATTEMPTS)
REACHED; ACCEPTED AS STRONG PASS WITH CONDITIONS, declared by maintainer
2026-12-22.** Filled from run artifacts only.
Runs were executed by the operator on a local machine with a real
provider key (never printed or committed). Series 1 is preserved
separately in `docs/acceptance/unguided-pilot-2026-12-21.md`.

Purpose: test whether the model can discover the refund path itself
from page observations under prompt isolation after the Series 1
framework fixes (available assertion contract ids + fail-closed
assertion_specs check, merged in PR #30). Series 2 used the same
pre-registered criteria and stop-loss; no prompt backfilling of step
labels, stepKeys or scope hints was made.

## Stop-loss (same as pre-registered Series 1)

- At most 3 attempts total (1 pilot + up to 2 repeats with fresh
  workdirs, repeats only if the pilot succeeds).
- Per-attempt budget cap: 30,000 tokens / 20 steps.
- Stop early on repeated PAUSE, target never found, or budget exhausted.
- No prompt backfilling: failures are recorded honestly.

## Pre-registered criteria

- **Strong pass**: candidate generated unguided; model discovered the
  full path itself with sane scope/locators; human edits 0 (or cosmetic
  only); independent verify gates pass (G3 labelled honestly); 10/10
  zero-LLM regressions with the business assertion passing each time;
  repeats succeed too.
- **Weak pass**: candidate generated but needs material human edits, or
  verify/regression passes only after fixes, or repeats inconsistent.
- **Failure**: no candidate within budget, fixed PAUSE/blocker, or
  verify gates reject the candidate.

## Attempt 1 — Stage B failed at schema validation

- Date / operator / machine: 2026-12-21/22 / operator on a local
  Mac (Darwin) / local demo-shop (`http://127.0.0.1:4173/`); run on
  `origin/main` `95b396b`.
- Provider / model / base URL host: `openai-compatible` /
  `deepseek-v4.1-flash` (DeepSeek V4.1 Flash 1214) / `opencode.ai`
  (`https://opencode.ai/inference/go/openai/v1`), real provider.
- Workdir / evidence bundle: `<local-path>/pilots/unguided-pilot-2`;
  pre-confirm bundle 19 files verified; trace manifest sha256
  `c6d67c8774e5d9c9fea2b5a5130cc6c05368e45be48314809ecd174fc3c1fa75`;
  bundle-manifest sha256
  `f9d724df3098ada43d8e1e48c3e5ae263c59c551cbfc01d3474311a6f8f077bd`.
- Budget cap: 30,000 tokens / 20 steps.
- Exploration used: **8,558 tokens / 3 steps / 17,278 ms**.
- Candidate: `order-request-refund-explore-exp-20261221170753`;
  canonical SHA-256
  `2546959f572d99094484eded5b2276da824e68001e79f619c192fbf559a98270`.
- Path discovered: 查看订单详情 → 申请退款 → 确认退款; pages were
  visible labels `我的订单` / `订单详情`; steps 2/3 referenced
  `refund.requested` and extracted `refund_status`; **step 1 had
  `assertions: []`**. All actions policy ALLOW; no `真实支付`.
- Human review: maintainer confirmed 0 edits at `2026-12-21T17:12:17.569Z`;
  confirmation record bound the candidate hash.
- Stage B: confirm installed `refund.requested`, attached it to the
  scenario and capability; then `rift validate` failed 1 problem:
  `candidates/...yaml recipe /steps/0/assertions must NOT have fewer
  than 1 items` (recipe schema `assertions.minItems = 1`). Verify,
  promote and regression were **not run**.
- Failure reason / finding: the proposer prompt allowed empty
  `assertionContracts`, and candidate generation/confirm accepted empty
  step assertions before project validation ran. Fixed in PR #31
  (`da83cae`): prompt requires every step to reference at least one id
  from `availableAssertionContracts`; empty step assertions become an
  unresolved gap; confirm/verify precheck refuse them; tests added.
  No negative-knowledge record was produced (exploration completed).

## Attempt 2 — Stage A + Stage B passed, 0 human edits

- Date / operator / machine: 2026-12-21/22 / operator on a local
  Mac (Darwin) / local demo-shop (`http://127.0.0.1:4173/`); run on
  local branch PR #31 `da83cae` (not yet merged at run time; main was
  `95b396b`).
- Provider / model / base URL host: `openai-compatible` /
  `deepseek-v4.1-flash` (DeepSeek V4.1 Flash 1214) / `opencode.ai`.
- Workdir / evidence bundles: `<local-path>/pilots/unguided-pilot-3`;
  pre-confirm bundle 19 files verified, final bundle 20 files verified
  (includes `confirmation.json`); trace manifest sha256
  `235de46ed737ddba267ce99f56337ce4d0e91d48686dbe5ffb60d8c56c70a6fa`;
  final bundle-manifest sha256
  `cf166db8d17abe1d77a1e5ede7db1618249cba84c97a9e5d9b1d7c8c0ba4e54d`;
  confirmation.json sha256
  `4a70ef313c623debc7632356d4c16566c139196f426177b4bb183923ab70f4cb`.
- Budget cap: 30,000 tokens / 20 steps.
- Exploration used: **9,699 tokens / 3 steps / 20,412 ms**.
- Candidate: `order-request-refund-explore-exp-20261221172104`;
  canonical SHA-256 as reviewed
  `95ff65bf3ecff53a9039dd0bb2f868cdce43168c3985896fc3af631a04385f35`
  (post-promotion hash differs because promotion metadata is appended).
- Path discovered by the model:
  1. `open_order_detail_for_refund` — click 查看订单详情, `role_name` exact, asserts `orders.listed`.
  2. `click_request_refund` — click 申请退款, `role_name` exact, asserts `refund.requested`, extracts `refund_status` from test_id `refund-status`.
  3. `confirm_refund_request` — click 确认退款, `role_name` exact, asserts `refund.requested`, extracts `refund_status`.
- Scope is `{app: demo-shop}` only (observations show no container ids; unguided prompt requires omitting unobserved containers).
- Assertion referencing: steps reference `orders.listed` and
  `refund.requested`; candidate assertions are
  `identity.authenticated`, `orders.listed`, `refund.requested`;
  pending contract `refund.requested` (business_state, evidence
  required `refund_status`, sha `a279b5ab…`) generated for review.
- Human review: reviewer maintainer, **0 human edits**; candidate hash bound
  and confirmed at `2026-12-21T17:23:28.885Z` (Confirmation Record
  verified by Stage B harness).
- Stage B verify: explore confirmation precheck passed; G4 dynamic
  value PASS; G6 assertion strength PASS (3 business_state contracts);
  G1 uniqueness PASS (7 located steps each matched exactly 1);
  G2 independent rerun PASS (`step5-verify`); G3 not triggered (no
  duplicate semantic matches observed, honestly labelled not required).
- Verify execution: 8/8 steps PASSED; 3/3 assertions PASSED with
  evidence values `session_user_id="demo-user"`,
  `orders_count="1"`, `refund_status="退款处理中"`.
- Promote / resolve after: `order.request_refund.web@1.0.0`
  UNVERIFIED → TESTED; candidate kept and marked promoted; resolve
  zero gaps (3/3 reused: identity.login, account.view_orders,
  order.request_refund).
- Regression: `step5-regression-01`…`10` — **10/10 PASSED**, every run
  `llmCalls: 0`, `refund.requested` PASSED with
  `refund_status="退款处理中"`.
- Metrics: scenarios=8, capabilities=7, recipes=16, assertions=7,
  evidenceRuns=13; reuse 19/22 = 86.36%; exploration ratio 0;
  cache hit 22/22; coverage 7/7; tokenPerScenario 1212.375
  (recorded/successful/total exploration tokens 9,699, failed tokens
  null); verification success 1/1; regression LLM calls 0;
  health distribution HEALTHY=16.

## Attempt 3 — repeat on merged main, passed A+B, 0 human edits

- Date / operator / machine: 2026-12-21/22 / operator on a local
  Mac (Darwin) / local demo-shop (`http://127.0.0.1:4173/`); run on
  merged `origin/main` `5dbc77b` (includes PR #31 fix).
- Provider / model / base URL host: `openai-compatible` /
  `deepseek-v4.1-flash` (DeepSeek V4.1 Flash 1214) / `opencode.ai`.
- Workdir / evidence bundles: `<local-path>/pilots/unguided-pilot-4`;
  pre-confirm bundle 19 files verified, final bundle 20 files verified
  (includes `confirmation.json`); trace manifest sha256
  `111177b6d62ba80656172838d04917f31581a26365f85574d920fa85be2331d8`;
  final bundle-manifest sha256
  `0a2ddfe12e69501e10026ee9f6fc7ceeee095c4a307267fa4c604d53a798279f`;
  confirmation.json sha256
  `8e5475fb2b98faa31cbd67a22434d969770e4ea07d323160ef7f262b05bda586`.
- Budget cap: 30,000 tokens / 20 steps.
- Exploration used: **9,957 tokens / 3 steps / 22,477 ms**.
- Candidate: `order-request-refund-explore-exp-20261221174003`;
  canonical SHA-256 as reviewed
  `d9f0424a6f55328b6904064e14d75ae52fbb66dc71284948a9e3c95d2586016a`.
- Path discovered by the model (fresh workdir, different step keys):
  1. `open-order-detail-for-refund` — click 查看订单详情, `role_name` exact, asserts `orders.listed`.
  2. `click-apply-refund` — click 申请退款, `role_name` exact, asserts `refund.requested`, extracts `refund_status` from test_id `refund-status`.
  3. `confirm-refund-submission` — click 确认退款, `role_name` exact, asserts `refund.requested`, extracts `refund_status`.
- Scope `{app: demo-shop}` only; all actions policy ALLOW; no `真实支付`.
- Human review: reviewer maintainer, **0 human edits**; hash bound and
  confirmed at `2026-12-21T17:41:50.444Z`; Confirmation Record
  verified by Stage B harness.
- Stage B verify: precheck passed; G4/G6 pass; G1 7/7 located steps
  unique; G2 passed (`step5-verify`); G3 not triggered (no duplicate
  semantic matches, honestly not required); 8/8 steps passed; 3/3
  assertions passed with `session_user_id="demo-user"`,
  `orders_count="1"`, `refund_status="退款处理中"`.
- Promote / resolve after: `order.request_refund.web@1.0.0` TESTED
  (never auto-STABLE); resolve zero gaps (3/3 reused).
- Regression: `step5-regression-01`…`10` — **10/10 PASSED**, every run
  `llmCalls: 0`, `refund.requested` PASSED with
  `refund_status="退款处理中"`.
- Metrics: tokenPerScenario 1244.625 (total exploration tokens 9,957,
  failed tokens null); reuse 19/22 = 86.36%; cache hit 22/22;
  coverage 7/7; verification success 1/1; regression LLM calls 0.

## Cost accounting (Series 2 total)

| Component | Tokens |
|---|---|
| Successful exploration, attempt 1 (Stage A candidate) | 8,558 |
| Successful exploration, attempt 2 (Stage A candidate) | 9,699 |
| Successful exploration, attempt 3 (Stage A candidate) | 9,957 |
| Failed attempts (negative-knowledge `tokens_used`) | 0 |
| Preflight / format probing | 0 |
| **Total Series 2 exploration cost** | **28,214** |

Series 1 cost was 8,614 tokens (one weak-pass attempt); all pilot
attempts to date total 36,828 tokens. No negative-knowledge record was
produced in Series 2 (all three explorations completed; attempt 1
failed Stage B schema validation after confirm).

## Honest boundaries / observations

- Attempt 2 ran on local PR #31 build `da83cae` (not merged at run
  time); attempt 3 ran on merged `main` `5dbc77b` (same fix), so the
  result reproduces from main.
- Container scope was not proposed because observations contain no
  container ids; on a multi-order list `查看订单详情` could become
  ambiguous and G1 would fail closed. This is an honest unguided
  boundary, not hidden by prompt hints.
- Series 2 stop-loss enforced: 3 attempts total reached (attempt 1
  failed Stage B schema validation; attempt 2 passed; repeat attempt 3
  passed). Pre-registered strong pass says "repeats succeed too"; one
  repeat succeeded within the cap; maintainer accepted this as a conditional
  strong pass (2026-12-22) rather than overriding the exhausted
  stop-loss for a second repeat.
- Localhost demo-shop, real browser/agent-browser + real provider; not
  a third-party production site.
- Evidence bundles stay on a local machine, not committed to repo;
  hashes are recorded here.

## Verdict

- Criterion met so far: **single-attempt strong-pass conditions met in
  attempt 2 and independently reproduced in repeat attempt 3 on merged
  main** (unguided path discovery, 0 human edits, verify G1/G2/G4/G6
  passed, G3 not triggered, 10/10 zero-LLM regressions with business
  assertion passing). **Series 2 stop-loss reached (3 attempts)**.
- Evidence bundles preserved at:
  `<local-path>/pilots/unguided-pilot-3/evidence-bundle-final`
  and `<local-path>/pilots/unguided-pilot-4/evidence-bundle-final`
  (pre-confirm bundles at `.../evidence-bundle`).
- **Verdict: ACCEPTED as strong pass with conditions, declared by maintainer
  on 2026-12-22.** Conditions: (1) one independent fresh repeat
  succeeded within the stop-loss cap; the second repeat was not run
  (attempt cap reached, not a failure — the exhausted stop-loss is not
  silently overridden); (2) attempt 1's Stage B schema failure was a
  framework defect, fixed in PR #31, record retained; (3) multi-order /
  decoy robustness is untested and scope is app-only; a later decoy
  pilot must validate robustness before any unconditional claim.
