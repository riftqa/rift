# Conduit (RealWorld) real-app validation

Validating RIFT deterministic regression on a real, third-party DOM
instead of the in-repo demo-shop. Live run completed 2026-12-21:
verify/promote for login, favorite, publish; 10/10 zero-LLM
regression per scenario with per-run data cleanup; ambiguity probe
fails closed. A fixture follow-up moves article seeding/cleanup into
RIFT HTTP fixtures (`project/fixtures/`): publish 10/10 and favorite
3/3 reran with no manual SQLite cleanup between runs. Full record:
`docs/acceptance/conduit-validation.md`.

Favorite history: v1 used the mutable count anchor `( 0 )`, which
tightened G4 now rejects (and which was only deterministic with a
single-article feed). That v1 recipe is **RETIRED** and kept only in
git history and the original run evidence as validation history. The
favorite v2 closure re-verified favorite from the repo project with
`scope_semantic` list-item scope in a fixture-owned 3-article feed,
promoted `article.favorite.web@2.0.0` TESTED, and ran
`article.favorite_flow` **10/10 zero-LLM** regressions
(`conduit-fav3-regression-1..10`). The active recipes are
`identity.login.web`, `article.favorite.web` (v2), and
`article.publish.web`. `setup.sh` was finalized after the recorded
run; see the validation record's Honest boundaries.

## Pinned upstream (run 2026-12-21)

- Backend: `gothinkster/node-express-realworld-example-app` @ `30b68e1`
  (Express + Prisma, patched to SQLite).
- Frontend: `TonyMckes/conduit-realworld-example-app` @ `5e127d8`
  (maintained React + Vite, HashRouter). The ancient
  `gothinkster/react-redux-realworld-example-app` was not used.
- Browser: agent-browser 0.45.1 + Chrome 159.

## Reproduce

```bash
examples/conduit/setup.sh   # clone pinned repos, patch, install
# start backend (:3000) and frontend (:4100) per setup.sh output
# seed rift-user (demo=1); articles are fixture-owned per run:
export RIFT_SECRET_CONDUIT_EMAIL=rift@example.com
export RIFT_SECRET_CONDUIT_PASSWORD=<seeded password>
node apps/cli/dist/main.js validate examples/conduit/project
node apps/cli/dist/main.js compile article.favorite_flow --project examples/conduit/project
node apps/cli/dist/main.js regression article.publish_flow --project examples/conduit/project
node apps/cli/dist/main.js regression article.favorite_flow --project examples/conduit/project
```

`identity.login.web`, `article.favorite.web` (v2), and
`article.publish.web` are TESTED via candidate verify (candidates in
`project/candidates/`), never relabeled by hand. The favorite v1
recipe's verification history, 10x evidence, and the pre-retirement
fixture rerun (3/3) remain in the repo for audit only; the v2 closure
(`conduit-fav3-verify` plus `conduit-fav3-regression-1..10`) is the
active favorite evidence.

`project/fixtures/` owns the per-run data over HTTP: `conduit.session`
logs in via API, `conduit.published_article` looks up and deletes the
published article in an ordered cleanup chain,
`conduit.seeded_article` creates/unfavorites/deletes the favorite
article, and `conduit.feed_alpha` / `conduit.feed_beta` add neighbor
articles (deleted in teardown) so the favorite feed has 3 list items
for `scope_semantic` resolution. `rift regression` and `rift verify`
run scenario `setup` fixtures before the scenario and `teardown`
cleanup after it, even on failure; no manual DB reset is needed
between runs. Cleanup is fail-closed: a lookup that matches nothing or
a 404 on re-delete fails the run (no optional/idempotent cleanup step
yet). `setup.sh seed` still sets `demo=1` in SQLite as a bootstrap
flag; that is the only DB-level step left.
