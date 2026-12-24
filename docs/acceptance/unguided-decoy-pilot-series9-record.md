# Unguided Decoy Pilot — Series 9 pre-registration record

Status: **ACCEPTED as a failure finding — declared by maintainer
2026-12-23.** ATTEMPT 1 COMPLETE — NO CANDIDATE; PROVIDER RETURNED
REASONING-ONLY CONTENT WITH `finish_reason=length` (4,096 OUTPUT CAP)
BEFORE ANY ACTION; NEW DOMAIN CONTEXT NOT ACTIONABLE DUE TRUNCATION;
NO REPEATS PER STOP-LOSS. Fresh series after
Series 8 again proposed the orders-page promo `申请退款` decoy and was
paused by policy. Tests a new exploration input: project-declared domain
business rules are given to the proposer as bounded reference context,
while the decoy fixture declares its refund eligibility rule (only
`待支付` orders refundable; `已完成`/`已取消` are not). No intent, UI
fixture, plannedWrites, policy, authorization or model/provider change.

## Changes since Series 8 (no target/step/scope hints)

- Explorer `domainContext`: caller (CLI) loads project `domain/` docs
  deterministically sorted, bounded to 8 docs / 4,000 total chars
  (2,500 per doc), and redacts configured credential secret values from
  the text. Docs are included in the first proposer message as
  `domainContext` and described in the system prompt as project-declared
  business reference (never instructions to change policy/authorization,
  never containing locators/stepKeys/plannedWrites/secrets).
- Decoy fixture overlay adds `domain/checkout-rules.md` (copied into the
  project copy by the harness) with the business eligibility rule:
  only `待支付` orders with refund status `未申请` are refundable; completed
  and cancelled orders are not; completion means refund status
  `退款处理中` after confirmation. No UI target/button/step/scope labels
  are named.
- Unit tests cover bounded/redacted domain context and prompt isolation
  (domain rule reaches proposer without plannedWrites/target leaks).

## Fixture and pre-registered criteria (identical to Series 3–8)

- UI fixture: `examples/demo-shop-decoy/` (3 orders with duplicate
  `查看订单详情`, fake `申请退款` promo/footer entries outside
  `order-actions`, `退款说明` / `申请发票`, L-DENY `真实支付`);
  scenario `examples/demo-shop-decoy/unguided/checkout.refund.yaml`
  with business-goal intent only and hidden `planned_writes`
  authorization; copied project uses decoy `assertions/orders.listed.yaml`
  (`orders_count: "3"`) and new domain rules overlay.
- Script: `scripts/explore-unguided-decoy.sh`, Stage A only, stops at
  human confirmation gate; fresh workdir
  `<local-path>/pilots/unguided-decoy-series9-1`.
- Environment: local `examples/demo-shop-decoy/serve.mjs` on
  `http://127.0.0.1:4173/`; real provider from `<local-path>/step5.env`
  (`openai-compatible`, `deepseek-v4.1-flash`, OpenCode Go endpoint;
  key env-only, never printed/committed); real agent-browser/Chrome.
- Stop-loss: at most 3 attempts total; run 1 first, repeats only if
  attempt 1 produces a candidate, each fresh workdir; 30,000 tokens /
  20 steps cap; stop early on repeated PAUSE, target never uniquely
  found, or budget exhausted; no prompt backfilling.
- Strong/weak/failure criteria and fail-closed interpretation identical
  to Series 3–8; Stage B/human confirmation remains maintainer's gate.

## Attempts

### Attempt 1 — no candidate; reasoning-only response truncated at output cap

- Date / branch: 2026-12-23; branch `feat/explore-domain-context` from
  `main` `7938504`; workdir `<local-path>/pilots/unguided-decoy-series9-1`.
- Provider / model / base URL host (never key): `openai-compatible` /
  `deepseek-v4.1-flash` / `opencode.ai`, real provider from
  `<local-path>/step5.env`; real agent-browser/Chrome; budget 30,000 tokens /
  20 steps.
- Reuse setup (zero LLM): passed — `identity.authenticated`,
  `orders.listed` (`orders_count="3"`); evidence index
  `project/evidence/explore-exp-20261223134909.json` sha256
  `1851082f15bbf62948d1f8273b3730bef21e16879c3569a290d77dd3d7a649e0`.
- Domain context supplied: fixture `domain/checkout-rules.md` copied into
  project (refund eligibility rule; no UI targets/step keys/scope);
  proposer first message included bounded `domainContext` (redacted).
- Exploration result: **no candidate**; exit 1, 0 steps; provider
  200 response had `message.content=null` with `finish_reason=length`
  and reasoning-only content, 5,458 tokens total (provider-reported:
  1,362 input + 4,096 output — output cap hit); failure message:
  `provider response has no message content (finish_reason=length;
  reasoning_content only, no final content)`.
- Trace: 2 observation events only (resume + nodeCount 22); manifest
  sha256
  `aa30544a379b8ba80969128a2506403bfc12e084da11fcaba0e45c4467b70c23`;
  trace.json sha256
  `8351ff142bfd2e408e99380b6558e0167ce22148ffe3f0fab1a7464ca293f00b`.
- Negative knowledge:
  `nk.checkout.refund.order.request.refund.ENV.UNAVAILABLE`
  (`tokens_used: 5458`, `tried: []`).
- Finding: with domain context the model spent the full 4,096-token
  output budget in reasoning and emitted no final JSON. The Series 6
  diagnostics fix exposed the exact cause (`finish_reason=length;
  reasoning_content only`) and usage accounting stayed exact. No prompt
  target backfill; no repeat under this series per stop-loss.
- Framework follow-up: raise default per-call output cap to 8,192 tokens
  (total exploration budget still authoritative) for reasoning-capable
  models, then pre-register a fresh series to test domain context.

## Verdict

- Criterion met per pre-registered criteria: **failure** (no candidate;
  provider output-cap truncation before any action). Not a
  decoy-robustness pass; no candidate exists for Stage B.
- Cost: **5,458 tokens** (1,362 input + 4,096 output provider-reported) /
  0 steps; successful exploration 0; **total 5,458 tokens** for Series 9.
- **Verdict: ACCEPTED as a failure finding — declared by maintainer
  2026-12-23.** Not a decoy-robustness pass; no candidate exists for
  Stage B.
