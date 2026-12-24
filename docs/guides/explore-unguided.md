# Unguided Exploration Pilot

Step 5 proved **guided intent + pipeline correctness**. This pilot
tests the remaining unknown: can the model explore from page
observations alone, deriving targets, scope and assertions itself?

## Isolation (what the model does NOT see)

- Intent = business goal only: complete a refund for a paid order,
  final `refund_status` is 退款处理中， reuse login/orders, explore
  only the refund gap, never click 真实支付. No button labels,
  stepKeys, page/container scope values, or step order.
- `rift explore --unguided` keeps `planned_writes` as a **policy
  authorization constraint only**: it is never serialized into the
  proposer prompt (`exposePlannedWritesToProposer: false` in
  `runExploration`). Policy matches L-WRITE actions by
  framework-resolved target accessible name, declared role and
  declared container (`plannedMatchMode: "resolved-target"`).
  If the model omits `scope.container`, the session checks the
  declared planned containers and records the resolved container;
  a target outside the declared container (or with the wrong role)
  pauses. If the model's locators are globally ambiguous, the session
  searches only the pre-declared hidden container(s) for an exact unique
  match (one match in one container); multiple matches/containers or no
  match stay ambiguous and fail closed. Declared app is checked when the action states it; hidden
  planned page ids are not compared in resolved-target mode because
  the model only sees the page's observed label and there is no
  framework-resolved page identity (strict guided mode still compares
  declared pages), so the model is not required to guess hidden
  intent strings or absent scope values. Authorization still covers
  exactly the pre-declared write targets; undeclared writes pause,
  L-DENY still hard-denies.
- Output-schema requirements (proposal shape, locator rules,
  `gapCompleted`) are still sent — they describe form, not targets.
- Available assertion contract ids (`scenario.assertions` plus
  `scenario.assertion_specs` keys) are sent as
  `availableAssertionContracts` — interface context so the model can
  reference real ids instead of inventing them; the list carries no
  step, target or scope hints. Every action step must reference at least
  one of these ids (the recipe schema requires at least one assertion
  per step); a step with an empty `assertionContracts` list stays an
  unresolved gap. A generated candidate that references none of the
  declared `assertion_specs` also carries unresolved gaps and cannot be
  confirmed or verified.
- Guided Step 5 (`scripts/explore-step5.sh`) is unchanged and
  remains the acceptance baseline.

Scenario: `examples/demo-shop/unguided/checkout.refund.yaml`
(installed into a project copy by the harness; same capabilities
and authorization constraint as guided, business-goal description).

## Pilot run (local agent, real provider)

```bash
export RIFT_SECRET_STEP5_PROVIDER_KEY=<token>   # env only, never committed
STEP5_PROVIDER_MODEL=<model-id> scripts/explore-unguided.sh
# non-OpenAI endpoint: STEP5_PROVIDER_BASE_URL=https://<endpoint>/v1
```

Budget defaults are an observable pilot cap: 30,000 tokens /
20 steps (`UNGUIDED_BUDGET_TOKENS`, `UNGUIDED_BUDGET_STEPS`).

Experiment order:

1. **One pilot run first.** Record: `exploration.used`
   tokens/steps/wall_clock_ms from candidate provenance, whether a
   candidate was generated, the candidate content (did the model
   discover the path itself? what scope/assertions did it
   propose?), verify gate results after Stage B, and the failure
   reason if it failed. Include failed-attempt and preflight token
   costs in the total, as in the Step 5 closure.
2. **If the pilot succeeds, repeat twice** with fresh workdirs to
   check it is not luck. Record each run separately.
3. Human-review each candidate before Stage B (candidate-specific
   confirmation, as in Step 5):

   ```bash
   STEP5_RESUME_WORKDIR=<workdir> \
   STEP5_CANDIDATE_ID=<candidate-id> \
   STEP5_CANDIDATE_SHA256=<reviewed hash> \
   STEP5_REVIEWED_BY=maintainer scripts/explore-step5.sh
   ```

4. **No prompt backfilling.** If the model fails, do not add steps,
   labels or scope hints to the intent to make it pass — failure is
   the real finding about exploration capability. Record it as
   negative knowledge / closure evidence.
5. Only after a baseline exists, consider decoys (multiple orders,
   distractor buttons, fake refund entries). Do not complicate the
   fixture first.

## Result record

