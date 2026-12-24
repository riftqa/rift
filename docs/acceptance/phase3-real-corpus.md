# Phase 3 real-corpus validation — Conduit failure evidence

Status: **VALIDATED WITH FIXES** (2026-12-21). Verdict: **ACCEPTED**,
declared by maintainer on 2026-12-21.

Corpus snapshot at validation time: 34 committed evidence indexes in
`examples/conduit/project/evidence/` (3 verify passes, 10 favorite
passes, publish 1 pass + 9 failures, publish after cleanup 10 passes,
1 ambiguity probe failure). Later Conduit fixture runs add more
evidence to that directory; this record covers the 34-index snapshot.
Diagnoses run in chronological order with prior runs as history,
exactly as `rift diagnose --clusters` does.

## Ground truth vs classification (before fixes)

| Corpus slice | True cause | Classified | Verdict |
| --- | --- | --- | --- |
| publish runs 2-10 (9x) | DATA_ISSUE: duplicate title 422, no cleanup between runs | 1x UNKNOWN, 8x FLAKY (0.6) | **Misattributed.** Deterministic consecutive failures are not flaky. UNKNOWN on first occurrence was honest: the 422 text is not in the evidence index, only `missing required evidence: article_title`. |
| ambiguity probe | SCRIPT_BUG: locator lacks container scope | SCRIPT_BUG (0.9) | Correct; health SUSPECT (1 < threshold 3), not BROKEN. |
| 24 passes | — | PASSED, no diagnoses | Correct; no false diagnoses. |

No PRODUCT_BUG or ENVIRONMENT misattribution occurred. Health
evolution was safe throughout: UNKNOWN/FLAKY never degraded recipe
health (RFC §11.3), favorite went SUSPECT only.

Clustering was useful: the 9 publish failures formed one cluster
(identical normalized signature), the probe its own. But the
cluster category showed UNKNOWN — the first diagnosis seen — hiding
that 8 of 9 were classified FLAKY.

## Fixes from this corpus

1. **FLAKY requires alternation.** Intermittent now means a pass
   *after* a failure in history. One initial pass followed by
   consecutive failures is a deterministic break, not flakiness.
   After the fix the 9 publish failures classify UNKNOWN (honest:
   evidence lacks the 422 cause) in one cluster of 9.
2. **Cluster category is majority vote**, not first-seen.
3. **DATA_ISSUE patterns** now include uniqueness conflicts
   (`must be unique`, `already exists`, duplicate title/slug/name/key)
   so evidence that does carry the backend rejection classifies
   correctly instead of UNKNOWN.

Regression tests in `tests/unit/evolution.test.ts` (18 tests):
Conduit-shaped history is not FLAKY, uniqueness conflict is
DATA_ISSUE, cluster majority category.

## Remaining gaps (honest)

- The publish evidence index does not record the backend 422
  response, so diagnosis cannot reach DATA_ISSUE from evidence
  alone. Framework support landed after this corpus snapshot:
  HTTP error status/body and page error text are recorded as capped,
  redacted evidence fields and included in diagnosis (PR #27).
  2026-12-22 real-Conduit follow-up:
  - **API probe closes the HTTP-error-evidence path on the real
    backend:** a duplicate-title probe (`examples/conduit/probes/duplicate-title-422/`)
    recorded `http_error_status: "422"` and
    `http_error_body: "{\"errors\":{\"title\":[\"must be unique\"]}}"`;
    `diagnose` returned primary **DATA_ISSUE** (0.85) from evidence
    alone. The probe assets stay outside `examples/conduit/project`
    so project knowledge/metrics are unchanged.
  - **Web publish 422 now reaches DATA_ISSUE via network error
    evidence:** the Conduit frontend throws on `data.errors.body[0]`
    while the backend returns `errors.title`, rendering `(empty page)`;
    the earlier evidence index had no `page_error_text` and `diagnose`
    returned FLAKY. Runner-web now captures the last failing Fetch/XHR
    response as capped, redacted `http_error_status` / `http_error_body`
    fields; rerunning the web flow recorded the real 422 body
    (`{"errors":{"title":["must be unique"]}}`) and `diagnose` returned
    primary **DATA_ISSUE** (0.80) from evidence alone even though the
    snapshot stayed `(empty page)`. Evidence/diagnosis and before/after
    provenance are in
    `examples/conduit/probes/duplicate-title-422/observations/`.
  - Remaining boundaries: `page_error_text` still only covers visible
    error lines; network capture is best effort for the last failing
    Fetch/XHR request. The CDN-Ionicons accessible-name drift found on
    this Mac (`"\uf12cNew Article"`, `"\uf141( 1 )"`) is now handled in
    runner-web: snapshot names strip private-use icon glyphs for
    `role_name`/`scope_semantic` matching and `role_name` extraction uses
    the resolved ref. Real publish/favorite regressions pass unchanged
    with glyphs present; evidence in
    `examples/conduit/probes/icon-cdn-portability/`.
- Assertion diagnoses attribute to the last passed step's recipe;
  correct here (publish), but heuristic.
- One real corpus, one app. Classification rules remain heuristic
  hypotheses with confidence, per RFC §11.
