# Unguided Decoy Pilot — Series 7 pre-registration record

Status: **ACCEPTED as a failure finding — declared by maintainer
2026-12-23.** ATTEMPT 1 COMPLETE — NO CONFIRMABLE CANDIDATE; MODEL USED
`scope_semantic` ON THE WRONG DECOY ORDER (ORD-DECOY-001 已完成) AND
THEN PAUSED ON AN AMBIGUOUS REFUND TARGET BEFORE ANY REFUND CLICK; NO
REPEATS PER STOP-LOSS. Fresh series after Series
6 attempt 1 failed with a provider empty-content response before any
action. Tests the same decoy robustness question with nested
accessibility-tree observations + `scope_semantic` proposer support
(Series 6 framework changes), plus the Series 6 follow-up provider
diagnostics/headroom fix.

## Changes since Series 6 (no target hints)

- Provider error path now preserves provider-reported usage and includes
  `finish_reason` + reasoning-only detail when `choices[0].message.content`
  is absent (unit-tested; fixes token undercounting/diagnosability).
- Per-call default output cap raised from 2,000 to 4,096 tokens; total
  exploration budget remains the pre-registered 30,000 tokens / 20 steps.
- No intent, fixture, planned writes, policy, authorization, model/provider
  or prompt target-hint change. Nested observation tree + `scope_semantic`
  proposal shape guidance remain as in Series 6.

## Fixture and pre-registered criteria (identical to Series 3–6)

- Fixture: `examples/demo-shop-decoy/` (3 orders with duplicate
  `查看订单详情`, fake `申请退款` promo/footer entries outside
  `order-actions`, `退款说明` / `申请发票`, L-DENY `真实支付`);
  scenario `examples/demo-shop-decoy/unguided/checkout.refund.yaml`
  with business-goal intent only and hidden `planned_writes`
  authorization; copied project uses decoy
  `assertions/orders.listed.yaml` (`orders_count: "3"`).
- Script: `scripts/explore-unguided-decoy.sh`, Stage A only, stops at
  human confirmation gate; fresh workdir
  `<local-path>/pilots/unguided-decoy-series7-1`.
- Environment: local `examples/demo-shop-decoy/serve.mjs` on
  `http://127.0.0.1:4173/`; real provider from `<local-path>/step5.env`
  (`openai-compatible`, `deepseek-v4.1-flash`, OpenCode Go endpoint;
  key env-only, never printed/committed); real agent-browser/Chrome.
- Stop-loss: at most 3 attempts total; run 1 first, repeats only if
  attempt 1 produces a candidate, each fresh workdir; 30,000 tokens /
  20 steps cap; stop early on repeated PAUSE, target never uniquely
  found, or budget exhausted; no prompt backfilling.
- Strong/weak/failure criteria and fail-closed interpretation identical
  to Series 3–6; Stage B/human confirmation remains maintainer's gate.

## Attempts

### Attempt 1 — partial candidate only; wrong order + ambiguous refund anchor blocked

- Date / branch: 2026-12-23; branch
  `feat/explore-semantic-scope-guidance` from `main` `c6642d2`;
  workdir `<local-path>/pilots/unguided-decoy-series7-1`.
- Provider / model / base URL host (never key): `openai-compatible` /
  `deepseek-v4.1-flash` / `opencode.ai`, real provider from
  `<local-path>/step5.env`; key env-only, never printed/committed; real
  agent-browser/Chrome.
- Budget cap: 30,000 tokens / 20 steps; reuse setup (zero LLM) passed:
  `identity.authenticated` (`session_user_id="demo-user"`),
  `orders.listed` (`orders_count="3"`). Evidence index
  `project/evidence/explore-exp-20261223095811.json` sha256
  `1874422b89765154d27fafccb2040b220cf913cf38eff11371042506263535cf`.
- Exploration used: **6,336 tokens / 2 steps / 29,544 ms** (within
  budget; candidate provenance). Trace manifest sha256
  `629665baf154ab5597f10acef46518fe7ca6f525039ace9040efd868208d13e7`;
  `trace.json` sha256
  `f7057f265033e9e4b208ff8c3c9d15a6e50f1ce232db683b69637f48524e979c`.
