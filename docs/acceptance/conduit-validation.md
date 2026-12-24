# Conduit real-app validation — live run record

Status: **LIVE RUN COMPLETED** (2026-12-21). Verdict: **ACCEPTED**, declared by maintainer on 2026-12-21.

## Goal

Prove deterministic zero-LLM regression on a real third-party DOM
(Conduit / RealWorld), reusing `identity.login` across two scenarios
(article publish, article favorite), with pre-declared metrics:
locator ambiguity rate, G4/G6 interceptions, false green / false
failure, authoring time, DOM fixes needed, auth/data cleanup cost.

## Stack actually run (2026-12-21, this VM)

- Backend: `gothinkster/node-express-realworld-example-app` @ `30b68e1`
  (Express + Prisma 4.16, datasource patched PostgreSQL -> SQLite).
  Prisma engine downloads from binaries.prisma.sh were flaky through
  the egress proxy (socket hang up); engines were fetched with curl
  and served from a local `PRISMA_ENGINES_MIRROR`. SQLite tables were
  created from the migration DDL during the recorded run; `setup.sh`
  later standardized on `prisma db push` and was not re-run from a
  clean machine. `/tmp` on this VM is 512M, so the workdir lived under
  the workspace, not `/tmp`.
- Frontend: `TonyMckes/conduit-realworld-example-app` @ `5e127d8`
  (maintained React + Vite, HashRouter), vite proxy `/api` ->
  `127.0.0.1:3000`, served on `127.0.0.1:4100`. The originally pinned
  `gothinkster/react-redux-realworld-example-app` (react-scripts 1.1.1)
  was not used.
- Browser: agent-browser 0.45.1 + Chrome 159.
- Seed: user `rift-user` via API (then `demo=1` in DB — the backend
  article list only shows demo authors), one seeded article in the
  initial run; the fixture follow-up below makes articles per-run
  fixture-owned.

## DOM fixes needed vs the hand-written scaffold (5)

1. HashRouter: login path is `/#/login`, not `/login`.
2. Login submit button accessible name is `Login`, not `Sign in`
   (heading is `Sign in`).
3. Username is not a link (dropdown div + avatar); authenticated
   evidence uses the auth-only `New Article` nav link instead.
4. `Global Feed` is a button, not a link.
5. Favorite button accessible name is `( 0 )` / `( 1 )`, not `0`/`1`.

## Verify + promote (candidate flow, no fake TESTED)

Hand-written recipes entered as candidates
(`conduit-login-v1`, `conduit-favorite-v1`, `conduit-publish-v1`);
a login-only scenario bootstraps `identity.login` first because
verify requires other scenario recipes to already be TESTED.

| Candidate | G4 | G6 | G1 | G2 | G3 | Result |
| --- | --- | --- | --- | --- | --- | --- |
| conduit-login-v1 | pass | pass | 3/3 unique | pass | not triggered | UNVERIFIED -> TESTED, promoted |
| conduit-favorite-v1 | pass | pass | 5/5 unique | pass | not triggered | UNVERIFIED -> TESTED, promoted (later RETIRED, see note) |
| conduit-publish-v1 | pass | pass | 8/8 unique | pass | not triggered | UNVERIFIED -> TESTED, promoted |

Evidence run ids: `run-2026-12-21T05-59-40-537Z-verify-conduit-login-v1`,
`run-2026-12-21T05-59-48-338Z-verify-conduit-favorite-v1`,
`run-2026-12-21T05-59-58-218Z-verify-conduit-publish-v1`.
Initial-run evidence indexes (34 files: 3 verify + 30 regression +
ambiguity probe) are committed in `examples/conduit/project/evidence/`
with `evidence-index.json` carrying sha256 per file, so verification
and regression provenance is independently checkable from the repo.
The fixture follow-up adds 13 more indexes (47 total, all listed in
`evidence-index.json`). Screenshot/snapshot artifacts stay in the run
workdir; their sha256 are recorded inside each index. STABLE was never
auto-promoted.

