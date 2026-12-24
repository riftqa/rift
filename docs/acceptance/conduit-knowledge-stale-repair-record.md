# Conduit KNOWLEDGE_STALE repair closure pilot — record (2026-12-23)

Status: **ACCEPTED — declared by maintainer 2026-12-23.** STAGE A + STAGE B
COMPLETE — HUMAN REVIEW EDIT APPROVED BY YI, VERIFY GATES PASSED
(G1/G2/G4/G5/G6; G3 not triggered), PROMOTED TO TESTED, 10/10
ZERO-LLM REGRESSIONS WITH BUSINESS EVIDENCE. Pre-registered
2026-12-23T06:17Z. This second real-failure repair pilot covers the
`KNOWLEDGE_STALE` category (RFC-0001 §11.1/§11.3/§11.4): stale semantic
locator failure -> `diagnose` -> `repair --candidate` -> human
review/edit -> independent `verify` G1/G2/G4/G5/G6 (G3 when required) ->
explicit `promote` -> zero-LLM regression. It complements the accepted
`SCRIPT_BUG`/ambiguity repair closure
(`docs/acceptance/conduit-repair-pilot-record.md`). The final pilot
acceptance verdict is **ACCEPTED, declared by maintainer 2026-12-23**.

## Target and setup (pre-registered)

- Target: local self-hosted Conduit (RealWorld), backend
  `http://127.0.0.1:3000`, frontend `http://127.0.0.1:4100`, seeded
  fixture user; real browser via `agent-browser` 0.45.1 + Chrome;
  deterministic zero-LLM flow.
- Workdir: fresh copy
  `<local-path>/pilots/conduit-stale-repair-1/project` from
  `examples/conduit/project`.
- Stale locator source (explicitly injected into the copy, not an
  upstream Conduit change): in `recipes/article.favorite.web.yaml`
  (`article.favorite.web@2.0.0`), change the `article.open_global_feed`
  step's semantic accessible name and `role_name` locator from the
  current real UI label `Global Feed` to an outdated label `Global`.
  The running Conduit UI remains unchanged (`Global Feed`); the recipe
  knowledge is stale. No app or browser fake is used.
- Scenario `article.favorite_flow` fixtures create three articles
  (`conduit.session`, `conduit.seeded_article`, `conduit.feed_alpha`,
  `conduit.feed_beta`) and clean them up over HTTP.

## Pre-registered criteria and stop-loss

1. Real failure: `regression article.favorite_flow` fails with
   `LOCATOR_NOT_FOUND` at `article.open_global_feed` (recipe
   `article.favorite.web@2.0.0`), evidence `llmCalls: 0`, fixtures
   cleaned, API `articlesCount: 0`.
2. Diagnosis: `diagnose` classifies primary `KNOWLEDGE_STALE` on the
   failing step/recipe version. Read-only leaves health unchanged;
   explicit `--apply-health` may move the old recipe `HEALTHY -> SUSPECT`
   (one diagnosis never BROKEN).
3. Repair candidate: `repair --candidate` writes a review-required
   `kind: repair` candidate bound via `repair_of` (v2.0.0, run,
   category, signature, step key), does not overwrite the old recipe,
   and does not invent a locator. For `KNOWLEDGE_STALE` it must record
   a human-review TODO; human review may edit the candidate to the
   actual current UI locator (`Global Feed`) and records the edit +
   approval. No automatic approval by the agent.
4. If a real framework/diagnosis/repair defect appears, fix the
   smallest RFC-compliant issue, add tests, rebuild and rerun on a
   fresh project copy within at most 2 repair-iteration attempts;
   record every attempt honestly.
5. Independent verification after review: `verify` runs G1/G2/G4/G6
   plus G5 fail-to-pass (old v2 reproduces `LOCATOR_NOT_FOUND`,
   candidate passes, adjacent scenarios pass) and G3 when required.
   Promotion only UNVERIFIED -> TESTED via explicit `knowledge
   promote`, never STABLE. Successful verify restores SUSPECT/BROKEN
   candidate health to HEALTHY (framework behavior from the first
   repair closure).
