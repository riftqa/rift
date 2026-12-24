# Phase 3: Failure Diagnosis & Knowledge Evolution

RFC-0001 §11 + §16 Phase 3. A diagnosis is a **hypothesis with evidence,
confidence and rationale** — never a fact that overwrites run results.
`UNKNOWN` stays visible for human review.

## Commands

```bash
rift diagnose <run-id> [--apply-health] [--project <dir>] [--json]
rift diagnose --clusters [--project <dir>] [--json]
rift repair <run-id> --candidate [--project <dir>]
rift repair --confirm <candidate-id> [--by <name>] [--project <dir>]
rift repair --reject <candidate-id> --reason <text> [--by <name>] [--project <dir>]
rift verify <candidate-id> [--project <dir>]   # now also G3 + G5
rift metrics [--project <dir>]                 # + evolution metrics
```

- `diagnose` loads `evidence/<runId>.json`, classifies each failed
  step/assertion, prints impact (affected scenarios via the dependency
  graph) and persists `evidence/<runId>.diagnosis.json`. It is **read-only
  by default**; `--apply-health` writes §11.3 health changes.
- `repair --candidate` writes a review-required repair candidate under
  `candidates/`. It never overwrites STABLE knowledge and never invents
  a locator: for an ambiguous locator it reuses a scoped variant of the
  same `step_key` from existing knowledge (same capability/platform/
  adapter) when one exists — `scope.container` first, otherwise a
  `scope_semantic` locator candidate plus its semantic text — otherwise
  it records a TODO for human review. For `KNOWLEDGE_STALE` it never
  invents a new locator: human review confirms the current UI target
  and records edits (`human_edits` / `edit_log`) before `verify` G5.
  Real closure pilots: `docs/acceptance/conduit-repair-pilot-record.md`
  (`SCRIPT_BUG`), `docs/acceptance/conduit-knowledge-stale-repair-record.md`
  (`KNOWLEDGE_STALE`).
- `repair --confirm <candidate-id>` is the explicit human/policy review
  transition (RFC §11.4): the candidate must have its immutable draft
  snapshot (`.rift/candidate-drafts/<id>.json`); reviewers may edit recipe
  content first, then confirm computes `edit_log`/`human_edits`, binds the
  canonical content hash, marks `review.status: approved`, and writes a
  Confirmation Record (`.rift/confirmations/<id>.json`). `repair --reject`
  records `rejection_reason` and retains history; an approved candidate
  cannot be silently rejected. Reviewers cannot rewrite scenario/diagnosis
  binding or recipe identity/capability/platform/version.
- `verify` runs G1/G2/G4/G6 as before, plus:
  - **G3 negative verification** (§10.4) when duplicate semantic matches
    exist: the scoped locator must match exactly 1 while duplicates exist
    outside scope (`globalMatches > 1`), proving disambiguation.
  - **G5 fail-to-pass** (§10.6) for repair candidates: the old recipe
    version must reproduce the failure, the candidate must pass, and
    adjacent scenarios (impact set minus the candidate scenario) must not
    regress. If the old version passes, G5 fails honestly.
  - Repair verify precheck: a repair candidate must be `approved` through
    `rift repair --confirm` with a matching content hash and Confirmation
    Record; pending/rejected candidates, hand-edited approvals, missing
    audit fields, or post-approval content edits are blocked before any
    gate runs (no verification attempt is recorded).
  - Promotion remains UNVERIFIED → TESTED only, via explicit
    `rift knowledge promote`; never automatic, never STABLE. When all
    gates pass, a candidate's degraded health (SUSPECT/BROKEN, e.g.
    repair candidate inherited from the failed old recipe) is restored
    to HEALTHY so the verified new version is reusable.

## Classification rules (§11.1)

| Category | Evidence shape |
|---|---|
| PRODUCT_BUG | steps passed, required evidence collected, business_state mismatch |
| SCRIPT_BUG | `AMBIGUOUS_LOCATOR` (recipe lacks scope/disambiguation) |
| KNOWLEDGE_STALE | `LOCATOR_NOT_FOUND` (page/app changed since verification) |
| ENVIRONMENT | adapter/binary unavailable, connection/browser-launch errors |
| DATA_ISSUE | precondition data/fixture/seed missing |
| REQUIREMENT_DRIFT | recorded contract/requirement change marker |
| FLAKY | mixed pass/fail history + timing-shaped failure |
| UNKNOWN | insufficient evidence (e.g. missing required evidence) |

## Health (§11.3)

- Single PRODUCT_BUG / ENVIRONMENT / DATA_ISSUE / UNKNOWN: **no degradation**.
- SCRIPT_BUG / KNOWLEDGE_STALE: → SUSPECT.
- BROKEN only after repeated confirmed script/stale diagnoses
  (threshold: 3 for the same recipe).
- REQUIREMENT_DRIFT → knowledge update flow; FLAKY → stability queue.

## Clustering & metrics (§11.5)

Clusters key on `step_key + scope + failure_signature + adapter +
environment + recipe version`; signatures normalize ids/numbers/times.
`rift metrics` adds failure cluster count, diagnoses by category, recipe
health distribution, and repair success rate (verified repair candidates /
repair candidates; n/a when none).

## Not in Phase 3

RFC §16 Phase 3 does not define an LLM explorer; `explore` is a separate
RFC-0002 capability. API/mobile/performance adapters are Phase 4/5.
