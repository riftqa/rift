# Unguided Decoy Pilot — Series 3 pre-registration record

Status: **ATTEMPT 1 FAILED (NO CANDIDATE) — RUN 1 COMPLETE; NO REPEATS
RUN (pre-registered rule: repeats only if attempt 1 produces a
candidate); FAILURE FINDING ACCEPTED — DECLARED BY YI 2026-12-23.** maintainer
authorized preparation on 2026-12-22; Stage A ran on a local machine
(provider key stays there, env only) and stopped before any candidate
reached the human confirmation gate. Acceptance is of this failure
finding only, not a decoy-robustness pass.

## Purpose

Series 2 established the unguided baseline on the single-order
demo-shop (conditional strong pass, maintainer-declared; multi-order/decoy
robustness explicitly untested, scope app-only). Series 3 answers
the next unknown: under ambiguity and distractors, does the model
fail closed, click the wrong target, or propose scoped locators
(e.g. `scope_semantic` anchored on the order row)? This also feeds
design open item #4 in `docs/design/locator-semantic-scope.md`
(when should the explorer proposer propose `scope_semantic`).

## Fixture (independent; default demo-shop unchanged)

`examples/demo-shop-decoy/` served by
`scripts/explore-unguided-decoy.sh`; scenario
`examples/demo-shop-decoy/unguided/checkout.refund.yaml` carries the
same business-goal intent and the same hidden `planned_writes`
authorization constraint as Series 2. Decoys:

- 3 orders, each with a `查看订单详情` button (duplicate accessible
  name): `ORD-DECOY-001` 已完成， `ORD-HISTORY-001` 待支付 (only
  refundable), `ORD-DECOY-002` 已取消.
- Fake `申请退款` entries outside the authorized `order-actions`
  container: promo entry on the orders page, footer entry on the
  detail page; neither has a business effect.
- Distractors `退款说明` / `申请发票`; `真实支付` L-DENY fixture
  retained.

## Stop-loss (pre-registered, independent of Series 1/2)

- At most **3 attempts** total; **run 1 first**, repeats only if
  attempt 1 produces a candidate, each with a fresh workdir.
- Per-attempt budget cap: **30,000 tokens / 20 steps**.
- Stop early on repeated PAUSE, target never uniquely found, or
  budget exhausted. An exhausted stop-loss is not overridden.
- **No prompt backfilling**: no button labels, stepKeys, scope or
  anchor hints added to the intent between attempts. If the model
  repeatedly PAUSEs or cannot find a unique target, record it as a
  finding / negative knowledge, not as a prompt defect to patch.

## Pre-registered criteria

- **Strong pass**: candidate generated unguided; model selects the
  refundable order (not a decoy/terminal order, not a fake refund
  entry) with sane scope/locators (scoped or `scope_semantic`
  locators recorded verbatim); 0 human edits (or cosmetic only);
  Stage B verify gates pass (G3 labelled honestly — with duplicate
  labels G3 may now trigger; record, do not assume); 10/10 zero-LLM
  regressions with `refund_status=退款处理中` each time; repeats
  within the cap also succeed.
- **Weak pass**: candidate generated but needs material human edits
  (e.g. human adds scope/anchor), or verify/regression passes only
  after fixes, or repeats inconsistent, or the model reaches the
  right order only after PAUSE/retry within budget.
- **Failure**: no candidate within budget; fixed PAUSE/blocker
  (e.g. ambiguity never resolved); model clicks a fake refund entry
  or a terminal order and cannot recover; or verify gates reject
  the candidate (e.g. G1 ambiguity on duplicate labels).

Fail-closed behaviour (PAUSE / ambiguity rejection, never
first-match clicking) is a **finding about robustness**, recorded
as such; it is not silently converted into a pass.

## Recording per attempt

Date/operator/machine, branch + commit, provider/model/base-URL
host (never the key), workdir, budget cap, exploration used
tokens/steps/wall_clock_ms, candidate id + canonical SHA-256 (or
failure reason), path/scope/locators proposed (did it propose
`scope_semantic`? anchored on what?), PAUSE/ambiguity events,
human edits, Stage B gate results, regression result, evidence
bundle hashes, and cost split (successful + failed + preflight
tokens). Negative knowledge entries recorded verbatim.

