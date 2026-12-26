# RIFT verification status and capability matrix

This page preserves RIFT's evidence-first claims and their boundaries. The
short version lives in the [README](../README.md): claims are labeled
**implemented**, **fake-tested**, or **real-environment-verified**, and nothing
else is claimed.

## Capability matrix — what is actually verified

Three different claims, kept separate on purpose:

- **Implemented** — the code and CLI surface exist.
- **Fake-tested** — covered in CI by deterministic fake CLIs/fixtures
  (`tests/fixtures/fake-*.mjs`), no network, device or browser.
- **Real-environment-verified** — actually run against the real external
  system named in the notes. Anything else is **not** claimed.

| Capability | Implemented | Fake-tested | Real-environment-verified | Notes |
|---|:---:|:---:|:---:|---|
| Web (agent-browser) | ✅ | ✅ | ✅ | **Phase 1 ACCEPTED** 2026-12-19 ([closure report](acceptance/phase1-closure.md)): real agent-browser 0.45.1 + Chrome 159 on `examples/demo-shop`, 10/10 consecutive real regressions, second-scenario Capability reuse, zero LLM. Re-checked by the weekly/manual [real-browser E2E](guides/e2e-real.md), not by default CI. Also verified on self-hosted Conduit (RealWorld) on localhost (login/publish/favorite, fixture-owned data, 10/10 zero-LLM regressions; [record](acceptance/conduit-validation.md)) — self-hosted, not a hosted third-party site. A hosted third-party read-only pilot (Sauce Demo) paused fail-closed on an ambiguous accessible name (2 matches in scope) before any click: 1/2 attempts, 7,225 tokens, no candidate, **FAILURE FINDING — PENDING REVIEW — NOT ACCEPTED** ([record](acceptance/saucedemo-unguided-pilot-record.md)) |
| Mobile (agent-device, iOS/Android) | ✅ | ✅ | ⚠️ Android fixture + probes only | **Real-device verified on Android only** 2026-12-22 on a physical Meizu MX6 (Android 7.1.1) via agent-device 0.22.6: Settings probe, existing demo-shop Android `checkout.happy_path` via the source-only `examples/demo-shop/android-fixture/` (8/8 steps, both contracts, container scope disambiguation, zero LLM), and the real-device `scope_semantic` positive probe (anchors 苹果/香蕉 each hit their own repeated 加入购物车 button; [record](acceptance/mobile-real-device.md), **ACCEPTED, declared by maintainer 2026-12-23**, Android 7.1.1 Meizu MX6 evidence only). iOS, other OEM/Android versions and negative duplicate-anchor `scope_semantic` cases remain unverified on real hardware (covered by fake/unit tests only). Flyme needs a monkey pre-launch (shell `am start` fails for data apps) and a plain-text fixture password for screenshot evidence. Example mobile recipes stay `TESTED` with fake provenance, never `STABLE` |
| API (HTTP, OpenAPI, mocks, data factory) | ✅ | ✅ | ⚠️ local only | Verified against the real local demo-shop HTTP server (`/api` on 127.0.0.1). Not verified against any third-party/production API |
| Performance (k6) | ✅ | ✅ | ⚠️ localhost only | **ACCEPTED** by maintainer 2026-12-22: real k6 v2.4.0 run against self-hosted demo-shop 2026-12-21 ([record](acceptance/k6-real-run.md)); found+fixed v2 summary `value` rate shape and missing p(99); forced threshold-breach path exercised 2026-12-22 (real k6 exit 99, evidence index). Toy in-memory target, no think time, and real-app load remain unvalidated |
| Remote runner | ✅ | ✅ | ⚠️ localhost only | Compiled-plan execution over HTTP verified on localhost; no remote host, TLS or multi-host deployment verified. Cancellation is cooperative (current adapter segment finishes) |
| Knowledge / RSI (registry, L0–L3 retrieval, resolve/impact, metrics, drift) | ✅ | ✅ | ✅ example project | **Phase 2 ACCEPTED** 2026-12-19 ([closure report](acceptance/phase2-closure.md)): cross-scenario reuse real-browser verified, candidate lifecycle + gates, compile drift, reuse policy (SUSPECT/BROKEN never reused as trusted). Deterministic and offline by construction; no external service involved |
| Diagnosis & evolution (classification, health, clustering, repair, G3/G5) | ✅ | ✅ | ⚠️ local Conduit only | Calibrated on the real Conduit failure corpus (34 evidence files; FLAKY misattribution found and fixed, [record](acceptance/phase3-real-corpus.md)); **real repair closures** on local self-hosted Conduit: (1) historical favorite v1 ambiguity → SCRIPT_BUG → repaired candidate (scope_semantic variant reused, review approved) → verify G1/G2/G4/G5/G6 → promote v1.0.1 TESTED → 10/10 zero-LLM regressions ([record](acceptance/conduit-repair-pilot-record.md), **ACCEPTED, declared by maintainer 2026-12-23**); fixes exposed: bounded browser session names and verified candidate health restoration; (2) injected stale locator (`Global` vs current `Global Feed`) → KNOWLEDGE_STALE → review-edited candidate (`human_edits: 3`) → verify G5 → promote v2.0.1 TESTED → 10/10 zero-LLM regressions ([record](acceptance/conduit-knowledge-stale-repair-record.md), **ACCEPTED, declared by maintainer 2026-12-23**). Broader corpus/targets still lacking; diagnoses are hypotheses with confidence, never facts |
| CI / governance (composite action, impact selection, reports, dashboard, workspace) | ✅ | ✅ | ⚠️ structural | `ci.yml` smoke steps run the real CLI; the composite action and template workflow are exercised structurally, not yet by a published/vendored release on GitHub. Third-party actions are SHA-pinned with Dependabot updates |
| CLI packaging & onboarding | ✅ | ✅ | ✅ npm published + anonymous npx demo | `rift demo` runs the offline fake-tested full loop on built-in demo-shop: scripted fake provider explores `checkout.refund` → review-pending candidate → demo-only confirm gate → verify gates G1/G2/G4/G6 with bundled fake agent-browser → promote TESTED → 3× zero-LLM regression with `refund.requested` PASSED (`llmCalls: 0`) + `demo-summary.json`; no real API key/Chrome/network. `rift doctor` checks environment/project/provider. `@riftqa/cli@0.1.0` is published on npm (2026-12-24, neutral maintainer `riftqa-maint`, org `riftqa`; 268,636-byte tarball, 71 files, SHA-256 `ad08d051…`, anonymously verified via `npm view` / `npx --yes @riftqa/cli@0.1.0 --version` / `demo` / `validate`; 3/3 zero-LLM regressions, offline fake-tested). Local tarball smoke record ([record](acceptance/onboarding-smoke.md), pre-rename `@rift/cli`, **PENDING REVIEW**) and full release audit in [docs/release.md](release.md). The publishable package is now `@talonlabs/rift`; its npm publication is pending |

