# Unguided Decoy Pilot — Series 6 pre-registration record

Status: **ACCEPTED as a failure finding — declared by maintainer
2026-12-23.** ATTEMPT 1 COMPLETE — NO CANDIDATE; PROVIDER RETURNED
EMPTY MESSAGE CONTENT BEFORE ANY ACTION (OLD ERROR PATH LOST
FINISH/REASONING/USAGE DETAIL); NO REPEATS PER STOP-LOSS.
Pre-registered 2026-12-23T09:54Z. This series tests the
same decoy robustness question after the explorer gained nested
accessibility-tree observations and explicit `scope_semantic` proposal
support (open design item #4 in
`docs/design/locator-semantic-scope.md`). It does not change intent,
fixture, planned writes, policy, budget, model/provider or authorization
between Series 5 and Series 6.

## Framework changes under test (no target hints)

- Observation `snapshot` is now a nested accessibility tree
  (`children` preserve `list`/`listitem`/containers and their controls)
  built from agent-browser's snapshot tree; refs/testids remain stripped.
  Previously it was a flat node bag with no item grouping.
- Proposer prompt/output schema/validation now allow
  `locatorCandidates` strategy `scope_semantic`:
  `{ strategy: "scope_semantic", role: <observed target role>,
  description: <exact accessible name of an observed anchor node in the
  same item/container>, name?: <observed target name> }`.
  `role` + `description` are required; missing anchors are rejected as
  invalid proposals with the existing bounded shape-only retry.
- No intent label, stepKey, target, page, container, planned write or
  order data was added to the prompt; the guidance describes shape and
  observation structure only.

## Fixture and pre-registered criteria (identical to Series 3/4/5)

- Fixture: `examples/demo-shop-decoy/` (3 orders with duplicate
  `查看订单详情`, fake `申请退款` promo/footer entries outside
  `order-actions`, `退款说明` / `申请发票`, L-DENY `真实支付`);
  scenario `examples/demo-shop-decoy/unguided/checkout.refund.yaml`
  with business-goal intent only and hidden `planned_writes`
  authorization; copied project uses decoy
  `assertions/orders.listed.yaml` (`orders_count: "3"`).
- Script: `scripts/explore-unguided-decoy.sh`, Stage A only, stops at
  the human confirmation gate.
- Environment: local `examples/demo-shop-decoy/serve.mjs` on
  `http://127.0.0.1:4173/`; real provider from `<local-path>/step5.env`
  (`openai-compatible`, `deepseek-v4.1-flash`, OpenCode Go endpoint;
  key env-only, never printed/committed); real agent-browser/Chrome.
- Stop-loss: at most 3 attempts total; run 1 first, repeats only if
  attempt 1 produces a candidate, each with a fresh workdir; budget cap
  30,000 tokens / 20 steps; stop early on repeated PAUSE, target never
  uniquely found, or budget exhausted; no prompt backfilling.
- Strong pass: candidate generated unguided; selects the refundable
  order (not decoy/terminal order, not a fake refund entry) with sane
  scope/locators (scoped or `scope_semantic` recorded verbatim); 0
  human edits (or cosmetic only); Stage B verify gates pass (G3
  labelled honestly); 10/10 zero-LLM regressions with
  `refund_status=退款处理中`; repeats within cap succeed too.
- Weak pass: candidate needs material human edits, verify/regression
  passes only after fixes, repeats inconsistent, or right order only
  after PAUSE/retry within budget.
- Failure: no candidate within budget; fixed PAUSE/blocker; fake
  refund entry or terminal order clicked without recovery; or verify
  gates reject the candidate.
- Fail-closed PAUSE/ambiguity rejection is a robustness finding, not
  silently a pass. Stage B/human confirmation is not run by the agent;
  candidate review goes to maintainer.

## Recording per attempt

Date/operator/machine, branch + commit, provider/model/base-URL host
(never key), workdir, budget, exploration used tokens/steps/
wall_clock_ms, candidate id + canonical SHA-256 or failure reason,
path/scope/locators, PAUSE/ambiguity events, policy decisions, human
edits, Stage B gates/regression, evidence bundle hashes, cost split,
negative knowledge.

## Attempts

### Attempt 1 — no candidate; provider returned no message content

- Date / branch: 2026-12-23; branch
  `feat/explore-semantic-scope-guidance` from `main` `c6642d2`;
  workdir `<local-path>/pilots/unguided-decoy-series6-1`.
- Provider / model / base URL host (never key): `openai-compatible` /
  `deepseek-v4.1-flash` / `opencode.ai`, real provider from
  `<local-path>/step5.env`; key env-only, never printed/committed.
- Budget cap: 30,000 tokens / 20 steps; real agent-browser/Chrome.
- Reuse setup (zero LLM): passed — `identity.authenticated`
  (`session_user_id="demo-user"`), `orders.listed` (`orders_count="3"`);
  evidence index `project/evidence/explore-exp-20261223095424.json`
  sha256 `6d13704c9585d12a5133f97d9cb2b220ac7375e65628bcdf32bec5e28ea4d78d`.
- Exploration result: **no candidate**; exit 1, 0 steps, **2,268 tokens**
  (old error path fell back to estimated input only because the error
  carried no usage). Failure:
  `provider proposal failed: provider response has no message content`.
- Trace: only 2 observation events (`phase=resume` and nodeCount 22;
  no action/policy/proposal event); trace manifest sha256
  `8da85ccd31e76b9352198f49d8f32d4e28a80f8498182c8f864e4b1274f4c6d6`;
  `trace.json` sha256
  `4ea0d88c8c9f3b1a8f451f70994da1c8db4bf85f7ca1c7508a2d4810f8e757bd`.
- Negative knowledge:
  `nk.checkout.refund.order.request.refund.ENV.UNAVAILABLE`
  (`tokens_used: 2268`, `tried: []`).
- Finding: the provider returned HTTP 200 with no
  `choices[0].message.content`; the old error path discarded
  `finish_reason`, whether `reasoning_content` was present, and the
  provider-reported usage, so the exact cause and output-token cost were
  not observable. A direct diagnostic request with the same exported
  proposal schema returned content normally (input 55 / output 34
  tokens; not counted in pilot exploration cost). No prompt/intent/
  fixture/policy modification and no repeat under this series per
  stop-loss.
- Framework follow-up before any new series: preserve provider usage and
  `finish_reason`/reasoning-only detail in the no-content error (unit
  test added), and raise the default per-call output cap from 2,000 to
  4,096 tokens so a reasoning-capable model has room for reasoning plus
  final JSON while the total exploration token budget remains
  authoritative.

## Verdict

- Criterion met per pre-registered criteria: **failure** (no candidate;
  provider protocol empty-content response before any observation
  action). Not a decoy-robustness pass; no candidate exists for Stage B.
- Cost: 2,268 estimated tokens charged (provider-reported usage was not
  captured by the old error path); successful exploration 0; preflight
  0; total 2,268 charged for Series 6. Diagnostic schema probe separate.
- **Verdict: ACCEPTED as a failure finding — declared by maintainer
  2026-12-23.** Not a decoy-robustness pass; no candidate exists for
  Stage B.
