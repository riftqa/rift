# Conduit unguided write-path pilot — record (2026-12-23)

Status: **ACCEPTED — declared by maintainer 2026-12-23.** STAGE A + STAGE B
COMPLETE — 0 HUMAN EDITS, VERIFY GATES PASSED, PROMOTED TESTED,
10/10 ZERO-LLM REGRESSIONS WITH BUSINESS ASSERTION EVIDENCE. maintainer
confirmed the exact candidate. Second real-target unguided pilot on
self-hosted Conduit, extending the accepted read-only pilot
(`conduit-unguided-pilot-record.md`) to **form input references and an
L-WRITE UI path**.

## Target and gap (pre-registered)

- Target: self-hosted Conduit (`<local-path>/conduit-work`, `http://127.0.0.1:4100/`,
  real React frontend + Node/Express API + SQLite); real provider from
  `<local-path>/step5.env` (key never printed/committed).
- Branch: `explore-input-refs-write-pilot` from `main` `0221121` with
  the framework changes below (not merged at run time).
- Scenario `article.author_flow` in a project copy: reuses
  `identity.login.web`; fixture-owned `conduit.session` +
  `conduit.ui_article` (baseline count + optional teardown lookup/delete
  of the UI-authored article by title); only `article.author` is a gap.
- Form input refs declared in scenario `input_refs` (credential secret
  references; values from env, never prompts/traces/candidates):
  `conduit-article-title`, `conduit-article-description`,
  `conduit-article-body` — only refs + descriptions reach the proposer.
- Human pre-authorized planned writes (hidden from proposer in unguided
  mode; policy matches resolved target name/role/scope):
  fill `Article Title`, `What's this article about?`,
  `Write your article (in markdown)`; click `Publish Article`.
  `--allow-writes` passed; L-DENY/policy still adjudicates.
- Pending assertion spec `article.authored`: `business_state`, expected
  `article_title = "RIFT unguided authored article"`, evidence required
  `article_title`, extraction `role_name` heading exact.
- Pre-registered intent (business goal only; no target/step hints):
  "Business goal: create and publish a new article using the declared
  input references for its title, summary and body, so the article
  detail page displays the authored title and the article.authored
  assertion holds. Login already ran deterministically as reused
  knowledge; you start from the page reuse reached. Explore only the
  article.author capability gap named in remainingGaps. The application
  scope identifier is conduit. Derive all steps, targets, scope and
  assertions from the observation yourself."

## Framework capability under test

- Scenario `input_refs` is passed to the proposer as `availableInputRefs`
  (refs + descriptions only). The model must set top-level
  `action.input = { valueRef: "<declared ref>" }` on fill actions.
- Session resolves only declared refs (undeclared valueRef refused
  fail-closed; never reads arbitrary env vars).
- Candidate materialization maps fill `valueRef` to
  `action.value_from.secret`; fill literals remain unresolved/blocked.

## Stop-loss and criteria

- At most 3 attempts; 45,000 tokens / 25 steps per attempt; stop early on
  repeated PAUSE, target never found, or budget exhausted. No prompt
  backfilling of target labels/stepKeys/scope hints.
- Strong pass: candidate generated unguided; model discovers navigate →
  editor → fill title/description/body → publish; uses declared valueRefs
  (no literal), references `article.authored`; 0 human edits (or cosmetic
  only); verify gates pass; zero-LLM regression passes with
  `article_title` evidence and fixture cleanup; repeats within cap succeed.
- Weak pass: needs material edits, passes only after fixes, or repeats
  inconsistent.
- Failure: no candidate, fixed PAUSE/blocker, wrong/unsafe action,
  literal-only fills, or verify rejects. Fail-closed is a finding, never
  a pass.

## Attempt 1 — failure: input nested inside action.action

- Workdir: `<local-path>/pilots/conduit-unguided-author-1`; trace manifest
  sha256 `a3770cdd2dff8c43647e621a6244ebf237aa5693d33f09c67508fcf53f83e3ce`
  (15 events, 18:33:14–18:33:38Z).
- Setup fixtures created `conduit_username=rift-user` and
  `articles_before=0`; `identity.login` reuse passed.
- Model clicked `New Article` correctly, then proposed fills with
  `input` nested inside `action.action` instead of top-level
  `action.input`; three proposal_invalid events; exploration failed
  before creating an article.
- **Token count: n/a** — teardown lookup (not yet optional) failed and
  the CLI returned before printing/persisting exploration cost; trace
  retained. Lesson: optional fixture cleanup for write flows avoids
  masking failed exploration results.
- Framework fixes after this attempt:
  1. Shape requirements/validation/correction now spell out that
     `action.input { valueRef }` is a top-level sibling of
     `action.action` and target (never nested inside `action.action`).
  2. Invalid-proposal retry budget resets after a valid proposal
     (per-proposal consecutive failures, not global across the run).
  3. `conduit.ui_article` cleanup steps marked optional (best-effort
     delete when a failed attempt created nothing; real cleanup still
     runs when the article exists).