Record every attempt in a copy of
`docs/acceptance/unguided-pilot-record.md`: per-run used
tokens/steps/wall time, candidate, verify gates, failure reason, and
the total cost split (successful + failed + preflight). The template
fixes the stop-loss (3 attempts, 30k tokens / 20 steps per attempt)
and the pre-registered strong-pass / weak-pass / failure criteria
before the run; the verdict stays pending maintainer acceptance.

## Fake-provider pipeline validation (no key)

```bash
UNGUIDED_FAKE_PROVIDER=1 scripts/explore-unguided.sh
```

Scripted proposals use invented intents/stepKeys and app-only scope,
proving prompt isolation + resolved-target authorization end to
end. This validates the pipeline only — it is **not** exploration
evidence and must be labelled fake.

## Real-target pilot on Conduit (2026-12-23)

`examples/conduit/unguided/` holds overlay assets for real React app
gaps. The read-only pilot (`article.read`: open the seeded article from
the feed and evidence its detail title) is recorded in
`docs/acceptance/conduit-unguided-pilot-record.md` (**ACCEPTED, declared
by maintainer 2026-12-23**). The write-path pilot (`article.author`: declared
input refs for title/summary/body + Publish Article, L-WRITE) is
recorded in `docs/acceptance/conduit-unguided-write-pilot-record.md`
(**ACCEPTED, declared by maintainer 2026-12-23**).

Changes these pilots required (all shape/plumbing, no target hints added
to the intent or proposer prompt):

- `scenario.assertion_specs.<id>.extract` optionally maps required
  evidence fields to locator candidates (e.g. `role_name` heading) for
  real apps without `data-testid`; absent fields keep the
  `field_name` -> data-testid `field-name` convention.
- `scenario.input_refs` declares credential-secret refs for fill input:
  the proposer sees refs + descriptions only and must send top-level
  `action.input = { valueRef }` (sibling of `action.action`); the session
  refuses undeclared refs fail-closed; candidates store
  `value_from.secret`.
- The provider structured-output schema now conditionally requires
  `gap`, `step` and `action` when `status=action`; an invalid proposal
  gets up to two bounded shape-only correction retries per consecutive
  run (reset after a valid proposal; never target labels/stepKeys/scope).
- Static `responseRequirements` are sent once on the first turn (full
  history is resent; repeating them burned input tokens). Explorer
  observations and runner-web candidate matching strip icon-font
  private-use glyphs.
- `rift explore` runs scenario `setup` data-factory fixtures before
  reuse setup/exploration and always tears them down afterwards (setup
  fields flow into reuse execution), matching regression/verify.
- Explorer observation `snapshot` is a nested accessibility tree
  (`children`) preserving list/container grouping (refs/testids still
  stripped); proposer prompt/schema/validation now allow
  `scope_semantic` (`role` + exact anchor `description` + optional
  `name`) for repeated targets. Real decoy Series 6/7 results are in
  `docs/acceptance/unguided-decoy-pilot-series6-record.md` and
  `series7-record.md` (both **ACCEPTED as failure findings, declared
  by maintainer 2026-12-23**): Series 7's model used
  `scope_semantic` to open the completed decoy order, then paused on an
  ambiguous refund anchor (no refund click executed); Series 8 proposed
  the orders-page promo `申请退款` decoy and policy paused before any
  click (`docs/acceptance/unguided-decoy-pilot-series8-record.md`,
  **ACCEPTED as a failure finding, declared by maintainer 2026-12-23**). The provider
  no-content error now preserves reported usage/finish/reasoning detail
  and per-call output cap has 4,096-token headroom while total budget
  stays authoritative.
- Project `domain/` docs are passed to the proposer as bounded, redacted
  `domainContext` business reference (max 8 docs / 4,000 chars total;
  no locators/stepKeys/scope/plannedWrites). Decoy fixture overlay adds
  `domain/checkout-rules.md` (only `待支付` orders refundable; terminal
  orders are not). Real Series 9 hit `finish_reason=length`
  reasoning-only truncation at the 4,096 output cap; after raising the
  cap to 8,192, Series 10 still chose the completed decoy order despite
  the rule, executed the app-rejected authorized `申请退款`, and could
  not navigate back; partial candidate not confirmable
  (`docs/acceptance/unguided-decoy-pilot-series9-record.md`,
  `series10-record.md`; both **ACCEPTED as failure findings, declared
  by maintainer 2026-12-23**). Container resolution for
  ambiguous planned writes worked in the real Series 10 detail-page
  execution.
