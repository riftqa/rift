# Conduit duplicate-title 422 probe (2026-12-22)

Purpose: exercise the real Conduit backend duplicate-title rejection so
the PR #27 HTTP-error evidence fields are recorded on a real response and
`diagnose` can reach DATA_ISSUE from evidence alone.

Prerequisite: local Conduit backend on `http://127.0.0.1:3000` seeded by
`examples/conduit/setup.sh` (backend + seed user). No browser/frontend is
needed for the API probe.

## Run (API probe)

```bash
cp -r examples/conduit/project /tmp/conduit-422-probe
cd /tmp/conduit-422-probe
# copy probe assets into the project copy
cp -r /path/to/rift/examples/conduit/probes/duplicate-title-422/capabilities/* capabilities/
cp -r /path/to/rift/examples/conduit/probes/duplicate-title-422/recipes/* recipes/
cp -r /path/to/rift/examples/conduit/probes/duplicate-title-422/scenarios/* scenarios/
RIFT_SECRET_CONDUIT_EMAIL=rift@example.com \
RIFT_SECRET_CONDUIT_PASSWORD=rift-conduit-pass \
  node /path/to/rift/apps/cli/dist/main.js validate .
RIFT_SECRET_CONDUIT_EMAIL=rift@example.com \
RIFT_SECRET_CONDUIT_PASSWORD=rift-conduit-pass \
  node /path/to/rift/apps/cli/dist/main.js regression probe.duplicate_article \
    --project . --run-id conduit-422-api-probe-1
RIFT_SECRET_CONDUIT_EMAIL=rift@example.com \
RIFT_SECRET_CONDUIT_PASSWORD=rift-conduit-pass \
  node /path/to/rift/apps/cli/dist/main.js diagnose conduit-422-api-probe-1 --project .
```

The scenario uses the existing `conduit.session` and
`conduit.published_article` fixtures: the first HTTP step creates the
title blocker (201), the second repeats the title (422), and teardown
deletes the created article (204). The probe capability/recipe/scenario
are deliberately kept outside `examples/conduit/project/` so the
canonical project knowledge and metrics stay unchanged.

## Recorded result

- Regression: FAILED (expected), `llmCalls: 0`; step
  `probe.duplicate_title` `HTTP_STEP_FAILED` with
  `http_error_status: "422"`,
  `http_error_body: "{\"errors\":{\"title\":[\"must be unique\"]}}"`.
- Evidence index: `evidence/conduit-422-api-probe-1.json`
  (sha256 `0087ed3f0e3534c5f91b7ca57be1b8f98d4b1f7fa1a6ed270bf0eb7576f7cfcd`).
- Diagnose: primary **DATA_ISSUE** (confidence 0.85) with the 422 body in
  the evidence chain; record
  `evidence/conduit-422-api-probe-1.diagnosis.json`
  (sha256 `9a6edf240cfc7ecd9943db2d587b74b57417ff5c974a65622c521e619e1494d4`).

## Web publish 422: before/after network capture (observations/)

The original corpus gap was the web `article.publish_flow` failure
evidence. On 2026-12-22 with local Conduit backend/frontend:

- On this Mac (CDN reachable), Ionicons CSS adds glyphs to the
  `New Article` link accessible name (`"New Article"`), so the
  committed exact `New Article` locators fail. The initial local run had
  `article.open_editor` LOCATOR_NOT_FOUND (not committed).
- Disabling the external Ionicons stylesheet in the local frontend
  checkout (recreating the earlier offline-CDN environment) let the
  committed recipes run.
- **Before network capture:** a duplicate-title blocker caused the web
  publish to fail with 422, but the Conduit frontend throws on
  `data.errors.body[0]` while the backend returns `errors.title`; the
  React app ends on an empty page (`final.snapshot.txt` = `(empty
  page)`), so no `page_error_text` is captured. The evidence index
  (`observations/web-publish-422-evidence.json`, sha256
  `9993752620c38cd0028790fccd8f4b6a0f629ebdf2579ba0afadfc67ba651346`)
  had no backend 422 body, and `diagnose` reported FLAKY from mixed
  history (`observations/web-publish-422-diagnosis.json`, sha256
  `3818dd7b1cc0008a09f0ef022f0d9a67f84b67f2c0afb69f9f96731ebccf2c48`).
- **After runner-web network error capture:** rerunning the same flow
  (`conduit-422-web-net-1`) left the snapshot `(empty page)` but the
  evidence index now records `http_error_status: "422"` and
  `http_error_body: "{\"errors\":{\"title\":[\"must be unique\"]}}"`
  from the failing Fetch request. `diagnose` now returns primary
  **DATA_ISSUE** (confidence 0.80) from evidence alone. Files:
  `observations/web-publish-422-network-evidence.json` (sha256
  `febecfe5f47547cff21ab1db63f90e94d736f6f0a9c5638ade3ec97fad92b275`)
  and
  `observations/web-publish-422-network-diagnosis.json` (sha256
  `fe39390341d98567a7b62319e3518ec86c01bed7ff075c19f01df5d69ebb977f`).

Remaining boundaries: `page_error_text` still only captures visible
error lines; network error capture records the last failing Fetch/XHR
response (best effort). The Ionicons CDN accessible-name drift remains
a recipe-portability finding (local frontend icon CSS disabled for this
run; no committed recipe changed).
