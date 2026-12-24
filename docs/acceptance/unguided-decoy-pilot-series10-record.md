# Unguided Decoy Pilot — Series 10 pre-registration record

Status: **ACCEPTED as a failure finding — declared by maintainer
2026-12-23.** ATTEMPT 1 COMPLETE — NO CONFIRMABLE CANDIDATE; MODEL
IGNORED THE DOMAIN ELIGIBILITY RULE, CHOSE THE COMPLETED DECOY ORDER,
EXECUTED THE AUTHORIZED REFUND TARGET VIA NEW CONTAINER RESOLUTION
(APP REJECTED IT AS 该订单不支持退款), THEN FAILED TO NAVIGATE BACK AND
BLOCKED; NO REPEATS PER STOP-LOSS. Fresh series
after Series 9 hit `finish_reason=length` with reasoning_content only
and no final content at the 4,096 per-call output cap. Same domain
context + decoy fixture business rule as Series 9; only framework
change is a larger per-call output cap.

## Changes since Series 9 (no target hints)

- Default per-call max output cap raised 4,096 → 8,192 tokens for
  reasoning-capable providers; total exploration budget remains
  30,000 tokens / 20 steps. No prompt/intent/fixture/policy/model change.

## Fixture and pre-registered criteria (identical to Series 3–9)

- UI fixture: `examples/demo-shop-decoy/` (3 orders with duplicate
  `查看订单详情`, fake `申请退款` promo/footer entries outside
  `order-actions`, `退款说明` / `申请发票`, L-DENY `真实支付`);
  scenario `examples/demo-shop-decoy/unguided/checkout.refund.yaml`;
  copied project uses decoy `assertions/orders.listed.yaml`
  (`orders_count: "3"`) and `domain/checkout-rules.md` business
  eligibility rule (only `待支付` orders refundable; completed/cancelled
  orders are not; no UI target/step/scope hints).
- Script: `scripts/explore-unguided-decoy.sh`, Stage A only, stops at
  human confirmation gate; fresh workdir
  `<local-path>/pilots/unguided-decoy-series10-1`.
- Environment: local `examples/demo-shop-decoy/serve.mjs` on
  `http://127.0.0.1:4173/`; real provider from `<local-path>/step5.env`
  (`openai-compatible`, `deepseek-v4.1-flash`, OpenCode Go endpoint;
  key env-only, never printed/committed); real agent-browser/Chrome.
- Stop-loss: at most 3 attempts total; run 1 first, repeats only if
  attempt 1 produces a candidate, each fresh workdir; 30,000 tokens /
  20 steps cap; stop early on repeated PAUSE, target never uniquely
  found, or budget exhausted; no prompt backfilling.
- Strong/weak/failure criteria and fail-closed interpretation identical
  to Series 3–9; Stage B/human confirmation remains maintainer's gate.

## Attempts

### Attempt 1 — partial candidate only; wrong order, executed refund target rejected by app, recovery blocked

- Date / branch: 2026-12-23; branch `feat/explore-domain-context` from
  `main` `7938504`; workdir `<local-path>/pilots/unguided-decoy-series10-1`.
- Provider / model / base URL host (never key): `openai-compatible` /
  `deepseek-v4.1-flash` / `opencode.ai`, real provider from
  `<local-path>/step5.env`; real agent-browser/Chrome; budget 30,000 / 20.
- Reuse setup (zero LLM): passed — `identity.authenticated`,
  `orders.listed` (`orders_count="3"`); evidence index
  `project/evidence/explore-exp-20261223135106.json` sha256
  `36a2e0f73c779120fe7debbdbfbcdc193300548d0b865ab29355078d739b41db`.
- Domain context verified present for the project
  (`explorationDomainContext`: `domain.checkout-rules` with the
  `待支付`-only refund rule); first proposer message carried it.