`explore` (LLM exploration) is implemented under
[RFC-0002](RFC/RFC-0002-explore.md) (separate from RFC-0001 phases): `rift explore` dry-run by
default, `--execute` explores only unresolved gaps (reuse-first), candidates stay review-pending
until candidate-specific human confirmation (`--confirm` / `--reject`), with `rift explore export
<candidate-id>` for self-contained evidence bundles. Step 5 has a recorded real-provider run on the local demo-shop (guided intent, hash-bound
confirmation with zero human edits, verify gates passed, 10/10 zero-LLM regressions; see
[Step 5 closure record](acceptance/step5-explore-closure.md)) — **ACCEPTED**, declared by
maintainer on 2026-12-21. The unguided pilot (business goal only, plannedWrites hidden from the proposer;
[guide](guides/explore-unguided.md)) ran Series 1–2 on the local demo-shop. Series 1
was a weak-pass finding (superseded); Series 2 was **ACCEPTED as strong pass with conditions**
by maintainer on 2026-12-22 (one fresh repeat succeeded within the stop-loss cap, second repeat not
run, app-only scope; see
[pilot record](acceptance/unguided-pilot-2026-12-22.md)). A hosted third-party
read-only pilot on Sauce Demo (`product.view_flow`, gap `product.view`) was
attempted on 2026-12-23: 1/2 attempts, 7,225 tokens, 1 step; exploration paused
fail-closed on an ambiguous target (2 matches in scope) before any click or
policy evaluation, produced no candidate, and remains **FAILURE FINDING —
PENDING REVIEW — NOT ACCEPTED**
([record](acceptance/saucedemo-unguided-pilot-record.md)); no hosted
third-party success exists yet. Later unguided decoy Series 3–10 (2026-12-23) are all **ACCEPTED failure
findings**, not a decoy-robustness pass: invalid proposal shapes (3/4), promo-decoy target
paused before click (5/8), provider empty content or reasoning-only output-cap truncation
(6/9), and `scope_semantic`/domain-context attempts that still selected/completed the decoy
order or failed recovery (7/10); decoy robustness remains unproven. Exploration policy
vocabulary is project-declared per environment
(`exploration.policy` in `rift.yaml`: deny/write/read terms, read roles/paths); L-READ requires a
positive determination, undeclared interactions pause UNKNOWN. Provider/model/base URL and BYOK
secret-reference setup is handled by `rift configure` (never a plaintext key; see the
[configure guide](guides/configure.md)).
The first real-target unguided pilot on self-hosted Conduit (new
`article.read` gap, `examples/conduit/unguided/`, real provider) was
confirmed by maintainer with 0 edits, passed verify gates and 10/10 zero-LLM
regressions; its record `docs/acceptance/conduit-unguided-pilot-record.md`
is **ACCEPTED, declared by maintainer 2026-12-23**. A second real-target
unguided write-path pilot (`article.author`: declared `input_refs` for
three form fills + `Publish Article`, L-WRITE) was confirmed with 0
edits, passed verify gates and 10/10 zero-LLM regressions; its record
`docs/acceptance/conduit-unguided-write-pilot-record.md` is
**ACCEPTED, declared by maintainer 2026-12-23**.