## Attempt 2 — failure: budget exhausted after the path succeeded

- Workdir: `<local-path>/pilots/conduit-unguided-author-2`; trace manifest
  sha256 `759eb150caa64ed393e3da05dcd1ea1434c1d3dac45bdb51e4dfbbf4478b85dc`;
  negative knowledge
  `nk.article.author.flow.article.author.BUDGET.EXHAUSTED`.
- Used **27,344 tokens / 5 steps / 24,779 ms**; 1 initial invalid
  proposal (missing `status`) corrected; then:
  click `New Article` → fill `Article Title` (`conduit-article-title`) →
  fill `What's this article about?` (`conduit-article-description`) →
  fill `Write your article (in markdown)` (`conduit-article-body`) →
  click `Publish Article`. All policy ALLOW (L-WRITE planned targets);
  article reached `/article/RIFT-unguided-authored-article-1`; teardown
  cleanup HTTP 204.
- Exploration exhausted budget before the completion signal: estimated
  input ~18,382 tokens > remaining 17,656 (total cap 45,000); partial
  candidate with unresolved gap cannot be confirmed. No unsafe action.
- Framework fix after this attempt: static `responseRequirements` now
  sent once on the first turn instead of repeated in every observation
  message (full history is resent; repetition inflated input tokens).
  No target hints added; budget cap unchanged.

## Attempt 3 — exploration completed (candidate pending human review)

- Workdir: `<local-path>/pilots/conduit-unguided-author-3`; stage log
  `stage-a.log`; trace manifest sha256
  `7bf7ffaaaea6af77b6af0ae07c2ae48dcff26491e04b4901cc81b8dd7172562b`.
- Setup fixtures created `conduit_username=rift-user`,
  `articles_before=0`; reuse `identity.login` passed; teardown cleanup
  HTTP 204 (article deleted; `GET /api/articles` afterwards 0).
- Exploration used **21,338 tokens / 5 steps / 23,048 ms**; one initial
  invalid proposal (missing `status`) corrected; all five actions policy
  ALLOW and executed:
  1. click link `New Article` (glyph-stripped) → editor
  2. fill textbox `Article Title` with valueRef `conduit-article-title`
  3. fill textbox `What's this article about?` with valueRef
     `conduit-article-description`
  4. fill textbox `Write your article (in markdown)` with valueRef
     `conduit-article-body`
  5. click button `Publish Article` → article detail page
     `/article/RIFT-unguided-authored-article-1`
- Candidate: `article-author-explore-exp-20261222183844`; recipe
  `article.author.web@1.0.0` (UNVERIFIED, review pending); canonical
  SHA-256 `704d17816c83cafdf49419345f3435a4bf200fae336bd1eec4390f75b6a0e3f9`.
- Pending contract `article.authored` sha256
  `64a794de18c3a2647d5cd62bb98041ed74b6b999dd043cc6b95bdbfe69fc20f7`.
- Pre-confirm evidence bundle: 27 files, `verify-bundle` passed;
  `bundle-manifest.json` sha256
  `ff1eaec62b18d679d409181d080c8a72dfc398196d3775b924045943859e9874`;
  `candidate.yaml` sha256
  `09680f619401cfd871d1bc336af6c10280dea684fe918bca149b1ad60ec14958`.
- Review notes:
  - Every step asserts `article.authored` and extracts `article_title`
    (generator attaches pending-contract extraction to each step; only
    the final detail page can supply the heading; earlier steps poll
    then leave the field absent).
  - Step 1's `New Article` accessible name in this candidate contains
    the Ionicons private-use glyph (`\uf12cNew Article`) because the
    exploration session stripped glyphs only after this run. Runner-web
    matching now strips glyphs from both snapshot names and candidate
    names; future observations will be clean. Candidate unchanged.
  - Fills are materialized as `value_from.secret` for the three
    declared refs (no literal values in the candidate); values remain
    environment-only.
  - The third attempt reached the pre-registered cap (3 attempts); no
    further exploration attempts are available in this series.

## Cost accounting (Stage A total)

| Attempt | Outcome | Tokens |
|---|---|---:|
| 1 | failed: nested input shape; cleanup masked summary | n/a |
| 2 | budget exhausted after path executed | 27,344 |
| 3 | completed; candidate pending human review | 21,338 |
| **Total (reported)** | | **48,682 + n/a** |

## Stage B result