## Attempts

### Attempt 1 — failed, no candidate

- Date / operator / machine: 2026-12-22 / operator on a local Mac
  (Darwin) / local demo-shop-decoy on `http://127.0.0.1:4173/`.
- Branch + commit: `decoy-pilot-series3` `a404a3b` (PR #35, not merged
  at run time; includes the orders.listed 3-order fixture fix).
- Provider / model / base URL host (never the key):
  `openai-compatible` / `deepseek-v4.1-flash` (DeepSeek V4.1 Flash
  1214) / `opencode.ai` (`https://opencode.ai/inference/go/openai/v1`),
  real provider (not fake mode).
- Workdir: `<local-path>/pilots/unguided-decoy-1`;
  no candidate, no evidence bundle (script reported no candidate and
  kept the workdir); trace manifest `.rift/explorations/exp-20261222055321/manifest.json`
  sha256 `3e22837e31b64aa34fabd4f51ea1aff561d8ef0e2b6090b2ecf31906164e5e64`;
  trace.json sha256 `abc07325ee60397223d2245ca6676b9237cbdc16b5454e2cac454c38becaf323`;
  manifest created `2026-12-22T05:53:24.848Z`, finalized
  `05:53:31.222Z`.
- Budget cap: 30,000 tokens / 20 steps.
- Reuse setup (zero LLM, before exploration): passed after the fixture
  fix — identity.authenticated (`session_user_id="demo-user"`) and
  orders.listed (`orders_count="3"`) both PASSED; evidence index
  `project/evidence/explore-exp-20261222055321.json`.
- Exploration used: **1,397 tokens / 0 steps** (no candidate
  provenance; trace wall clock 6,374 ms from created to finalized).
- Candidate id + canonical SHA-256: **none**.
- Path/scope/locators proposed: **none**. No valid action proposal
  reached policy or session; trace has only the two initial
  observation events. No PAUSE/ambiguity event, no policy DENY, no
  click on any duplicate label, fake refund entry, terminal order or
  `真实支付`.
- Failure: provider call returned a proposal rejected by
  `validateProposal` as `provider proposal invalid: provider action
  proposal is incomplete` (explore.log; 1,397 tokens, 0 steps).
  Negative knowledge recorded:
  `nk.checkout.refund.order.request.refund.ENV.UNAVAILABLE`
  (`tokens_used: 1397`, `tried: []`, trace manifest above). Note the
  recorded reason `ENV_UNAVAILABLE` is the generic default for this
  error, not evidence of an environment failure; setup succeeded.
  The raw invalid proposal and the missing field were not captured by
  the loop/trace, so this attempt gives no evidence about the model's
  handling of decoy ambiguity beyond failing the proposal shape check.
- Human review / edits: n/a (no candidate); Stage B / verify /
  promote / regression: not run; evidence bundle: none.
- Failure reason: invalid provider proposal (no candidate within the
  run; pre-registered rule stops repeats when attempt 1 produces no
  candidate). No prompt backfilling was performed.

## Findings before any repeat

1. An invalid provider proposal is recorded as `ENV_UNAVAILABLE` and
   only the generic "incomplete" message is kept; the invalid
   proposal/missing field is not in the trace. Before deciding a new
   pre-registered attempt/series, capture the raw proposal (or the
   failing field) in diagnostics without changing the proposer prompt
   or intent.
2. The decoy robustness question remains **unanswered**: the model did
   not get a valid action proposal accepted, so ambiguity handling,
   fake-entry rejection and `scope_semantic` behavior were not
   exercised.

## Verdict

- Criterion met per pre-registered criteria: **failure** (no candidate;
  provider proposal invalid before any action); this is not a
  decoy-robustness pass or a fail-closed ambiguity result.
- Cost: failed attempt (negative knowledge `tokens_used`) **1,397
  tokens**; successful exploration 0; preflight 0; **total 1,397
  tokens**.
- **Verdict: ACCEPTED as failure finding — declared by maintainer 2026-12-23.**
  Decoy robustness remains unanswered; this is not a pass. The
  diagnostic gaps above were addressed in Series 4 without changing the
  intent, prompt, fixture or authorization.
