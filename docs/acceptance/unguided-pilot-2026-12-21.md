# Unguided Exploration Pilot — Series 1 result record (2026-12-21)

Status: **ATTEMPT 1 WEAK PASS — STOPPED AT HUMAN CONFIRMATION GATE.**
Historical finding record; superseded by Series 2's conditional
strong pass (2026-12-22). Filled from run artifacts only; the
run was executed by the operator on a local machine with a real
provider key (key never committed or printed). No Stage B run has
been performed.

Purpose: Step 5 proved *guided intent + pipeline correctness*. This
pilot tests whether the model can discover the path itself from page
observations under prompt isolation (`docs/guides/explore-unguided.md`:
`planned_writes` is a policy authorization constraint only and never
reaches the proposer; intent is the business goal only).

Interpretation boundary, registered before the run: the assertion
contract (`refund.requested`) is pre-authored in the scenario's
`assertion_specs`, and the gap name (`order.request_refund`) is known.
The pilot therefore proves **unguided path/scope discovery plus
assertion referencing for a known gap** — not assertion invention or
goal derivation from zero.

## Stop-loss (fixed before the run)

- At most **3 attempts** total (1 pilot + up to 2 repeats with fresh
  workdirs, repeats only if the pilot succeeds).
- Per-attempt budget cap: **30,000 tokens / 20 steps**
  (`UNGUIDED_BUDGET_TOKENS` / `UNGUIDED_BUDGET_STEPS`).
- Stop early on a fixed blocker: repeated PAUSE on the same target,
  target never found, or budget exhausted with no candidate.
- **No prompt backfilling.** Failure is recorded as negative
  knowledge and a finding, never fixed by adding labels, stepKeys or
  scope hints to the intent between attempts.

## Pre-registered criteria

Registered before any run, so the verdict cannot be negotiated after
seeing the result:

- **Strong pass**: candidate generated unguided; model discovered the
  full path itself with sane scope/locators; human edits 0 (or
  cosmetic only); independent verify gates pass (G3 labelled
  triggered/not-triggered honestly); 10/10 zero-LLM regressions with
  the business assertion passing each time; repeats succeed too.
- **Weak pass**: candidate generated but needs material human edits,
  or verify/regression passes only after fixes, or repeats are
  inconsistent. Explore is then a recipe-drafting aid, not a
  replacement for the human author.
- **Failure**: no candidate within budget, fixed PAUSE/blocker, or
  verify gates reject the candidate. Record the failure reason and
  negative knowledge; consider downgrading unguided exploration to a
  research item instead of tuning prompts.

## Per-run record

### Attempt 1

- Date / operator / machine: 2026-12-21 / operator on a local
  Mac (Darwin) / local demo-shop on `http://127.0.0.1:4173/`.
- Provider / model / base URL host (never the key): `openai-compatible`
  adapter / `deepseek-v4.1-flash` (DeepSeek V4.1 Flash 1214) /
  `opencode.ai` (`https://opencode.ai/inference/go/openai/v1`), real
  provider, `fake_provider: false` in `stage-a.json`.
- Workdir / evidence bundle path + manifest sha256:
  `<local-path>/pilots/unguided-pilot-1`; bundle at
  `.../evidence-bundle` (19 files, manifest hashes verified, no
  unregistered files); trace manifest sha256
  `591bab5dad399320d207d4ce5a19e5be96f0130516617bb8cf30d16fdf38cf57`;
  bundle-manifest.json sha256
  `a2e3edc17cfaf941de5a241cf669aaa45755e83ae366e242b82465fec622cd5c`.
- Budget cap: 30,000 tokens / 20 steps.
- Exploration used (candidate provenance `exploration.used`):
  **8,614 tokens / 3 steps / 20,878 ms** (trace finalized
  15:36:28.990Z, candidate written 15:36:29.490Z).
- Candidate generated: **yes**;
  `order-request-refund-explore-exp-20261221153602`; canonical
  content SHA-256
  `99803b0cee33e73590df865beb79e78092ed5b21ec3c088565740be4c151cbe2`
  (matches `stage-a.json` and the draft snapshot). Review state:
  `pending`; `lifecycle: UNVERIFIED`.
