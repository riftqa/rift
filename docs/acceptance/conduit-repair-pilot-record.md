# Conduit real-failure repair closure pilot — record (2026-12-23)

Status: **ACCEPTED — declared by maintainer 2026-12-23.** STAGE A + STAGE B
COMPLETE — 0 HUMAN EDITS, REVIEW APPROVED BY YI, VERIFY GATES PASSED
(G1/G2/G4/G5/G6; G3 not triggered), PROMOTED TO TESTED, 10/10
ZERO-LLM REGRESSIONS WITH BUSINESS EVIDENCE. Pre-registered
2026-12-23T04:26Z. This pilot tested the Phase 3 semi-automatic repair
loop on a real browser failure: `regression` -> `diagnose` ->
`repair --candidate` -> human / policy review -> independent `verify`
(G1/G2/G4/G5/G6 plus G3 when required) -> explicit `promote` ->
zero-LLM regression. The human review approval below was the required
gate decision; the final pilot acceptance verdict is **ACCEPTED,
declared by maintainer 2026-12-23**.

## Target and setup (pre-registered)

- Target: self-hosted local Conduit (RealWorld) backend
  `http://127.0.0.1:3000`, frontend `http://127.0.0.1:4100`, seeded
  fixture user; real browser via `agent-browser` 0.45.1 + Chrome.
  Deterministic regression only: zero LLM calls expected in every run.
- Workdir: fresh copy `<local-path>/pilots/conduit-repair-1/project` from
  `examples/conduit/project`.
- Real failure source: restore the retired historical
  `article.favorite.web@1.0.0` recipe from
  `examples/conduit/project/candidates/conduit-favorite-v1.yaml`
  (unscoped `role_name " ( 0 )"` locator). The existing scenario
  fixtures (`conduit.session`, `conduit.seeded_article`,
  `conduit.feed_alpha`, `conduit.feed_beta`) create a three-article
  feed with duplicate `( 0 )` favorite buttons, so the old recipe hits
  the same real ambiguity measured by `conduit-fav-ambiguity-probe`.
  No manual SQLite reset; fixture teardown owns cleanup.
- No prompt/LLM involvement; no fake browser/provider. Evidence and
  hashes are recorded from the run artifacts.

## Pre-registered criteria and stop-loss

1. Real failure: `rift regression article.favorite_flow` on the v1
   recipe fails with `AMBIGUOUS_LOCATOR` at `article.favorite_seeded`
   and records a real evidence index (`llmCalls: 0`), with fixtures
   cleaned up.
2. Diagnosis: `rift diagnose` classifies the failure as `SCRIPT_BUG`
   with the failing step/recipe/version, and default read-only leaves
   recipe health unchanged. Explicit `--apply-health` (if run) may
   move the recipe to `SUSPECT`, never `BROKEN` on one diagnosis.
3. Repair candidate: `rift repair <run-id> --candidate` writes a
   review-required `kind: repair` candidate (`repair_of` bound to
   recipe id/version/run/category/signature) without overwriting the
   old recipe. The candidate must not invent locator labels: it may
   only reuse a scoped/disambiguated locator variant already present in
   project knowledge (recipe or candidate). The review gate is
   mandatory: candidate review is recorded as pending until a human or
   explicit policy review decides; no automatic approval.
4. If the generator cannot express the known scoped variant (a real
   framework gap), record it, make the smallest RFC §11.4-compliant fix
   (reuse existing scoped knowledge only, never invent anchors), add
   tests, rebuild and rerun from a fresh project copy within at most 2
   repair-iteration attempts. Record every attempt honestly.
5. Independent verification after review: `rift verify <candidate-id>`
   runs G1/G2/G4/G6 plus G5 fail-to-pass (old v1 must reproduce the
   failure, candidate must pass, adjacent scenarios must not regress)
   and G3 when required by the evidence. Promotion is only
   UNVERIFIED -> TESTED via explicit `rift knowledge promote`; never
   STABLE, never automatic. A failed gate is recorded honestly and not
   hidden by edits.
6. Closure: repaired flow 10/10 zero-LLM regressions pass on real
   Conduit with fixture teardown and clean DB article count; final
   evidence/record hashes are captured; boundaries are stated.

Outcome is not pre-judged: a fail-closed blocker or failed gate is a
finding, not a pass. Acceptance verdict remains maintainer's decision.