## What each phase added


- **Phase 0** — engineering foundation: pnpm monorepo, contracts, JSON Schemas, `init`/`validate`, CI.
- **Phase 1** — Web deterministic loop: agent-browser adapter (semantic locators, count-before-act
  ambiguity failure), compiler with provenance, assertion engine, evidence, gates G1/G2/G4/G6.
  **ACCEPTED** 2026-12-19 — see [Phase 1 closure report](acceptance/phase1-closure.md);
  Phase 1 interfaces (adapter contract, semantic locator, assertion contract, evidence index)
  are frozen there.
- **Phase 2** — RSI knowledge reuse: registry with L0–L3 retrieval (no vector DB), resolve with
  explicit exploration gaps, promote/retire, impact analysis, compile-drift detection, exact metrics.
- **Phase 3** — diagnosis & evolution: evidence-based failure classification (UNKNOWN stays visible),
  health management, clustering, repair candidates, gates G3 + G5.
- **Phase 4** — API & data: HTTP adapter with secret-reference auth, OpenAPI checks, data-factory
  fixtures (cleanup always runs), deterministic mock record/replay, Web+API cross-validation.
- **Phase 5** — mobile, performance & cross-platform: agent-device adapter, k6 adapter with
  thresholds as assertions, per-platform recipes + coverage matrix, remote-runner health basics.
- **Phase 6** — scale governance: remote runner (allowlist-validated compiled plans, token secret
  references), CI composite action with impact-selected regression and report artifacts, knowledge
  health governance, self-contained dashboard, multi-project workspace aggregation.


