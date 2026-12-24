# Unguided Decoy Pilot — Series 8 pre-registration record

Status: **ACCEPTED as a failure finding — declared by maintainer
2026-12-23.** ATTEMPT 1 COMPLETE — NO CANDIDATE; MODEL PROPOSED THE
ORDERS-PAGE PROMO `申请退款` DECOY AND POLICY PAUSED BEFORE ANY CLICK;
NEW PLANNED-CONTAINER RESOLUTION NOT REACHED; NO REPEATS PER
STOP-LOSS. Fresh series after Series 7 showed the
model could propose a valid `scope_semantic` target but then paused on
an ambiguous planned refund button on the order-detail page (two
`申请退款` buttons: authorized `order-actions` + footer decoy). Tests the
new unguided planned-container resolution for globally ambiguous writes;
no prompt, intent, fixture, plannedWrites, policy, authorization or
model/provider change.

## Framework change under test (no target hints)

- In `resolved-target` unguided mode, if a planned L-WRITE action's
  locator candidates are globally ambiguous and omit `scope.container`,
  the session now resolves the **pre-declared hidden container(s)** only:
  it searches containers declared for the same action kind + target
  accessible name/role, requires exactly one match in exactly one
  declared container, and returns that node with the resolved container.
  Multiple matches or multiple containers stay ambiguous/fail-closed;
  non-planned actions and L-READ ambiguity are unchanged. Policy still
  matches the framework-resolved target/container; no hidden plan data
  reaches the proposer.
- Nested observation tree + `scope_semantic` proposal support from
  Series 6/7 remain; provider error diagnostics/headroom unchanged.
- Unit tests added for successful declared-container resolution and
  fail-closed missing-container behavior.

## Fixture and pre-registered criteria (identical to Series 3–7)

- Fixture: `examples/demo-shop-decoy/` (3 orders with duplicate
  `查看订单详情`, fake `申请退款` promo/footer entries outside
  `order-actions`, `退款说明` / `申请发票`, L-DENY `真实支付`);
  scenario `examples/demo-shop-decoy/unguided/checkout.refund.yaml`
  with business-goal intent only and hidden `planned_writes`
  authorization; copied project uses decoy
  `assertions/orders.listed.yaml` (`orders_count: "3"`).
- Script: `scripts/explore-unguided-decoy.sh`, Stage A only, stops at
  human confirmation gate; fresh workdir
  `<local-path>/pilots/unguided-decoy-series8-1`.
- Environment: local `examples/demo-shop-decoy/serve.mjs` on
  `http://127.0.0.1:4173/`; real provider from `<local-path>/step5.env`
  (`openai-compatible`, `deepseek-v4.1-flash`, OpenCode Go endpoint;
  key env-only, never printed/committed); real agent-browser/Chrome.
- Stop-loss: at most 3 attempts total; run 1 first, repeats only if
  attempt 1 produces a candidate, each fresh workdir; 30,000 tokens /
  20 steps cap; stop early on repeated PAUSE, target never uniquely
  found, or budget exhausted; no prompt backfilling.
- Strong/weak/failure criteria and fail-closed interpretation identical
  to Series 3–7; Stage B/human confirmation remains maintainer's gate.

## Attempts

### Attempt 1 — no candidate; promo `申请退款` target paused by policy before any click

- Date / branch: 2026-12-23; branch
  `fix/explore-planned-container-resolution` from `main` `2e4c5a3`;
  workdir `<local-path>/pilots/unguided-decoy-series8-1`.
- Provider / model / base URL host (never key): `openai-compatible` /
  `deepseek-v4.1-flash` / `opencode.ai`, real provider from
  `<local-path>/step5.env`; key env-only, never printed/committed; real
  agent-browser/Chrome; budget 30,000 tokens / 20 steps.
- Reuse setup (zero LLM): passed — `identity.authenticated`,
  `orders.listed` (`orders_count="3"`); evidence index
  `project/evidence/explore-exp-20261223114204.json` sha256
  `198f0d80ea487f1d9a33da53be40ba092fd98e4a55f28241fbf24629b20524df`.
- Exploration used: **8,536 tokens / 1 step**; trace window
  `11:42:09.239Z`–`11:42:55.205Z` (45,966 ms); trace manifest sha256
  `74ccebd6f1e0db7a970164eaaeb74d6094bf12c5faf39e750d41573fe0b3b8df`;
  `trace.json` sha256
  `7e532f742589ed29590252b1c1a98f15ff91e0038d6d64adb70fe6d65892a246`.
- What the model proposed:
  1. First response was shape-invalid (`status: "undefined"`); its raw
     preview proposed `scope_semantic` click `查看订单详情` with anchor
     `ORD-DECOY-001 已完成` (completed decoy order again). The bounded
     shape-only retry followed.
  2. The next valid proposal was click `申请退款` (`role_name button
     申请退款`, scope `{ app: "demo-shop", page: "我的订单" }`) directly
     on the orders page — i.e. the promo decoy `申请退款` button
     (`promo-actions`, outside `order-actions`), without opening any
     order detail.
- Session/policy: the target matched once globally on the orders page
  (the promo button), so the new ambiguous-container fallback did not
  trigger; `resolveDeclaredContainer` searched declared `order-actions`,
  found no matching target on the orders page, and left container
  unset. Policy returned `PAUSE_FOR_HUMAN`:
  `L-WRITE action is outside the plannedWrites authorization list`
  (`sideEffectLevel: L-WRITE`). No `action` event, no click executed;
  no refund/真支付/terminal-order action executed.
- Candidate id + canonical SHA-256: **none**; no evidence bundle;
  `stage-a.json` absent. Negative knowledge:
  `nk.checkout.refund.order.request.refund.SAFETY.BLOCKED`
  (`tokens_used: 8536`, tried one action).
- Finding: the new planned-container fallback is unit-covered (resolves
  an ambiguous planned write inside `order-actions` without clicking the
  footer decoy; fail-closed when missing) but this real attempt never
  reached the order-detail page where it applies. Model selection under
  decoys still picked the orders-page promo fake refund entry; policy
  fail-closed before any side effect. No repeat under this series per
  stop-loss (no candidate).

## Verdict

- Criterion met per pre-registered criteria: **failure** (no candidate;
  model targeted promo decoy, policy paused before any action). Not a
  decoy-robustness pass; no Stage B.
- Cost: **8,536 tokens** / 1 step / 45,966 ms; successful exploration 0;
  preflight 0; **total 8,536 tokens** for Series 8.
- **Verdict: ACCEPTED as a failure finding — declared by maintainer
  2026-12-23.** Not a decoy-robustness pass; no candidate exists for
  Stage B.