## Attempt 1 — real failure + candidate gap (conduit-repair-1)

- Workdir: `<local-path>/pilots/conduit-repair-1/project`; historical v1
  recipe installed from `candidates/conduit-favorite-v1.yaml`.
- `regression article.favorite_flow --run-id conduit-repair-fail-1`:
  **FAILED** as expected with `AMBIGUOUS_LOCATOR` on
  `article.favorite_seeded` (`role=button name="( 0 )" matched 3
  elements (no scope container)`); fixtures created three feed
  articles and torn down via HTTP; evidence final `articlesCount: 0`.
  Evidence index
  `evidence/conduit-repair-fail-1.json` sha256
  `39a7c0db6dd8f9b7a0b40445815f8ae4b066619ca7ccd554e6033ba4cb3dfa8c`
  (`llmCalls: 0`, real Chrome / agent-browser 0.45.1; evidence
  screenshot sha256 `072d8ba7f67d3996a91206d9170a156eb42f65a460ab45ed27404d83c40da0fb`,
  snapshot sha256 `a973c40fe8434a8b5a8a14d3a67d20e36b7976812361074651bd31237dfccafd`).
- `diagnose conduit-repair-fail-1` (read-only): primary **SCRIPT_BUG**
  (0.90), step `article.favorite_seeded`, recipe
  `article.favorite.web@1.0.0`, health unchanged `HEALTHY`; diagnosis
  record sha256
  `6c336945f56c4697250623c93de8bbb1d60c1a908723b9c398f966806fcec0a4`.
- `repair conduit-repair-fail-1 --candidate`: wrote review-pending
  candidate `repair-article-favorite-web-conduit-repair-fail-1`
  (`kind: repair`, `repair_of` v1.0.0, old recipe untouched), but
  recorded a TODO instead of reusing the known v2 `scope_semantic`
  variant (`no scoped variant in knowledge`). Cause: repair candidate
  builder only searched for `scope.container` variants and ignored
  existing `scope_semantic` knowledge. Candidate sha256
  `90b56cf2ea5171a636c6c5da4b8d5a57178c3e84c3f73ca6bf22dab960de5901`.
  This attempt stopped before review/verify; it is a framework-gap
  finding, not a repair pass.

## Framework fix (minimal, RFC §11.4 reuse only)

- `packages/evolution/src/index.ts` `buildRepairCandidate`: for
  `SCRIPT_BUG`, search existing knowledge recipes/candidates limited
  to the same capability, platform and adapter. Keep the existing
  `scope.container` variant reuse first; otherwise, if a variant for
  the same `step_key` carries `scope_semantic` locator candidates,
  reuse its `semantic`, `locator_candidates` and optional
  `disambiguation` (deep-copied) instead of leaving a duplicate
  `role_name` anchor. No label/anchor is invented; no variant means the
  existing human-review TODO remains. Candidate remains
  `lifecycle: UNVERIFIED`, `health: SUSPECT`, `review.status: pending`;
  old recipe is not mutated.
- Unit tests added in `tests/unit/evolution.test.ts`: Conduit-shaped
  `scope_semantic` reuse (semantic + locator candidates replaced,
  original recipe untouched, suggestion records reuse) and
  incompatible capability/platform variants ignored (TODO remains).
  21/21 unit tests pass.

## Attempt 2 — repaired candidate generated (conduit-repair-2)

- Fresh workdir `<local-path>/pilots/conduit-repair-2/project`; same v1
  recipe restore and real fixtures.
- `regression article.favorite_flow --run-id conduit-repair2-fail-1`:
  **FAILED** as expected with the same real `AMBIGUOUS_LOCATOR`
  (`matched 3 elements`); fixtures cleaned (API `articlesCount: 0`).
  Evidence index
  `evidence/conduit-repair2-fail-1.json` sha256
  `3b21dacc595c9d2161bf17d55e04235cced655d0e072a962a9fa48edef0cca81`
  (`llmCalls: 0`, createdAt `2026-12-23T04:29:09.181Z`).
- `diagnose conduit-repair2-fail-1` read-only: primary **SCRIPT_BUG**
  (0.90), recipe `article.favorite.web@1.0.0`, `health: unchanged`;
  diagnosis sha256
  `8231cd6d1c8604d9196ad0083e727f5c05966c9f568f5ba8bfa0ea939bab72bd`.
