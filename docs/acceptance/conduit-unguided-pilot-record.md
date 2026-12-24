# Conduit real-target unguided exploration pilot (2026-12-23)

Status: **ACCEPTED — declared by maintainer 2026-12-23.** STAGE A + STAGE B
COMPLETE — 0 HUMAN EDITS, VERIFY GATES PASSED, PROMOTED TESTED,
10/10 ZERO-LLM REGRESSIONS WITH BUSINESS ASSERTION EVIDENCE. This
pilot moved unguided exploration off the local demo-shop fixture to the
self-hosted real Conduit (RealWorld) app following RFC-0002 (no prompt
backfilling; candidate-specific human confirmation).

## Target and gap (pre-registered)

- Target: self-hosted Conduit (local checkout under `<local-path>/conduit-work`,
  `http://127.0.0.1:4100/`, real React frontend + Node/Express API +
  SQLite); real provider from `<local-path>/step5.env` (key never printed,
  never committed).
- Branch: `explore-conduit-real-target` from `main` `5812cfc` with the
  framework fixes listed below (not merged at run time).
- Project copy: `<local-path>/pilots/conduit-unguided-read-3/project`.
  Scenario `article.read_flow`: reuses `identity.login.web` (zero-LLM
  setup) with fixture-owned `conduit.session` + `conduit.read_article`
  (creates/deletes a seeded article over HTTP); only `article.read` is
  a gap (capability declaration without a recipe).
- Business goal (same pre-registered intent for all attempts; no target
  labels / stepKeys / scope hints): open the seeded probe article from
  the article feed and read its detail page so `article.viewed` holds
  (seeded article title displayed). Login already ran deterministically;
  explore only `article.read`; app scope is `conduit`; stay read-only.
- Planned writes: none; read-only L-READ (`--allow-writes` not passed).
- Pending assertion spec `article.viewed`: `business_state`, expected
  `article_title = "RIFT unguided reading probe"`, evidence required
  `article_title`, extraction declared as `role_name` heading exact
  `RIFT unguided reading probe` (Conduit has no data-testids).

## Pre-run framework fix (not prompt backfill)

Pending-contract evidence extraction previously hard-coded `test_id`
(field `foo_bar` -> data-testid `foo-bar`). `scenario.assertion_specs.*.
extract` now lets human-declared scenario intent map evidence fields to
any locator candidate; absent mappings keep the test_id convention.

## Stop-loss and criteria

- At most 3 attempts total; 30,000 tokens / 20 steps per attempt; stop
  early on repeated PAUSE, target never found, or budget exhausted.
- Strong pass: unguided candidate generated without target hints; model
  discovers path and references `article.viewed`; 0 human edits (or
  cosmetic only); Stage B verify gates pass; zero-LLM regression passes
  with business assertion evidence; repeats within cap succeed.
- Weak pass: candidate needs material human edits, or verify/regression
  passes only after fixes, or repeats inconsistent.
- Failure: no candidate, fixed PAUSE/blocker, wrong action, or verify
  rejects. Fail-closed behaviour is recorded as a finding, never
  converted into a pass; no prompt backfilling.

## Attempt 1 — failure: provider omitted action object

- Workdir: `<local-path>/pilots/conduit-unguided-read-1`; trace
  `.rift/explorations/exp-20261222161549/trace.json`.
- Exploration used: **1,337 tokens / 0 steps** (one provider call).
- Reuse setup: `identity.login` passed (zero LLM, auth_marker
  "New Article").
- Finding: provider returned `status:"action"`, `gap:"article.read"`,
  `step:{stepKey, assertionContracts}` with **no `action` object**;
  `validateProposal` rejected it and exploration failed before any
  policy/session action. Same defect seen in decoy Series 3/4.
- Framework fix: `EXPLORATION_PROPOSAL_SCHEMA` conditionally requires
  top-level `gap`, `step`, `action` when `status=action`; invalid
  proposals get up to 2 bounded shape-only correction retries (no
  target labels/stepKeys/scope hints; provider tokens charged).
- Negative knowledge: `nk.article.read.flow.article.read.ENV.UNAVAILABLE`
  (1,337 tokens); generic reason code, trace has `proposal_invalid`.

## Attempt 2 — failure: feed empty because explore skipped setup fixtures