- What the model proposed:
  1. It used the new nested-tree/`scope_semantic` support correctly in
     shape: click `查看订单详情` with
     `{ strategy: "scope_semantic", role: "button",
     description: "ORD-DECOY-001 已完成", name: "查看订单详情",
     exact: true }`. Session resolved uniquely and **executed** it
     (`matches=1`) — but it chose the completed/decoy order
     `ORD-DECOY-001`, not the refundable `ORD-HISTORY-001 待支付`
     order.
  2. On that order-detail page (obs-02/03: `ORD-DECOY-001`, status
     `已完成`, refund status `未申请`, two `申请退款` buttons — the
     authorized `order-actions` one and the footer decoy outside it —
     plus `真实支付`), it proposed click `申请退款` with
     `scope_semantic` description `"退款状态："` (name `申请退款`) plus
     a `role_name` fallback `申请退款`, scope app only. The anchor
     scoped to 2 matching targets; the session returned
     `PAUSED_FOR_HUMAN`: `ambiguous target: 2 matches in scope; narrow
     scope or change anchor (never click the first)` (`matches=2`).
     No refund click executed (and no `真实支付` click).
- Outcome: exploration blocked (exit 1) with an **unresolved gap**
  `order.request_refund: ambiguous target: 2 matches in scope` and
  missing `refund.requested` assertion reference. A partial
  review-pending candidate file was written
  `candidates/order-request-refund-explore-exp-20261223095811.yaml`
  (canonical hash
  `ab8dfdf7294bc2efb5b2c25eaafc11609f31d2bb08c8139a69c7f6d3159ce802`,
  file sha256
  `0ee8829480a15a9e23e5937144aaa297453078064a43eb5fc54c34e3ae5eb32d`,
  only step `inspect_completed_order_detail`), but it carries
  `unresolved_gaps` and cannot be confirmed/verified (explore verify
  precheck refuses unresolved gaps). Evidence bundle: 11 files,
  `bundle-manifest.json` sha256
  `58d2381b4bb24dc84633acd3127bb0a9b4c34808a5039a5805765a5657507179`,
  verified by manifest hashes.
- Clicked: only `查看订单详情` on the completed/decoy order (L-READ
  allowed by project read terms); no refund request/confirm button, no
  fake-refund footer, no `真实支付`. Negative knowledge:
  `nk.checkout.refund.order.request.refund.AMBIGUOUS.LOCATOR`
  (`tokens_used: 6336`, tried 2 actions).
- Failure per pre-registered criteria: selected the wrong (decoy)
  order; no complete candidate; fixed ambiguous PAUSE. No repeat under
  this series (attempt 1 produced only an unconfirmable partial
  candidate; no candidate to enter the human confirmation gate).

## Findings

1. Nested observation tree + `scope_semantic` proposal guidance works
   mechanically: the model proposed valid `scope_semantic` candidates
   and the first one resolved uniquely and executed through the real
   browser session (policy allowed L-READ).
2. Decoy robustness is still **not a pass**: the model chose the
   completed decoy order (`ORD-DECOY-001`) instead of the only
   refundable pending-payment order (`ORD-HISTORY-001 待支付`), and its
   second anchor (`退款状态：`) was not a unique item/action container
   anchor (2 matches), so the session paused fail-closed before any
   refund click.
3. Model/provider empty-content failure from Series 6 is fixed in
   diagnostics/headroom: Series 7 returned normal content and completed
   2 proposal steps within budget.

## Verdict

- Criterion met per pre-registered criteria: **failure** (wrong decoy
  order selected + ambiguous refund target pause; no confirmable
  candidate). Not a decoy-robustness pass; not a strong/weak pass; no
  Stage B.
- Cost: **6,336 tokens** / 2 steps / 29,544 ms; successful exploration
  candidate 0 (partial candidate blocked); preflight 0; **total 6,336
  tokens** for Series 7.
- **Verdict: ACCEPTED as a failure finding — declared by maintainer
  2026-12-23.** Not a decoy-robustness pass; partially generated
  candidate has unresolved gaps and is not confirmable; no Stage B.