Note (post-run gate tightening): G4 did not reject the `( 0 )` favorite
locator during the run — dynamic-value anchor detection did not fire
on this shape. Fixed after the run: G4 now rejects parenthesised
mutable counts (tests in `compiler-assertion`). The favorite recipe's
`semantic.accessible_name` and locator are both that mutable count
`( 0 )` (it becomes `( 1 )` after favoriting), so it does not pass
current G4 and there is no per-article scope container on Conduit.
Declaring `business_anchor` on the locator alone cannot clear it either:
`checkDynamicValueAnchors` always checks `semantic.accessible_name` as
undeclared, and a value that changes on click is not a business-stable
anchor. `article.favorite.web` v1 was therefore **RETIRED** in the
project — its verification history and run evidence are retained as
validation history, but it is not reusable TESTED knowledge. At that
point `article.favorite_flow` resolved with a `retired_recipe` gap and
would not compile until a stable anchor/scope was designed and
re-verified for real (superseded by the favorite v2 closure below).

## 10x zero-LLM regression

Compiled all three scenarios at the time of the run, then:

- `article.favorite_flow`: **10/10 PASS** (`conduit-fav-regression-1..10`),
  DB cleanup before each run (clear favorites, delete non-seeded
  articles). All evidence `llmCalls: 0`. This is historical v1
  evidence: that recipe was later RETIRED (see note above); the
  active favorite flow is the v2 closure below.
- `article.publish_flow` first attempt: **1/10 PASS**. Runs 2-10
  failed honestly: backend slug is `slugify(title)-authorId`, so a
  duplicate title per author is rejected 422 `title must be unique`;
  no article page, `article_title` evidence missing, assertion
  failed. No false green.
- `article.publish_flow` with cleanup before each run (delete
  non-seeded articles): **10/10 PASS** (`conduit-pub2-regression-1..10`),
  `llmCalls: 0`.

## Ambiguity probe (real DOM)

With a second article in the feed, `article.favorite_flow` fails
closed: `role=button name="( 0 )" matched 2 elements (no scope
container); refusing to pick the first` (run
`conduit-fav-ambiguity-probe`). Conduit has no test ids and no
per-article container semantics, so favorite is only deterministic
with exactly one unfavorited article in the feed. This is the
predicted ambiguity risk, now measured, and it fails safe rather
than clicking the wrong article.

## Metrics

| Metric | Value |
| --- | --- |
| Locator ambiguity | 0 ambiguous in verify/10x runs (single-article feed); 1/1 ambiguous in two-article probe, refused. Favorite v1 later RETIRED (superseded by v2 closure below) |
| G4/G6 interceptions | 0 during run (G4 missed `( 0 )` count anchor; pattern added after and favorite v1 retired, superseded by v2 closure below) |
| False green | 0 observed; duplicate-title and ambiguity failures both surfaced |
| False failure | 0 observed after DOM fixes; publish 9/10 failures were true data-state failures |
| Authoring time | Not precisely timed; qualitative: scaffold + 5 DOM fixes + candidate wrapping |
| DOM fixes needed | 5 (listed above) |
| Auth/data cleanup | First run: DB-level per run. Fixture follow-up: fixture-owned over HTTP (see below); seed user still needs `demo=1` |
| Regression cost | ~6s/run; login `open` dominates (~3.2s) |

## Honest boundaries

- Self-hosted Conduit on localhost, one seeded user and a single feed
  article at a time; not a hosted third-party site, no pagination or
  multi-user load.
- Favorite determinism depended on feed cardinality (see probe); after
  the G4 fix the v1 recipe was retired, not reusable TESTED knowledge.
  The v2 closure below supersedes it with a multi-article feed and
  `scope_semantic` list-item scope.
- Cleanup in the initial run was external DB manipulation, not RIFT
  teardown. RIFT Phase 4 already supported data-factory fixture
  create/cleanup HTTP steps (`fixtures/*.yaml` with scenario
  `setup`/`teardown`, cleanup always runs); the fixture follow-up below
  adds them and the rerun results use fixture teardown only.
  `demo=1` remains a DB-level bootstrap flag with no API equivalent.
- `setup.sh` was finalized after the initial recorded run and has not
  been re-run from a clean machine; the initial run used manual Prisma
  engine mirror and migration-DDL workarounds noted above, and the
  fixture follow-up updated its seed step to stop seeding articles.
- Evidence indexes + hashes are in repo; screenshot/snapshot artifacts
  remain in the run workdir on this VM.

## Fixture-owned data lifecycle (2026-12-21 follow-up)

RIFT now owns Conduit test data end to end; no manual SQLite cleanup
between runs:

- `conduit.session` fixture: API login (secret refs), extracts
  `conduit_token` (redacted in evidence) + `conduit_username`.