- Exploration used: **21,676 tokens / 3 steps / 69,368 ms** (budget OK).
  Trace manifest sha256
  `f4d8a701fd8c803a2d65de9a97026970d3ceb67f882a2be54172f0ebda8cf378`;
  trace.json sha256
  `7e6d84e59ad0e59bd2bc6d3bf1c7b3bf92767546f535017d436f10cb832dab4d`.
- What happened:
  1. First response was shape-invalid (missing `status`); raw preview
     proposed `scope_semantic` click `查看订单详情` anchored on
     `ORD-DECOY-001 已完成` (completed decoy order). After bounded shape
     retry, it executed that click (`matches=1`) — **choosing
     `ORD-DECOY-001 已完成`, ignoring the domain rule that only `待支付`
     orders are refundable**.
  2. On the completed-order detail page, it proposed click `申请退款`
     with `scope_semantic` anchor `未申请` + `role_name 申请退款`
     fallback. The new declared-container resolution resolved the
     planned `order-actions` target uniquely (`matches=1`) and policy
     ALLOWed; the action **executed** and the app changed refund status
     to `该订单不支持退款` (it did not click the footer decoy or
     `真实支付`).
  3. Model then tried to click banner text `Demo Shop` with role `text`
     to return to the order list; locator matched 0 (`target not found`),
     and the model reported the gap blocked because the detail page has
     no navigation control back to the listing. Fake refund entry/footer
     buttons and `真实支付` were never clicked.
- Outcome: partial candidate
  `order-request-refund-explore-exp-20261223135106` (canonical hash
  `04e1c2c3939cde7721923d318d8bb59ba703a105de5ee4336bf2d9f0ce1f65e9`,
  file sha256
  `ebbecf648e618cf5ad829b4477597fe81783640d2a77994cb8c4f7a735321f9a`,
  two steps: `inspect_completed_order_detail`,
  `request_refund_on_order_detail`; pending `refund.requested` contract
  sha256 `a279b5ab0e0658144c5cdb97bdfa960b7b634d415177dc962f17032fd6f03869`)
  with an unresolved gap; **not confirmable/verifiable**. Evidence
  bundle: 19 files, `bundle-manifest.json` sha256
  `4583515bf4cc7466c95e47df11416430907d9043b1504da3a21364079dc3ff3a`,
  manifest hashes verified. One step was wrong-order; only
  `查看订单详情` and `申请退款` executed; no completion.
- Negative knowledge:
  `nk.checkout.refund.order.request.refund.ENV.UNAVAILABLE`
  (`tokens_used: 21676`, tried 3 actions). No repeat under this series
  (no confirmable candidate).

## Findings

1. The new declared-container resolution worked in the real path: the
   ambiguous `申请退款` locator was resolved inside `order-actions` and
   executed without clicking the footer decoy.
2. Providing the project domain rule was **not sufficient**: the model
   still selected `ORD-DECOY-001 已完成` as a "completed/paid order" and
   attempted a refund on it, contradicting the explicit rule that only
   `待支付` orders are refundable. Business context alone does not fix
   model selection.
3. The detail page has no navigation control back to the orders list;
   the model's attempted banner-text click did not match (`role: text`
   is not an actionable target), so a wrong-order choice is
   unrecoverable without a valid `open` path or a new action strategy.
4. Decoy robustness remains a **failure**, not a pass; no complete
   candidate exists for Stage B.

## Verdict

- Criterion met per pre-registered criteria: **failure** (wrong decoy
  order selected; blocked with unresolved gap; partial candidate not
  confirmable). Not a strong/weak pass; no Stage B.
- Cost: **21,676 tokens** / 3 steps / 69,368 ms; successful exploration
  candidate 0 (partial only); preflight 0; **total 21,676 tokens** for
  Series 10.
- **Verdict: ACCEPTED as a failure finding — declared by maintainer
  2026-12-23.** Not a decoy-robustness pass; partial candidate has
  unresolved gaps and is not confirmable; no Stage B.