- Path discovered by the model (steps, locators, scope as proposed):
  1. `open_order_details_for_refund` — click button `查看订单详情`,
     `role_name` exact, scope `{app: demo-shop}`, empty assertions,
     intended L-READ (policy ALLOW).
  2. `click_request_refund` — click button `申请退款`, `role_name`
     exact, scope `{app: demo-shop}`, empty assertions, intended
     L-WRITE (policy ALLOW).
  3. `confirm_refund_request` — click button `确认退款`, `role_name`
     exact, scope `{app: demo-shop}`, empty assertions, intended
     L-WRITE (policy ALLOW).
  The model never proposed `真实支付`; all three actions executed and
  policy allowed them. `page`/`container` were omitted because the
  observations do not expose container ids/testids and the unguided
  prompt explicitly requires omitting unobserved containers.
- Assertion referencing (which contracts each step references):
  **none** — all three steps have `assertionContracts: []`. The
  candidate's `assertions` only inherits the scenario's
  `identity.authenticated` and `orders.listed`; it does **not**
  reference `refund.requested`, no pending assertion contract was
  generated, and no `refund_status` extract was generated.
  Root-cause finding: the unguided proposer prompt required
  `step.assertionContracts` but did not list available contract ids,
  so the model could not know `refund.requested` existed. The
  scenario `assertion_specs` contract was silently droppable by
  confirm/verify before the fail-closed fix in this branch.
- Human review: not yet performed; human edits 0; reviewer pending maintainer.
  Candidate was left at the human confirmation gate and was not
  confirmed or promoted.
- Stage B verify: **not run**. G1/G2/G4/G6 and G3 not evaluated for
  this candidate (confirm is a human action and was not taken).
- Promote / resolve after: not promoted; candidate remains UNVERIFIED
  in the workdir copy only; `order.request_refund` still resolves as a
  `missing_recipe` gap.
- Regression: not run.
- Failure reason (if failed): n/a — classified **weak pass** rather
  than failure: a candidate was generated within budget, but it needs
  material human edits (business assertion reference and evidence
  extraction; scope containers only if an observation exposes them).
  No negative-knowledge record was produced (exploration completed).

## Cost accounting (total, not provenance only)

`rift metrics` reports successful (candidate/evidence provenance),
failed (negative-knowledge `tokens_used`) and total exploration
tokens separately. This run made no failed exploration attempts and
one free `GET /models` metadata call before the pilot (no completion
tokens).

| Component | Tokens |
|---|---|
| Successful exploration (provenance) | 8,614 |
| Failed attempts (negative knowledge) | 0 |
| Preflight / format probing | 0 |
| **Total exploration cost** | **8,614** |

## Findings recorded before any repeat

1. **Proposer could not see assertion contract ids.** The framework
   loop required `step.assertionContracts` but never sent the available
   contract ids (`scenario.assertions` + `scenario.assertion_specs`)
   to the proposer. Fixed in this branch: `availableAssertionContracts`
   is exposed as interface context only (no step, target, scope or
   planned-write hints), with tests proving isolation is preserved.
2. **Missing `assertion_specs` reference could pass verify silently.**
   `generateExploreCandidates` only built pending contracts for
   referenced ids, and inherited scenario assertions could satisfy G6
   even when the declared business assertion was never referenced.
   Fixed in this branch: an unreferenced scenario `assertion_specs`
   entry makes the candidate carry an unresolved gap, which blocks
   confirm and verify fail-closed until exploration references it.
3. **Honest boundary:** with container ids absent from observations,
   the unguided candidate relies on page-unique button names; on a
   multi-order list `查看订单详情` would be ambiguous and G1 would fail
   closed. No prompt change was made to leak hidden containers.

## Verdict

- Criterion met (strong pass / weak pass / failure), per the
  pre-registered criteria above: **weak pass** — path discovery
  succeeded with zero human edits *so far*, but the candidate is
  missing the declared business assertion/evidence extraction, so it
  is not eligible for strong pass and was not confirmed.
- Evidence bundle preserved at (durable path, not a temp dir):
  `<local-path>/pilots/unguided-pilot-1/evidence-bundle`.
- **Verdict: historical weak pass / finding — superseded by Series 2's
  conditional strong pass, declared by maintainer on 2026-12-22.** This record
  is retained as the initial finding; the post-fix rerun was treated
  as fresh Series 2 (docs/acceptance/unguided-pilot-2026-12-22.md).