6. Closure: 10/10 zero-LLM regressions pass on real Conduit with
   fixture cleanup and `articlesCount: 0`; record hashes/report and
   boundaries. Fail-closed blockers or failed gates are findings, not
   passes; final verdict is maintainer's.

## Attempt 1 — real stale-locator failure and review-pending candidate

- Date / branch: 2026-12-23; branch `repair/knowledge-stale-closure`
  from `main` `7fc3612`; workdir
  `<local-path>/pilots/conduit-stale-repair-1/project`.
- Stale recipe injected in copy:
  `recipes/article.favorite.web.yaml` (`article.favorite.web@2.0.0`)
  step `article.open_global_feed` semantic accessible_name and
  `role_name` locator candidate name changed from current real UI
  `Global Feed` to old label `Global` (exact: true). Real Conduit UI
  unchanged.
- `regression article.favorite_flow --run-id conduit-stale-fail-1`:
  **FAILED** at `article.open_global_feed` after 5,158ms:
  `LOCATOR_NOT_FOUND — no element matched step
  "article.open_global_feed" locators within 5000ms`; setup fixtures
  created 3 feed articles and teardown cleaned them via HTTP 204;
  `llmCalls: 0`; final API `articlesCount: 0`. Evidence index
  `evidence/conduit-stale-fail-1.json` sha256
  `391a1b511aa1127dfe23063bb385f218a97a38a093ff48f6a05c3a8e6f0afff5`.
- `diagnose conduit-stale-fail-1` (read-only): primary
  **KNOWLEDGE_STALE** (confidence 0.75), step
  `article.open_global_feed`, recipe `article.favorite.web@2.0.0`,
  health unchanged `HEALTHY`; diagnosis record
  `evidence/conduit-stale-fail-1.diagnosis.json` sha256
  `c3fbdeb0fe9eb4853ceb25577d4ded84e247cbf7126f68cbda75a78de07e8f1b`.
  `--apply-health` then moved the old recipe
  `HEALTHY -> SUSPECT` (2 confirmed script/stale diagnoses < threshold
  3; not BROKEN).
- `repair conduit-stale-fail-1 --candidate`: wrote review-required
  candidate `repair-article-favorite-web-conduit-stale-fail-1`
  (`kind: repair`, `repair_of` v2.0.0/run/category/signature/step_key;
  recipe `2.0.1`, `lifecycle: UNVERIFIED`, `health: SUSPECT`; old
  recipe untouched). Candidate sha256
  `e8b02294c6ef549285fbea8acf12760baa33065656b2c7a2537b95576e35f924`.
  Per designed fail-closed behavior for `KNOWLEDGE_STALE`, no locator
  was invented: step `article.open_global_feed` still has stale
  `Global` in semantic + locator and records
  `disambiguation.description: 'TODO human review: confirm current
  semantic target for "Global"'`; review pending with suggestion
  `step article.open_global_feed: semantic target not found; human
  must confirm new role/name/test_id from current UI before verify`.
  - Human review edit required before verification: update candidate
    step `article.open_global_feed.semantic.accessible_name` and
    `locator_candidates[0].name` from `Global` to the actual current
    UI label `Global Feed` (exact role_name button), record the human
    edit and approve the reviewed candidate. The agent has not made
    this edit or approval.

## Stage B — human review/edit and verification

- **Human review/edit (approved by maintainer)**: maintainer approved the candidate and
  the locator edit (`接受，同意`). Recorded in candidate review block:
  `status: approved`, `reviewed_by: maintainer`, `reviewed_at:
  2026-12-23T07:13:24.169Z`, `human_edits: 3`, `edit_log` records:
  - `recipe.steps[article.open_global_feed].semantic.accessible_name`:
    `Global -> Global Feed`
  - `recipe.steps[article.open_global_feed].locator_candidates[0].name`:
    `Global -> Global Feed`
  - `recipe.steps[article.open_global_feed].disambiguation`: removed
    the TODO object.
  `confirmed_content_sha256:
  552f94f12291ad5770d93074a909a5fe7c3b93962a4431d17866ad1158ba7d2d`;
  candidate sha256 after review/edit
  `d659263f002a7172ff6963d1ec84396d6671beddd815c7670e782624f57b7e25`.
  No agent-invented locator: the edit used the actual current UI label
  observed from Conduit.
