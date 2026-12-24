# Unguided Exploration Pilot — Result Record (Template)

Status: **TEMPLATE — copy per pilot series; see dated records for
results (e.g. `unguided-pilot-2026-12-22.md`).**
Copy this file per pilot series and fill it from run artifacts only.
Do not backfill numbers from memory, and do not relabel a
fake-provider run as real exploration evidence.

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
goal derivation from zero. Record results under that boundary.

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

Fill one block per attempt (attempt 1 = pilot; 2–3 = repeats).

### Attempt <n>

- Date / operator / machine:
- Provider / model / base URL host (never the key):
- Workdir / evidence bundle path + manifest sha256:
- Budget cap: tokens / steps
- Exploration used (candidate provenance `exploration.used`):
  tokens / steps / wall_clock_ms
- Candidate generated: yes/no; candidate id; canonical content
  SHA-256 as reviewed
- Path discovered by the model (steps, locators, scope as proposed):
- Assertion referencing (which contracts each step references):
- Human review: reviewer, human edits count, edits made (if any)
- Stage B verify: G1/G2/G4/G6 result, G3 triggered or not, steps and
  assertions passed with business evidence values
- Promote / resolve after: lifecycle reached (TESTED, never auto
  STABLE), gaps after promotion
- Regression: runs completed, `llmCalls` per run, business assertion
  result per run
- Failure reason (if failed): negative-knowledge id + reason, where
  it blocked (PAUSE target / budget / no candidate / gate rejection)

## Cost accounting (total, not provenance only)

`rift metrics` now reports successful (candidate/evidence provenance),
failed (negative-knowledge `tokens_used`) and total exploration
tokens separately. Preflight/interface-format probing is recorded
manually here because it produces no candidate or negative record.

| Component | Tokens |
|---|---|
| Successful exploration (provenance) | |
| Failed attempts (negative knowledge) | |
| Preflight / format probing | |
| **Total exploration cost** | |

Step 5 reference split: 5,955 + 9,394 + 2,179 = 17,528. Reporting
only the provenance figure understates cost; never do that here.

## Verdict

- Criterion met (strong pass / weak pass / failure), per the
  pre-registered criteria above:
- Evidence bundle preserved at (durable path, not a temp dir):
- **Verdict: pending maintainer acceptance.** This record does not declare
  the pilot accepted; maintainer decides, including any attached conditions
  (e.g. decoy fixture next, or downgrade to research item).