- `article.publish_flow` setup adds `conduit.published_article`:
  create is a baseline read; teardown is an ordered cleanup chain —
  look the UI-published article up by title
  (`$.articles[?title=RIFT validation article].slug`), then
  `DELETE /api/articles/:slug` (204).
- `article.favorite_flow` setup adds `conduit.seeded_article`: creates
  the single feed article; teardown unfavorites (200) then deletes
  (204). (The favorite v2 closure below adds `conduit.feed_alpha` /
  `conduit.feed_beta` neighbor articles for the 3-article feed.)

Framework gaps this exposed and fixed in-scope: fixture cleanup was a
single HTTP step with no field chaining (now an ordered chain,
extracted fields feed the next step, a failing step stops the chain
and fails the run); JSONPath had no list filter (now
`$.items[?key=value].field`); setup logging printed required-field
values verbatim (token/password/secret-named fields now redacted).
Larger gaps at the time of this run: web recipe fill values could not
template fixture fields (unique-title-per-run still impossible without
re-verify), and cleanup had no optional/idempotent step (a lookup filter
that matches no element fails extraction, and a 404 on re-delete fails;
either fails the run). Both were closed afterwards by framework support
(PR #27: `{{fields.x}}` / `value_from.field` fill templating and cleanup
`optional` / `idempotent_statuses`); the fixture reruns above were not
repeated with those options.

Re-run with fixtures only (no DB touches between runs):
`article.publish_flow` **10/10 PASS**
(`conduit-pub3-regression-1..10`, teardown HTTP 204 each, one seeded
article remained afterwards), `article.favorite_flow` **3/3 PASS**
(`conduit-fav2-regression-1..3`, zero articles afterwards). All
`llmCalls: 0`. The favorite 3/3 rerun used the pre-retirement TESTED
recipe from the original run (PR #21 then retired v1 after the G4
tightening); it is retained as fixture-lifecycle evidence, not as a
claim that the v1 favorite flow is reusable. Evidence indexes are
committed (47 files at this snapshot; 58 after the favorite v2 closure
below).

## Favorite v2 repo-reproducible closure (2026-12-21 follow-up)

The semantic list-item scope prototype (PR #25) is now verified from
the repo project itself, not a local work copy:

- Multi-article feed is fixture-owned: `conduit.feed_alpha` and
  `conduit.feed_beta` create neighbor articles per run and delete them
  in teardown, alongside `conduit.seeded_article` (3-article feed).
- `rift verify conduit-favorite-v2` from
  `examples/conduit/project`: G4/G6 pass, G1 5/5 unique
  (`scope_semantic matches=1` in the 3-article feed), G2 pass, G3 not
  triggered; favorites_count `( 1 )`. Run `conduit-fav3-verify`.
  Honest first attempt: setup login failed 403 because the pre-existing
  local DB user password differed from `setup.sh seed`; the user was
  recreated via the seed path and verify re-run (failed attempt is
  recorded in the candidate history).
- Promoted: `article.favorite.web@2.0.0` TESTED replaces the RETIRED
  v1 (prior version remains in git history). Not auto-STABLE.
- `article.favorite_flow` regression **10/10 PASS**
  (`conduit-fav3-regression-1..10`), all `llmCalls: 0`, fixture
  teardown HTTP 204 each run, feed empty afterwards.
- Evidence indexes committed: 58 files total in
  `examples/conduit/project/evidence/` with sha256 in
  `evidence-index.json`.

## Icon-font portability follow-up (2026-12-22)

With the Ionicons CDN reachable on this Mac, Conduit icon elements expose
private-use glyphs in accessible names (`"\uf12cNew Article"`,
`"\uf141( 1 )"`) instead of the clean names recorded in this validation
(where the CDN was not loaded). Runner-web now strips Unicode private-use
icon glyphs from snapshot names for `role_name`/`scope_semantic` matching
and extracts `role_name` text from the resolved runtime ref; no Conduit
recipe or candidate was changed. Real local `article.publish_flow`
(`conduit-cdn-publish-1`) and `article.favorite_flow`
(`conduit-cdn-favorite-1`) regressions PASSED with the glyphs present in
the DOM snapshots; evidence is under
`examples/conduit/probes/icon-cdn-portability/`. This is one local run per
scenario as a portability check, not a replacement for the 10x evidence
above.