- **Independent verify** `run-2026-12-23T07-13-30-770Z-verify-repair-article-favorite-web-conduit-stale-fail-1`:
  - G4 dynamic-value rejection passed; G6 assertion strength passed
    (`identity.authenticated`, `article.favorited` both business_state).
  - Setup/teardown fixtures created and cleaned three articles over
    HTTP; steps passed: login (4), `article.open_global_feed`
    (`role_name matches=1`), `article.favorite_seeded`
    (`scope_semantic matches=1`); assertions passed:
    `auth_marker="New Article"`, `favorites_count="( 1 )"`.
  - G1 uniqueness passed (5 located steps each matches=1); G2
    fresh-session rerun passed; G3 not required/triggered (no duplicate
    semantic matches observed).
  - G5 fail-to-pass passed: old "v2.0.0" stale recipe failed as expected
    (`LOCATOR_NOT_FOUND` reproduced), candidate passed, 0 adjacent
    scenarios; candidate lifecycle `UNVERIFIED -> TESTED`, health
    `SUSPECT -> HEALTHY`. Evidence index sha256
    `a2f3e4d23fb4990b160964115cf5bfe6732014545d62c705b5284b7cc0e9d3eb`.
  - Final API `articlesCount: 0`.
- **Promotion**: `rift knowledge promote
  repair-article-favorite-web-conduit-stale-fail-1` replaced
  `article.favorite.web@2.0.0` with `2.0.1` (`TESTED`, `HEALTHY`) in
  `recipes/article.favorite.web.yaml`; provenance
  `from_candidate=repair-article-favorite-web-conduit-stale-fail-1`,
  `evidence=evidence/run-2026-12-23T07-13-30-770Z-verify-repair-article-favorite-web-conduit-stale-fail-1.json`,
  `promoted_at=2026-12-23T07:13:56.194Z`. Promoted recipe sha256
  `38f080e8e833f0ed17652e6e7b94150987b753e8a6e434af761d5d674cc6fabd`;
  final candidate sha256
  `945527c3c6bc55963f230c7f9496018fde1ae7ba08a97b9ef7659955bae86584`.
  Project validation passed; compile produced 6 steps using
  `identity.login.web@1.0.0`, `article.favorite.web@2.0.1`.
- **10/10 zero-LLM regression**: `conduit-stale-regression-01` … `-10`
  all **PASSED**, every run `llmCalls: 0`, assertions
  `identity.authenticated` (`auth_marker="New Article"`) and
  `article.favorited` (`favorites_count="( 1 )"`), fixtures cleaned
  over HTTP and final API `articlesCount: 0`. Evidence hashes: run 01
  `baf90cab0dfb1a552dc2a82efd3608499985e5d2025f09bbdf4bd435d5159d86`,
  run 10
  `f6562331c94f1c20e1c1f72e684bec31e48f985966b4f805123bd9488d369b44`.
- **Metrics**: `Repair Success Rate: 100.0% (1/1)`,
  `Recipe Health Distribution: HEALTHY=3 AGING=0 SUSPECT=0 BROKEN=0`,
  `Diagnoses by Category: UNKNOWN=10 SCRIPT_BUG=1 KNOWLEDGE_STALE=2`;
  failure clusters include the injected stale failure and its G5 old
  reproduction.

## Boundaries

- Local self-hosted Conduit; stale locator was explicitly injected into
  the project copy (old `Global` vs actual current UI `Global Feed`), not
  an upstream Conduit release change; one real browser
  (`agent-browser` 0.45.1 + Chrome), one machine; deterministic zero-LLM
  flow.
- `repair --candidate` intentionally did not invent a replacement
  locator for `KNOWLEDGE_STALE`; human review confirmed the current UI
  target and recorded three field edits. The canonical
  `examples/conduit/project` is unchanged; pilot artifacts stay under
  `<local-path>/pilots/conduit-stale-repair-1/`.
- G3 was not triggered (no duplicate semantic matches observed in the
  passing candidate run); G5 proved old stale failure reproduced and
  new version passed; one repair iteration only.
- **Verdict: ACCEPTED — declared by maintainer 2026-12-23.**
