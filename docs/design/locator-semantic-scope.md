# List-item semantic scope — design evaluation (2026-12-21)

Status: **web semantics implemented, merged (PR #25), and verified
from the repo on Conduit (favorite v2 promoted TESTED); mobile
aligned to the same anchor semantics (fake-device verified, real
device still unverified); explorer proposer guidance partially
implemented (nested observation tree + `scope_semantic` proposal
support, 2026-12-23) — real decoy use remains a failure finding (wrong
order selected/ambiguous anchor, series 7).**
No schema or frozen-contract change: the prototype defines web
semantics for the already-whitelisted `scope_semantic` strategy,
which runner-web previously did not implement (probe returned 0).

## Problem

`scope.container` is a `data-testid`. Real apps often have none, and
global role+name is ambiguous across list items. Conduit favorite
was retired for exactly this: two `( 0 )` buttons, no per-article
container, mutable-count anchor rejected by G4.

## Options evaluated

| Option | Verdict |
| --- | --- |
| Semantic container (ancestor with heading/text) | Necessary but **insufficient**: Conduit article header (author + favorite) and title link are siblings; no article ancestor exists below the whole feed. |
| Relative locator (nearest/preceding/following) | Direction is layout-dependent; preceding-sibling and following-sibling both look plausible in Conduit (next item's header). Needs an explicit direction declaration to be honest. |
| List-item scope by stable text anchor | **Chosen**: anchor = item title heading; block = container subtree if present, else repeating sibling unit. |
| Project anchor convention (require testids) | Not available on third-party apps; remains the preferred option where the project controls the DOM. |

## Prototype semantics

```yaml
- strategy: scope_semantic
  role: button
  description: Seeded article for favorite   # exact anchor name
  # name: optional exact target name
```

Resolution over the agent-browser snapshot tree
(`packages/contracts/src/semantic-scope.ts`, shared by runner-web
and explorer so exploration/regression resolve identically):

1. **Container**: smallest ancestor subtree of the anchor with
   exactly one target and no other anchor (card/listitem/row).
2. **Repeating sibling unit**: anchor's ancestor child belongs to a
   run of ≥2 structurally identical sibling units (signature =
   role + descendant roles to depth 2); that unit is the block.
   Alignment phase (header+title vs title+next-header) is chosen by
   longest identical-unit run (equal run length prefers the shorter
   period); a tie at the same run length and period between different
   targets fails closed. Repetition is the evidence that distinguishes
   an item's own header from the next item's.
3. Duplicate anchors, 0 or >1 targets in block, conflicting
   resolutions: ambiguous / not found. Never first-match.

Extract note: an extract candidate should carry the expected
post-action `name` (e.g. `( 1 )`) so locate polls until the UI
updates; without it, extract can read the pre-click value
(observed 3/10 stale reads, click itself correct).

## Real evidence (Conduit, self-hosted, 2026-12-21)

Prototype figures below were local work-copy observations. They have
since been superseded by a repo-reproducible run (2026-12-21):
multi-article feed fixtures (`conduit.feed_alpha`/`conduit.feed_beta`)
are in the repo, `conduit-favorite-v2` was verified from
`examples/conduit/project` (`conduit-fav3-verify`, G1 5/5,
`scope_semantic matches=1`), promoted to `article.favorite.web@2.0.0`
TESTED replacing the RETIRED v1, and `article.favorite_flow` ran
10/10 zero-LLM regressions with evidence indexes committed
(58 files, sha256 in `evidence-index.json`). See
docs/acceptance/conduit-validation.md.

- verify `scope-v2-verify-3`: G4/G6 pass, G1 5/5 unique,
  `scope_semantic matches=1`, favorites_count `( 1 )`, PASSED.
  Evidence sha256
  `c40ddcca945e84b688219a51f1564eb4676f63995b8d9634ccd00d703e12a954`.
- regression `scope-v2b-regression-1..10`: **10/10 PASSED**,
  `llmCalls: 0`, fixture teardown HTTP 204 each run, Alpha/Beta
  untouched (favoritesCount 0 after). First attempt without
  extract `name` was 7/10 (stale extract, above).
- Earlier honest failures: at prototype time verify did not run
  scenario setup fixtures (seeded article absent → not found), which
  has since been fixed — `rift verify` now shares the regression
  scenario setup/teardown fixture lifecycle (RFC §13.2) and fails
  closed on setup or teardown failure; phase ambiguity before the
  longest-run rule was ambiguous (fail-closed).
- Repo-side verification now includes unit tests for the resolver
  (duplicate anchors fail closed even when one anchor resolves,
  asymmetric container/repeating-unit cases), a runner-web contract
  test for probe/click/post-click extract with the fake scope browser,
  and an explorer test for `scope_semantic` inside a container-scoped
  snapshot.

## Decisions (updated 2026-12-21)

1. **Web semantics — resolved in use by the merged PR #25 and the
   repo-verified favorite v2.** `scope_semantic` keeps
   `description` = exact anchor accessible name and `role` (+ optional
   exact `name`) = target; no `within:` field or RFC amendment was
   added. Reopen with a new design note only if a future case needs a
   different anchor/target relationship.
2. **Mobile `scope_semantic` — aligned (2026-12-21).** The old
   own-text substring meaning (which would act on the anchor itself
   via `text=<description>`) is removed. Runner-mobile now resolves
   the same definition: exact anchor `description` + target
   `role`/optional `name`, fail-closed on duplicate anchors or
   0/>1 targets. Nested snapshots run the shared contracts tree
   resolver; flat snapshots use container groups, then the shared
   repeating-unit rule over the node sequence (a lone anchor+target
   pair without repetition or container does not resolve). No
   agent-device selector expresses anchor scope, so act/extract use
   the resolved runtime `@ref` only and refuse without one. Mobile
   name matching stays case-insensitive; anchor matching is exact,
   never substring. Verified against the fake agent-device fixture
   (anchored press hits only its item). Real-device shape verified
   2026-12-22 on the Meizu MX6 (Android 7.1.1) through the fixture probe
   `examples/demo-shop/android-fixture/probes/`: the flat full snapshot
   (`data.nodes`, no nested children) resolved anchors `苹果`/`香蕉` to
   their repeated `加入购物车` buttons via the repeating-unit rule and
   acted/extracted through the resolved `@ref` (`mobile-scope-semantic-2`,
   6/6 steps, zero LLM; `probes/evidence/mobile-scope-semantic-2.json`).
   Real-device duplicate-anchor negatives, nested real trees and iOS
   remain unverified (covered by fake/unit tests only).
3. **Promote `conduit-favorite-v2` — done (2026-12-21).** Re-verified
   from `examples/conduit/project` in a fixture-owned 3-article feed
   and promoted to `article.favorite.web@2.0.0` TESTED (never
   auto-STABLE); see docs/acceptance/conduit-validation.md.
4. **Explorer proposer guidance — partially implemented (2026-12-23);
   remains open for item selection quality.** Observation `snapshot`
   is now a nested accessibility tree (`children` preserve
   `list`/`listitem`/container groups; refs/testids stripped), and the
   proposer prompt/schema/validation allow `scope_semantic` candidates
   with `role` + `description` (exact observed anchor name) +
   optional `name`. Real decoy Series 7 used this successfully to open
   a row (`ORD-DECOY-001 已完成` resolved uniquely and executed), but
   chose the completed decoy order instead of the refundable pending
   order, then used `退款状态：` as anchor for `申请退款` (resolved to 2
   matches, session paused fail-closed before any refund click). Series
   7 record: `docs/acceptance/unguided-decoy-pilot-series7-record.md`
   (**ACCEPTED as failure finding, declared by maintainer 2026-12-23**);
   Series 6 provider empty-content failure and diagnostic/headroom fix:
   `docs/acceptance/unguided-decoy-pilot-series6-record.md` (also
   **ACCEPTED as failure finding, declared by maintainer 2026-12-23**).
   Still open: model guidance/selection for the correct business item
   and unique action-container anchors. Follow-up (2026-12-23): when a
   planned L-WRITE is globally ambiguous and omits `scope.container`,
   the session now resolves the exact planned target inside its hidden
   declared container(s) only (unique match in one declared container;
   otherwise fail-closed). Unit-tested; real Series 8 never reached the
   detail page (model proposed the orders-page promo `申请退款` decoy
   and policy paused before any click): `docs/acceptance/unguided-decoy-pilot-series8-record.md`
   (**ACCEPTED as a failure finding, declared by maintainer 2026-12-23**).
   Follow-up domain context (2026-12-23): proposer receives bounded/
   redacted project domain docs; decoy fixture declares the
   `待支付`-only refund eligibility rule. Series 9 hit output-cap
   reasoning truncation (`finish_reason=length`) at 4,096; after cap
   raised to 8,192, Series 10 still selected the completed decoy order
   despite the rule (then new container resolution executed the
   app-rejected `申请退款` and recovery failed) —
   `docs/acceptance/unguided-decoy-pilot-series9-record.md` / `series10-record.md`
   (**both ACCEPTED as failure findings, declared by maintainer 2026-12-23**).
   Still open: model guidance/selection for the correct
   business item and recoverable navigation.
