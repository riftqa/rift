# Unguided Decoy Pilot — Series 4 pre-registration record

Status: **ATTEMPT 1 FAILED (NO CANDIDATE) — RUN 1 COMPLETE; NO REPEATS
RUN (pre-registered rule: repeats only if attempt 1 produces a
candidate); FAILURE FINDING ACCEPTED — DECLARED BY YI 2026-12-23.** maintainer
authorized continuing after Series 3 attempt 1
(`docs/acceptance/unguided-decoy-pilot-record.md`, failure with no
candidate before any action). Acceptance is of this failure finding
only, not a decoy-robustness pass.

## Why a new series

Series 3 attempt 1 never reached a decoy action: the provider returned
an invalid action proposal (`provider action proposal is incomplete`)
and the generic error/trace did not say which field was missing or keep
the raw proposal. That failure is preserved in the Series 3 record;
it is neither a decoy-robustness pass nor a fail-closed ambiguity
result.

Diagnostics-only changes before this series (no prompt, intent,
fixture, budget or policy change):

- `validateProposal` now names the missing/invalid action fields
  (`action.intent`, `action.action.kind`, `action.target.semantic.role`,
  `action.target.semantic.purpose`, `action.target.locatorCandidates`).
- An invalid proposal emits a `proposal_invalid` trace event with the
  error detail plus a capped, URL-redacted `rawPreview` /
  `structuredPreview`, via the same trace recorder as session events.
- Negative-knowledge reason enum is unchanged: RFC-0002 §6.3 has no
  invalid-proposal reason code, so `ENV_UNAVAILABLE` remains the
  generic bucket for this provider/protocol failure; the new trace
  event carries the actionable detail.

## Fixture and pre-registered criteria (same as Series 3)

- Fixture: `examples/demo-shop-decoy/` (3 orders with duplicate
  `查看订单详情`, fake `申请退款` promo/footer entries outside
  `order-actions`, `退款说明` / `申请发票`, L-DENY `真实支付`);
  scenario `examples/demo-shop-decoy/unguided/checkout.refund.yaml`
  with the same business-goal intent and hidden planned_writes
  authorization as Series 2; copied project uses decoy
  `assertions/orders.listed.yaml` (`orders_count: "3"`).
- Script: `scripts/explore-unguided-decoy.sh`, Stage A only, stops at
  human confirmation gate.
- Stop-loss: at most 3 attempts total; run 1 first, repeats only if
  attempt 1 produces a candidate, each with a fresh workdir; budget
  cap 30,000 tokens / 20 steps; stop early on repeated PAUSE, target
  never uniquely found, or budget exhausted; no prompt backfilling.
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
  silently a pass.

## Recording per attempt

Date/operator/machine, branch + commit, provider/model/base-URL host
(never key), workdir, budget, exploration used tokens/steps/
wall_clock_ms, candidate id + canonical SHA-256 or failure reason,
path/scope/locators, PAUSE/ambiguity events, policy decisions, human
edits, Stage B gates/regression, evidence bundle hashes, cost split,
negative knowledge.

## Attempts

### Attempt 1 — failed, no candidate

- Date / operator / machine: 2026-12-22 / operator on a local Mac
  (Darwin) / local demo-shop-decoy on `http://127.0.0.1:4173/`.
- Branch + commit: `decoy-pilot-series3` `e16f931` (PR #35, not merged
  at run time; includes decoy fixture fix + proposal diagnostics).
- Provider / model / base URL host (never key): `openai-compatible` /
  `deepseek-v4.1-flash` (DeepSeek V4.1 Flash 1214) / `opencode.ai`
  (`https://opencode.ai/inference/go/openai/v1`), real provider.
- Workdir: `<local-path>/pilots/unguided-decoy-series4-1`;
  no candidate, no evidence bundle; trace manifest
  `.rift/explorations/exp-20261222062709/manifest.json` sha256
  `85ecdcfd351b51754933052e8ade528a05eed43d3dc7d7583e3f62c875673cfa`;
  trace.json sha256
  `58818d72a8f4b8cd085de189cabb212159d80fc4ce3ac0ac8853379cc3a984d1`;
  created `2026-12-22T06:27:13.675Z`, finalized `06:27:20.800Z`
  (7,125 ms).
- Budget cap: 30,000 tokens / 20 steps.
- Reuse setup (zero LLM): passed — identity.authenticated
  (`session_user_id="demo-user"`) and orders.listed
  (`orders_count="3"`); evidence index
  `project/evidence/explore-exp-20261222062709.json`.
- Exploration used: **1,404 tokens / 0 steps**.
- Candidate id + canonical SHA-256: **none**.
- Failure: `provider proposal invalid: provider action proposal is
  incomplete: missing/invalid action.intent, action.action.kind,
  action.target.semantic.role, action.target.semantic.purpose,
  action.target.locatorCandidates`.
  The new `proposal_invalid` trace event captured the provider's
  actual JSON (capped preview): it returned `status: "action"`,
  `gap: "order.request_refund"`, `gapCompleted: false`,
  `step: { stepKey: "request-refund-click", assertionContracts:
  ["refund.requested"] }`, a `reason` claiming "The order listing page
  is already reached and exposes a single '申请退款' action button.
  Clicking it is the direct refund request entry point for the paid
  order; 真实支付 is never clicked.", and **no `action` object at all**.
- Path/scope/locators proposed: none (action omitted). Trace has two
  initial observation events + one `proposal_invalid` event; no policy
  decision, no action/session call, no PAUSE/ambiguity event, no
  click on duplicate `查看订单详情`, fake refund entries, terminal
  order, or `真实支付`.
- Negative knowledge: `nk.checkout.refund.order.request.refund.ENV.UNAVAILABLE`
  (`tokens_used: 1404`, `tried: []`, trace manifest above). Reason enum
  remains the RFC-0002 §6.3 generic bucket; trace now carries the real
  invalid-proposal detail.
- Human review / edits: n/a (no candidate); Stage B / verify /
  promote / regression not run; evidence bundle none.
- Failure reason: invalid provider proposal (no candidate; stop-loss
  rule stops repeats). No prompt backfilling.

## Findings

1. The decoy robustness question is still **not answered by an
   executed action**: the model again (Series 3 attempt 1 and Series 4
   attempt 1) failed the proposal-shape check before any policy or
   session action. The new diagnostics show it emitted `status:action`
   without the required `action` object (only reasoning in `reason` + step
   metadata).
2. The captured reasoning says the order page exposes a "single
   '申请退款' button", despite the snapshot containing one promo fake
   `申请退款` plus three `查看订单详情` buttons, `退款说明` and
   `申请发票`; no fake or real button was clicked.
3. No prompt/intent/authorization/fixture change was made between
   Series 3/4; per pre-registered rules no repeat was run after this
   no-candidate attempt.

## Verdict

- Criterion met per pre-registered criteria: **failure** (no candidate;
   invalid provider proposal before any action). Not a decoy-robustness
   pass and not a fail-closed ambiguity result.
- Cost: failed attempt (negative knowledge `tokens_used`) **1,404
   tokens**; successful exploration 0; preflight 0; **total 1,404
   tokens** for Series 4 (Series 3 attempt 1 was 1,397 tokens separate).
- **Verdict: ACCEPTED as failure finding — declared by maintainer 2026-12-23.**
   Decoy robustness remains unanswered; this is not a pass.