- `repair conduit-repair2-fail-1 --candidate`: generated candidate
  `repair-article-favorite-web-conduit-repair2-fail-1` with suggestion
  `step article.favorite_seeded: scope_semantic locator candidates
  reused from an existing scoped knowledge variant`.
  Candidate file sha256
  `07edff1bec5e0b5db71b672abcee556f8fd10f5f3a5ff08e69c183601ad5efa9`.
  Key candidate delta vs v1:
  - `recipe.version: 1.0.0 -> 1.0.1`, `lifecycle: UNVERIFIED`,
    `health: SUSPECT`; old recipe remains untouched.
  - `article.favorite_seeded.semantic`: `accessible_name "( 0 )"` ->
    `"Favorite seeded article"` (avoids G4 dynamic count anchor).
  - locator: `role_name "( 0 )"` -> `scope_semantic role=button
    description="Seeded article for favorite"` reused verbatim from
    the existing scoped knowledge variant.
  - extraction remains `role_name "( 1 )"`; `repair_of` binds
    `article.favorite.web@1.0.0`, run `conduit-repair2-fail-1`,
    `SCRIPT_BUG`, signature and step key.
  - `review: { required: true, status: "pending" }` with the reuse
    suggestion and diagnosis rationale; **no review decision yet**.

## Stage B — human / policy review gate (approved)

maintainer explicitly reviewed and approved the candidate (`审查 ok 继续`).
The decision is recorded in the candidate review block with
`status: approved`, `reviewed_by: maintainer`, `reviewed_at:
2026-12-23T05:04:27.829Z`, `human_edits: 0`,
`confirmed_content_sha256:
54cfa355ed427a749adc4e583dd12a539af2025dae6733d59556735341c180f4`
(canonical content hash before confirmation metadata; review-phase
candidate file sha256
`a93a7b5240a06ac7af30c9b5747d9d49257b774918d1b8f42f03b0d3326a8c75`).
The old v1 recipe was still untouched before verification.

Health update after diagnosis (explicit `--apply-health`):
`health article.favorite.web: HEALTHY -> SUSPECT (2 confirmed
script/stale diagnosis(es) < threshold 3; SUSPECT, not BROKEN)` —
one diagnosis never reaches BROKEN.

## Verify attempts (all recorded from real artifacts)

- **Attempt 1 — failed on a real framework/environment defect, not a
  candidate gate result:** `verify` opened agent-browser with a
  session name derived from the long candidate id
  (`rift-run-2026-12-23T05-04-34-459Z-verify-repair-article-favorite-web-conduit-repair2-fail-1`),
  and agent-browser failed before login: socket path would be 127
  bytes (max 103). G4/G6 passed; G1/G2/G5 failed because no step
  executed. Evidence index:
  `evidence/run-2026-12-23T05-04-34-459Z-verify-repair-article-favorite-web-conduit-repair2-fail-1.json`
  sha256
  `db07b5f0297b954429ce63421da48aaa3727719486359566173bb7c1d500430b`.
  This failed verification attempt is preserved in the candidate's
  `verification_attempts` (never hidden).
  - Framework fix: `packages/contracts/src/session-name.ts`
    `browserSessionName` keeps short session names unchanged and
    deterministically truncates + hash-suffixes names over 48 chars;
    runner-web and explorer both use it so explore reuse setup and the
    resumed exploration session still match. Added unit coverage in
    `tests/unit/explore-contracts.test.ts` (26/26 pass).
- **Attempt 2 — gates passed; health follow-up found:**
  `run-2026-12-23T05-06-56-491Z-verify-repair-article-favorite-web-conduit-repair2-fail-1`:
  G1 uniqueness (5 located steps, each matches=1; favorite step
  `scope_semantic matches=1`), G2 fresh-session rerun passed, G4
  dynamic-value rejection passed, G6 assertion strength passed, G5
  fail-to-pass passed (old v1 failed as expected with fixtures
  cleaned; candidate passed; 0 adjacent scenarios). G3 was not
  required/triggered (no duplicate semantic matches recorded). Evidence
  index sha256
  `81c652a66b73e95edd8bfd2839c580cc4f75eca795117a4d5c44d1b4596d5212`.
  Candidate `UNVERIFIED -> TESTED`, but carried `health: SUSPECT` from
  its pre-repair diagnosis; a promoted TESTED+SUSPECT recipe would be
  blocked by the compiler health gate.
  - Framework fix: `apps/cli/src/commands/verify.ts` restores
    SUSPECT/BROKEN candidate health to HEALTHY when all independent
    gates pass; integration coverage in
    `tests/integration/phase3-diagnosis.test.ts` asserts the verified
    repair candidate becomes `health: HEALTHY` (3/3 pass).