- **Human confirmation** (candidate-specific, maintainer): reviewed candidate
  `article-author-explore-exp-20261222183844` and replied “确认，继续 B”;
  confirmed with **0 human edits** at `2026-12-22T23:12:16.392Z`
  (`reviewed_by: maintainer`, confirmed content sha256
  `704d17816c83cafdf49419345f3435a4bf200fae336bd1eec4390f75b6a0e3f9`;
  `confirmation.json` sha256
  `681e63fceaaa74bc99421f4544a53678e55eff6f4bf5667a4616b1fd699b91b4`).
  Confirm installed `assertions/article.authored.yaml` (sha256
  `64a794de…`), appended `article.authored` to scenario assertions and
  `article.author` assertionContracts; project validation passed.
- **Independent verify** (`conduit-author-verify-1`, fresh browser
  session + fixture setup/teardown):
  - precheck passed; G4 dynamic-value rejection, G6 assertion strength
    (`identity.authenticated`, `article.authored` both business_state),
    G1 uniqueness (**8/8 located steps matched exactly 1**), and G2
    independent rerun passed; G3 not triggered (no duplicate semantic
    matches, honestly not required).
  - steps passed: login 4 + `New Article` + 3 fills (`value_from: {secret:
    conduit-article-*}`) + `Publish Article`; assertions
    `identity.authenticated` (`auth_marker="New Article"`) and
    `article.authored` (`article_title="RIFT unguided authored article"`).
  - candidate UNVERIFIED -> TESTED; evidence index
    `project/evidence/conduit-author-verify-1.json` sha256
    `273c8306d1b1df983a9d85128ab3fa80c31a0418524d60bf3cb633372a752d62`.
- **Promote**: `rift knowledge promote` added
  `recipes/article.author.web.yaml` (`article.author.web@1.0.0`,
  TESTED, HEALTHY), added the web implementation to
  `capabilities/article.author.yaml`, kept candidate history; resolve
  after promotion zero gaps (2/2 reused: `identity.login`,
  `article.author`).
- **Zero-LLM regression**: `conduit-author-regression-01` … `-10` —
  **10/10 PASSED**, every run `llmCalls: 0`, both assertions PASSED with
  `auth_marker="New Article"` and
  `article_title="RIFT unguided authored article"`; each run created
  and deleted its UI-authored article (`cleanup HTTP 204`, API afterwards
  `articlesCount: 0`). Evidence run 01 sha256
  `ce7759cc0716db0854626243e2f3edc512584e80793bd88d87aa297554f55be5`,
  run 10 sha256
  `8b25b75d95e4ab396e6dab743b998a5c8f9401535850fc962b35e91042c44cfa`.
- **Final evidence bundle** (with Confirmation Record): 28 files,
  `verify-bundle` passed; `bundle-manifest.json` sha256
  `6619d0c68e97594d7e5ede09d1118cca21a515afb7109d0b0d7276493bcf1815`,
  `manifest.json` sha256
  `7bf7ffaaaea6af77b6af0ae07c2ae48dcff26491e04b4901cc81b8dd7172562b`,
  `candidate.yaml` sha256
  `7da07017a2831c3251d20905de4a316c2775a295c4a93e85193e7474572032a0`,
  `trace.json` sha256
  `f46bdd5324303d81cb1ddeaaf6537d11ea8481ad8595d62026d7875adc73408b`.
  Pre-confirm bundle: 27 files, `bundle-manifest.json` sha256
  `ff1eaec62b18d679d409181d080c8a72dfc398196d3775b924045943859e9874`.

## Reviews, cost and boundaries

- **Human edits / candidate quality**: 0 edits. Candidate step 1's
  `New Article` accessible name still contains the Ionicons private-use
  glyph because exploration observations normalized glyphs only after
  this run; runner-web now strips glyphs from both snapshot names and
  candidate names, so verify/regression passed unchanged. Future
  observations are clean (`stripIconGlyphs` in session snapshot).
  Pending-contract extraction is attached to every step by the
  generator; only the detail page supplies the heading, earlier steps
  poll then leave it absent.
- **Stop-loss**: 3 attempts used (cap reached): attempt 1 failed on
  nested input shape and teardown masking; attempt 2 executed the full
  path then exhausted the 45k budget before the completion signal;
  attempt 3 completed with 21,338 tokens. No further exploration
  attempts/repeats are available under this series; 10/10 regression
  reruns validate the promoted recipe, not exploration repeatability.
- **No target hints / no backfilling**: identical intent, policy,
  input_refs and budget per attempt; fixes were shape clarification,
  retry-budget reset, one-time responseRequirements token efficiency,
  glyph normalization and optional pilot cleanup.
- **Boundaries**: self-hosted local Conduit (not a third-party hosted
  app), one 5-step write gap, one model/provider
  (`openai-compatible` / `deepseek-v4.1-flash` on `opencode.ai`), one
  host; evidence bundles stay local under
  `<local-path>/pilots/conduit-unguided-author-3/`.
- **Verdict: ACCEPTED — declared by maintainer 2026-12-23.**