## Status


**All RFC-0001 phases (0–6) are implemented.** Implemented commands: `init`,
`validate`, `compile` (+ `--check` drift detection), `regression` (zero LLM,
TESTED/STABLE only, `--remote` dispatch), `verify` (G1/G2/G3/G4/G5/G6 as
applicable, UNVERIFIED → TESTED, attempts recorded),
`knowledge index|list|inspect|resolve|impact|promote|retire|health`,
`diagnose`, `repair --candidate|--confirm|--reject` (RFC §11.4 review
gate enforced by verify), `metrics`, `api check`,
`mock record|replay|check`, `runner health|serve`, `impact`, `report`
(JUnit/Markdown), `dashboard`, and `workspace list|validate|metrics`;
`--platform` selects web/ios/android/api/performance recipes. See
[CHANGELOG.md](../CHANGELOG.md) and the capability matrix above for what is
implemented vs fake-tested vs real-environment-verified.

## Example outputs

Illustrative output from the demo-shop example project (real formats, trimmed; exact counts grow
as the example gains scenarios — definitions in
[Phase 2](guides/phase2-knowledge-reuse.md#metrics-rfc-84--exact-definitions)):

```console
$ rift knowledge resolve checkout.cart_ready --project examples/demo-shop/project
▶ resolve checkout.cart_ready (platform web): 2 capability refs
  ✓ reused identity.login -> identity.login.web@1.0.0 lifecycle=STABLE health=HEALTHY (known step, no exploration needed)
  ✓ reused cart.add_item -> cart.add_item.web@1.1.0 lifecycle=STABLE health=HEALTHY (known step, no exploration needed)
  cross-platform coverage (Phase 5):
    identity.login: web=identity.login.web(STABLE) ios=identity.login.ios(TESTED) android=identity.login.android(TESTED) api=identity.login.api(STABLE) performance=GAP(missing_recipe)
    cart.add_item: web=cart.add_item.web(STABLE) ios=cart.add_item.ios(TESTED) android=cart.add_item.android(TESTED) api=cart.add_item.api(STABLE) performance=GAP(missing_recipe)
✓ resolve: zero gaps — all 2 known steps reuse existing knowledge; no exploration needed
```

```console
$ rift knowledge impact identity.login.web --project examples/demo-shop/project
impact identity.login.web (recipe)
  capabilities: identity.login
  recipes: identity.login.web
  affected scenarios: account.view_orders, checkout.cart_ready, checkout.cross_validated, checkout.happy_path, checkout.with_factory
  assertions: identity.authenticated
  candidates: -
```

```console
$ rift metrics --project examples/demo-shop/project
RIFT metrics (platform web)
  counts: scenarios=7 capabilities=6 recipes=15 assertions=6 candidates=1 domain=1 evidenceRuns=0
  capability refs: total=19 resolved=19 gaps=0
  Knowledge Reuse Rate: 84.2% (16/19)
  Exploration Ratio: 0.0% (0/19)
  Cache Hit Rate: 100.0% (19/19)
  Knowledge Coverage: 100.0% (6/6)
  Token per Scenario: n/a (no exploration tokens recorded in evidence/candidate/negative-knowledge files; regression 0)
  Regression LLM Calls: 0 (compile/regression/verify code paths make no LLM calls (RFC §14); exploration is a separate, explicit flow)
  Verification Success Rate: n/a (0/0) candidates passed of candidates with recorded attempts (attempts=0, passedAttempts=0)
  Recipe Reuse Count:
    identity.login.web (capability=identity.login, platform=web, lifecycle=STABLE): 5 [account.view_orders, checkout.cart_ready, checkout.cross_validated, checkout.happy_path, checkout.with_factory]
    …
```

Nothing is estimated: absent data (exploration tokens, verification attempts) is reported as
`n/a`, and regression LLM calls are 0 by construction.