- Workdir: `<local-path>/pilots/conduit-unguided-read-2`; trace
  `.rift/explorations/exp-20261222161906/trace.json`.
- Exploration used: **17,172 tokens / 2 steps**; two initial
  `proposal_invalid` events (`status` missing) corrected by the
  shape-only retry; then two valid policy-approved L-READ clicks:
  `Global Feed` and `Your Feed`.
- Model blocked honestly: snapshot showed `Articles not available.` and
  no article link; it refused to create content for a read-only gap.
  A candidate was written but carries an unresolved gap (`article.read`)
  and cannot be confirmed; no confirm attempted.
- Finding: `rift explore` reuse setup executed resolved recipes but did
  **not** run scenario `setup` data-factory fixtures. Conduit relies on
  `conduit.session` + `conduit.read_article` to seed the article, so
  the feed was empty (`GET /api/articles` returned 0).
- Framework fix: explore now runs scenario setup fixtures before reuse
  setup/exploration and always tears them down afterwards (shared
  fixture lifecycle with regression/verify); setup fields flow into
  reuse execution. Added `tests/unit/explore-fixtures.test.ts`.

## Attempt 3 — exploration completed (candidate pending human review)

- Workdir: `<local-path>/pilots/conduit-unguided-read-3`; stage log
  `stage-a.log`.
- Setup fixtures: `conduit.session@1.0.0` (HTTP 200) and
  `conduit.read_article@1.0.0` created (`read_slug=RIFT-unguided-reading-probe-1`,
  HTTP 201); identity.login reuse passed; teardown `conduit.read_article`
  cleanup HTTP 204.
- Exploration used: **11,897 tokens / 2 steps / 16,487 ms**; one
  initial `proposal_invalid` (missing `status`) corrected by the
  shape-only retry; both actions policy ALLOW (L-READ); no PAUSE, no
  DENY, no writes.
- Path discovered:
  1. `select-global-feed` — click button `Global Feed` (`role_name`,
     exact true), asserts `article.viewed`.
  2. `open-probe-article` — click link
     `RIFT unguided reading probe Read probe Read more...`
     (`role_name`, exact true), asserts `article.viewed`.
  Both steps carry extraction `article_title` via `role_name` heading
  exact `RIFT unguided reading probe` (from the declared spec extract).
- Candidate: `article-read-explore-exp-20261222162352`; recipe
  `article.read.web@1.0.0` (UNVERIFIED, review pending); canonical
  SHA-256 `7f95c21bc0c5fa1879c574871d5fd7644d8f6854ad81d24d21074279660e2c92`.
- Pending contract `article.viewed` sha256
  `f384d691e5c2198e909bb8441a5a403b489fb15b8ca47b5d558a537292678d19`
  (not installed until confirm).
- Trace manifest sha256
  `1ec3a935f14fef1d237a88f5c3b05b93d216c2f01a565aaffbe2c52806f865c2`.
- Pre-confirm evidence bundle: 17 files, `verify-bundle` passed,
  `bundle-manifest.json` sha256
  `8b8bd8523ac917cabf5bec416e92cebf72bea340132e21c5334761e70527b0ea`
  at `<local-path>/pilots/conduit-unguided-read-3/evidence-bundle`.
- Review notes for maintainer: both steps assert `article.viewed` and extract
  `article_title`; step 1 runs before the detail page (field may be
  absent there, extracted again after step 2); step 2 link accessible
  name includes the fixture description and `Read more...`; the
  seeded article is fixture-owned and deleted after the run.

## Cost accounting (Stage A total)

| Attempt | Outcome | Tokens |
|---|---|---:|
| 1 | failed: provider omitted action | 1,337 |
| 2 | blocked: empty feed (fixtures skipped; framework fix) | 17,172 |
| 3 | completed; candidate pending human review | 11,897 |
| **Total** | | **30,406** |

Attempt 1 + attempt 2 + attempt 3 reaches the pre-registered 3-attempt
cap. No prompt/target hints were added between attempts; fixes were
framework shape validation, shape-only retry, extraction locator
declaration and fixture lifecycle. Stage B has not run.

## Stage B result