- **Attempt 3 — final passing verification after health fix:**
  `run-2026-12-23T05-08-46-346Z-verify-repair-article-favorite-web-conduit-repair2-fail-1`:
  all gates passed again (G1/G2/G4/G5/G6; G3 not required);
  lifecycle `TESTED -> TESTED`, health `SUSPECT -> HEALTHY`.
  Evidence index sha256
  `565fe92a54a30d9497c7d985f824c6ed4a68cb7fea20c5b46b97f7476d8d8370`.
  Fixtures created three articles and torn down over HTTP every run;
  final API `articlesCount: 0`.

## Promotion and 10/10 zero-LLM regression

- `rift knowledge promote repair-article-favorite-web-conduit-repair2-fail-1`:
  replaced `article.favorite.web@1.0.0` with
  `article.favorite.web@1.0.1` (`TESTED`, `HEALTHY`) in
  `recipes/article.favorite.web.yaml`, provenance
  `from_candidate=repair-article-favorite-web-conduit-repair2-fail-1`,
  `promoted_at=2026-12-23T05:09:11.867Z`, evidence index
  `evidence/run-2026-12-23T05-08-46-346Z-verify-repair-article-favorite-web-conduit-repair2-fail-1.json`;
  candidate kept as promoted history. Promoted recipe sha256
  `f2190b6f51ac900dbe853fb4ce93f355c3791cb4fb24e01ac03871f02f4575ab`;
  final candidate sha256
  `bc048f1c54521aef108922b4c4d826b9f75ac986d00744e17dddf3446bc8c4fe`.
  Project validation passed after promotion; compile produced 6 steps
  using `identity.login.web@1.0.0`, `article.favorite.web@1.0.1`.
- `conduit-repair2-regression-01` … `-10`: **10/10 PASSED**, every
  run `llmCalls: 0`, both assertions PASSED with
  `auth_marker="New Article"` and `favorites_count="( 1 )"`; every run
  created and cleaned the three fixture articles over HTTP and final
  API `articlesCount: 0`. Evidence hashes:
  run 01 `7e0dce0018a44e121a7460415e99443c54e88d0f94332bee75debffd24d0877e`,
  run 10 `94c874f47f03d3fc413cff4683eba986bee3e166250b1d6c945f6ed6d90e1d09`.
- Metrics after closure: `Repair Success Rate: 100.0% (1/1)`,
  `Recipe Health Distribution: HEALTHY=3 AGING=0 SUSPECT=0 BROKEN=0`,
  `Diagnoses by Category: UNKNOWN=12 SCRIPT_BUG=4`; failure clusters
  include the historical ambiguity probe, the two repair failure runs
  and the failed session-name verify attempt (all recorded honestly in
  the pilot workdir evidence).

## Boundaries

- Local self-hosted Conduit (RealWorld) only; one historical retired
  v1 favorite recipe restored in a project copy, one real browser
  (`agent-browser` 0.45.1 + Chrome), one machine; deterministic
  zero-LLM repair loop, no model/provider involved. The canonical
  `examples/conduit/project` is unchanged; pilot artifacts stay under
  `<local-path>/pilots/conduit-repair-1/` and
  `<local-path>/pilots/conduit-repair-2/`.
- G3 negative verification was not triggered because evidence from
  `scope_semantic` runs does not record `globalMatches`; the repair
  proves ambiguity handling via the old version's real G1
  `AMBIGUOUS_LOCATOR` failure and the candidate's unique resolution,
  not a duplicate-anchor `scope_semantic` negative.
- Verification needed three executions (one failed due the real
  session-path limit, two passed); all attempts are retained in the
  candidate. Health was explicitly diagnosed to SUSPECT and restored to
  HEALTHY only after passing verification.
- **Verdict: ACCEPTED — declared by maintainer 2026-12-23.**