- **Human confirmation** (candidate-specific, maintainer): maintainer replied “确认”
  after reviewing candidate `article-read-explore-exp-20261222162352`
  and hash `7f95c21b…`; confirmed with 0 human edits at
  `2026-12-22T16:34:06.892Z` (`reviewed_by: maintainer`,
  `confirmed_content_sha256: 7f95c21bc0c5fa1879c574871d5fd7644d8f6854ad81d24d21074279660e2c92`).
  `confirmation.json` sha256
  `614aebdc866014198c8e6639d53d347ead070bc387c894e132f48de3ee779753`.
  Confirm installed `assertions/article.viewed.yaml` (sha256
  `f384d691…`), appended `article.viewed` to scenario assertions and
  capability `assertionContracts`; project validation passed.
- **Independent verify** (`conduit-read-verify-1`, fresh browser
  session + fixture setup/teardown):
  - precheck passed; G4 dynamic-value rejection passed; G6 assertion
    strength passed (`identity.authenticated`, `article.viewed` both
    business_state); G1 uniqueness passed (5/5 located steps matched
    exactly 1); G2 independent rerun passed; G3 not triggered (no
    duplicate semantic matches, honestly not required).
  - steps passed: login 4 + `select-global-feed` + `open-probe-article`;
    assertions `identity.authenticated` (`auth_marker="New Article"`) and
    `article.viewed` (`article_title="RIFT unguided reading probe"`).
  - candidate lifecycle UNVERIFIED -> TESTED; evidence index
    `project/evidence/conduit-read-verify-1.json` sha256
    `06440f0bd3bf57a2b8112a82d040cc1ad56216c292f80aa28786b2bec08b94c1`.
- **Promote**: `rift knowledge promote` added
  `recipes/article.read.web.yaml` (`article.read.web@1.0.0`, TESTED,
  HEALTHY), added the web implementation to `capabilities/article.read.yaml`,
  and kept the candidate as promoted history. Resolve after promotion:
  zero gaps (2/2 reused: `identity.login`, `article.read`).
- **Zero-LLM regression**: `conduit-read-regression-01` … `-10` —
  **10/10 PASSED**, every run `llmCalls: 0`, both assertions PASSED with
  `auth_marker="New Article"` and
  `article_title="RIFT unguided reading probe"`; each run created and
  deleted its seeded article (`GET /api/articles` returned
  `articlesCount: 0` afterwards). Evidence indexes in the pilot project;
  run 01 sha256 `a59043d51151d4c62cd96e8efd3bdab37b292254e82c27d90f0712b92686d48f`,
  run 10 sha256 `d37abb50a802cd864e023af09ff92d1c4057deb52dfffe8658ca85a02d0d69cf`.
- **Final evidence bundle** (with Confirmation Record): 18 files,
  `verify-bundle` passed; `bundle-manifest.json` sha256
  `ae9f2e8dca211c5b7ae6ed832f01b0e89af5a52c61b21708dead21709cc5d5cf`,
  `confirmation.json` sha256 `614aebd…`, `candidate.yaml` sha256
  `dbed41f5f46f0552d9d206d21d78a677114a8e4147f85ef2234dbbc82d496e55`,
  `trace.json` sha256
  `27ad7269e91b67c08056669852a81887175221bf2dcb2459282924f7705e0286`.

## Reviews, cost and boundaries

- **Human edits / candidate quality**: 0 edits. Both candidate steps
  reference `article.viewed` and extract `article_title` via the declared
  role_name heading; step 1 asserts/extracts before the detail page
  (extraction there may be absent or from preview heading; the final
  field comes from the detail page after step 2). This was noted for
  review and accepted unchanged.
- **Stop-loss**: 3 attempts used (cap reached); attempts 1–2 failed on
  framework defects fixed between runs, attempt 3 produced the candidate.
  No repeat exploration runs are available within this pre-registered
  cap; the 10/10 regression reruns validate the promoted recipe, not
  exploration repeatability.
- **No prompt backfilling**: the same intent, policy and budget were
  used across all attempts; fixes were schema/validation, shape-only
  correction retry, extraction locator declaration and fixture lifecycle.
- **Boundaries**: self-hosted local Conduit (not a third-party hosted
  app), read-only two-step gap, one model/provider
  (`openai-compatible` / `deepseek-v4.1-flash` on `opencode.ai`), one
  device/host; evidence bundle stays local under
  `<local-path>/pilots/conduit-unguided-read-3/`, hashes recorded here.
- **Verdict: ACCEPTED — declared by maintainer 2026-12-23.**
