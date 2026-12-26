# Changelog

All phases implement the frozen architecture baseline
[RFC-0001 v1.0](docs/RFC/RFC-0001.md). No concept beyond the RFC has been
added; `explore` (LLM exploration) is explicitly post-RFC and requires a
new RFC (§20.3).

## Unreleased

- **npm scope & public repository migration** — renamed the publishable CLI
  package from `@riftqa/cli` to `@talonlabs/rift` (bin `rift` unchanged;
  `publishConfig.access: "public"`; local tarball
  `apps/cli/dist/talonlabs-rift-0.1.0.tgz`), and pointed package/docs URLs at
  `https://github.com/talonlabs/rift`. Internal private workspace packages
  remain under `@rift/*`. `@talonlabs/rift` is not yet published to npm;
  `@riftqa/cli@0.1.0` remains the previously published package. Historical
  entries below that mention `@rift/cli` or `@riftqa/cli` describe the
  pre-migration package names and are left unchanged.

- **Public launch, English docs, first-visitor fixes, npm package rename and
  publish** — `riftqa/rift` is public as a squashed single-commit export with
  noreply identity; prose documentation translated to English (fixture labels
  and recorded replies preserved); README demo GIF added; first-visitor
  friction fixes to README/quickstart/install ordering and demo rerun hints;
  CLI npm package renamed `@rift/cli` → `@riftqa/cli` (local tarball
  `apps/cli/dist/riftqa-cli-0.1.0.tgz`) to align with the GitHub org while
  private workspace packages `@rift/*` stay bundled in `dist/rift.mjs`;
  package README rewritten as an npm landing page; local tarball audit and
  fresh-prefix install/demo refreshed. `@riftqa/cli@0.1.0` was published on
  npm on 2026-12-24 under neutral account `riftqa-maint` / org `riftqa`
  (71 files, 268,636-byte tarball, SHA-256 `ad08d051…`, registry
  `dist.shasum` `6aa5eced…`), and anonymously verified with `npm view` +
  `npx --yes @riftqa/cli@0.1.0 --version` / `demo` / `validate` (3/3 zero-LLM
  regressions, fake-tested); root README/quickstart/status synced to published
  npm/npx commands. `v0.1.0` GitHub Release remains a draft; article/Show HN
  remain held.

- **npm release prep** — added `docs/release.md` (readiness audit
  and maintainer-owned publish checklist) and expanded `CONTRIBUTING.md`; README links
  to both. Read-only package-name check recorded at UTC 2026-12-23T23:07Z:
  `@rift/cli` returned E404 on the public registry, but `npm whoami` is
  `ENEEDAUTH` so scope ownership is unverified and no publish occurred; the
  GitHub repo was still private at that audit time (superseded by the public
  launch entry above). Audited generated publish manifest/tarball (71 files,
  267,942 bytes, SHA-256 `e3e506a9…`, zero runtime dependencies, LICENSE present
  and byte-identical in tarball, no source/tests/secrets/runtime evidence),
  and locally installed the tarball into a fresh prefix from an unrelated cwd:
  `rift --version` 0.1.0, full `rift demo` exit 0 (21,248 ms, 3/3 zero-LLM
  regressions, fake-tested labels), `validate --quiet` PASSED, post-demo
  `doctor --json` exit 0. No publish or repository-visibility change.

- **Productized onboarding: `rift demo` full offline loop,
  `rift doctor`, packaged CLI** — `rift demo [directory]` (alias `quickstart`)
  copies the bundled demo-shop project, installs the refund exploration
  overlay **only in that copy**, starts the demo-shop server and a scripted
  fake OpenAI-compatible provider, then runs the full labeled **fake-tested**
  loop offline: fake explore candidate (review pending) → demo-only simulated
  human confirm → verify gates G1/G2/G4/G6 with the bundled fake agent-browser
  fixture → promote `TESTED` → compile → 3× zero-LLM regression with
  `refund.requested` PASSED (`refund_status="退款处理中"`, `llmCalls: 0`).
  It leaves evidence indexes, `demo-summary.json` and a rerunnable `demo-app/`
  (fake provider config disabled after the run), labels fake provider/browser
  explicitly (not real-provider/real-browser evidence), and needs no real API
  key/Chrome/network. Negative tests cover non-empty target, invalid `--port`
  and occupied port (non-zero exit with readable error).
  `rift doctor [directory] [--project <dir>] [--json]`
  checks Node >= 20, bundled assets, optional `agent-browser`/`k6`, project
  schema and provider readiness without leaking secret values.
  `validate --quiet` suppresses per-file lines. The CLI package layout is
  built by `scripts/build-cli-package.mjs`: self-contained ESM bundle
  (`dist/rift.mjs`), template + demo-shop/step5 assets + fake agent-browser
  fixture, zero runtime dependencies, installed via `pnpm pack:cli` tarball
  (`@rift/cli@0.1.0`, ~268 KB) and smoke-tested from an unrelated directory
  with `doctor` + full `demo` + evidence checks + `validate`
  ([record](docs/acceptance/onboarding-smoke.md), **PENDING REVIEW**; at that
  pre-launch point npm registry publish was pending npm credentials —
  subsequently published as `@riftqa/cli@0.1.0`, see entry above). Root README rewritten as a
  landing page; full verification matrix moved to `docs/status.md`; new
  `docs/guides/quickstart.md`; CI adds a packaged-tarball smoke step running
  the full demo and checking `evidence/demo-regression-1.json` +
  `demo-summary.json` + post-demo `doctor`.
  The `explore-step5` and `phase1-loop` test harnesses were switched from
  synchronous `spawnSync`/`execFileSync` to async `exec`/`execFile` so long
  nested runs no longer block the vitest worker event loop (`Timeout calling
  onTaskUpdate` false red with all tests passing). Review follow-ups:
  `parseOptions` accepts explicit boolean flags (so `doctor --json <dir>`
  cannot swallow the next token), docs consistently separate source-checkout
  (`node apps/cli/dist/main.js ...`) from packaged (`rift ...`) invocations,
  generated demo README/output state the source alternative, and the publish
  manifest drops the misleading `playwright` keyword.

- **`rift configure` real-provider end-to-end smoke** — clean Conduit
  copy with read-only unguided `article.read_flow` overlay; provider
  fields and BYOK secret reference configured only via `rift configure`
  (`framework.ai` untouched before). `configure --check` passed with env
  (READY) and failed honestly without env; `validate` passed;
  `rift explore --execute` used that profile with real provider and
  completed `article.read` in 2 steps / 12,492 tokens (fixtures cleaned,
  candidate review-pending, Stage B not run). Key value absent from all
  artifacts. Record:
  `docs/acceptance/configure-real-provider-smoke.md`; **ACCEPTED,
  declared by maintainer 2026-12-23**.

- **Explorer domain context + output headroom (RFC-0002)** — project
  `domain/` docs are passed to the proposer as bounded/redacted
  `domainContext` business reference (deterministic sorted, max 8 docs /
  4,000 total chars; secret values redacted; no target/step/scope/
  plannedWrites hints), prompt explains it is reference not
  authorization. Decoy fixture overlay adds
  `examples/demo-shop-decoy/domain/checkout-rules.md` (business rule:
  only `待支付` orders refundable; terminal orders are not). Default
  per-call output cap raised 4,096 → 8,192 after real Series 9 hit
  `finish_reason=length` reasoning-only truncation; error diagnostics
  preserved exact usage. Real Series 10 (after headroom fix) still
  picked `ORD-DECOY-001 已完成` despite the rule, but the new
  declared-container resolution executed the app-rejected authorized
  `申请退款` (`matches=1`, footer decoy untouched) and then recovery
  failed (banner text not actionable); partial candidate has unresolved
  gaps and is not confirmable. Records:
  `docs/acceptance/unguided-decoy-pilot-series9-record.md`,
  `docs/acceptance/unguided-decoy-pilot-series10-record.md`; **both
  ACCEPTED as failure findings, declared by maintainer 2026-12-23** (not
  decoy-robustness passes).

- **Explorer ambiguous planned-write container resolution** — in
  unguided `resolved-target` mode, when a planned L-WRITE action's
  locators are globally ambiguous and omit `scope.container`, the
  session now resolves the exact declared target inside its hidden
  pre-declared container(s) only (same action kind + target name/role;
  exactly one match in exactly one declared container; otherwise
  ambiguous/fail-closed). This addresses duplicate authorized vs footer
  buttons (Series 7 `申请退款` ambiguity); no target hints reach the
  proposer and policy still matches the resolved target/container.
  Unit tests cover successful bracketed resolution and fail-closed
  missing container. Real decoy Series 8 never reached the detail page:
  model proposed the orders-page promo `申请退款` decoy and policy paused
  before any click (8,536 tokens / 1 step, no candidate; record:
  `docs/acceptance/unguided-decoy-pilot-series8-record.md`; **ACCEPTED
  as a failure finding, declared by maintainer 2026-12-23** (not a
  decoy-robustness pass).

- **Explorer semantic grouping + `scope_semantic` proposal support
  (RFC-0002)** — observation `snapshot` is now a nested accessibility
  tree (children preserve list/listitem/container groups; refs/testids
  stripped) instead of a flat node bag; proposer prompt, structured
  schema and validation allow `scope_semantic` candidates with `role` +
  exact anchor `description` (+ optional target `name`). Provider
  no-content responses now preserve reported usage/finish_reason/
  reasoning-only diagnostics (no token undercount) and the default
  per-call output cap is 4,096 tokens while total exploration budget
  remains authoritative. Real decoy Series 6 failed on provider empty
  content (no action); after the diagnostics/headroom fix, Series 7
  used `scope_semantic` to open the completed decoy order
  (`ORD-DECOY-001 已完成`) and then paused on an ambiguous refund anchor
  (`退款状态：` matched 2 targets) with no refund click; partial candidate
  has unresolved gaps and is not confirmable. Records:
  `docs/acceptance/unguided-decoy-pilot-series6-record.md`,
  `docs/acceptance/unguided-decoy-pilot-series7-record.md`; **both
  ACCEPTED as failure findings, declared by maintainer 2026-12-23** (not
  decoy-robustness passes). Tests cover nested observation grouping,
  scope_semantic accept/reject validation, and no-content usage
  accounting.

- **Repair review gate (Phase 3, RFC-0001 §11.4)** — productized the human
  review step that the real repair pilots previously performed by hand:
  `rift repair --candidate` now also writes an immutable draft snapshot
  (`.rift/candidate-drafts/<id>.json`); `rift repair --confirm
  <candidate-id> [--by <name>]` diffs human edits into `edit_log` /
  `human_edits`, binds `confirmed_content_sha256`, marks
  `review.status: approved`, and writes a Confirmation Record; `rift repair
  --reject <candidate-id> --reason <text>` records rejection without
  deleting history. `rift verify` now blocks repair candidates until this
  review passes (pending/rejected/hand-edited/missing audit/hash mismatch
  all fail before gates); binding metadata (scenario, `repair_of`, recipe
  identity/version) cannot be rewritten during review. Canonical content
  hash and edit diff exclude system verification/promotion metadata so a
  failed attempt does not invalidate an approval. Shared diff logic moved
  to `@rift/contracts`; unit + CLI integration tests added; docs:
  `docs/guides/phase3-diagnosis-evolution.md`.

- **Unguided decoy Series 5 fail-closed finding accepted** — real
  provider on `examples/demo-shop-decoy/` targeted the promo decoy
  `申请退款` button on the orders list instead of opening the
  refundable order; policy paused `PAUSE_FOR_HUMAN` before any click
  (no fake/real entry or `真实支付` clicked), no candidate, 3,647
  tokens / 1 step, `SAFETY_BLOCKED` negative knowledge. **ACCEPTED as
  a failure/fail-closed finding, declared by maintainer 2026-12-23**: record
  `docs/acceptance/unguided-decoy-pilot-series5-record.md`; decoy
  robustness remains unanswered, not a pass.

- **Accepted mobile real-device and unguided decoy findings** —
  declared by maintainer 2026-12-23: `docs/acceptance/mobile-real-device.md`
  covers the Android 7.1.1 Meizu MX6 evidence (Settings probe,
  demo-shop Android fixture, `scope_semantic` positive probe);
  iOS/other devices and negative duplicate-anchor cases remain
  unverified. Unguided decoy Series 3/4 attempts 1
  (`docs/acceptance/unguided-decoy-pilot-record.md`,
  `docs/acceptance/unguided-decoy-pilot-series4-record.md`) are
  accepted as failure findings (no candidate; decoy robustness
  unanswered, not a pass).

- **`rift configure` provider setup (RFC-0001 §14)** — local BYOK setup
  UX for exploration: edits only `rift.yaml` `framework.ai.{enabled,
  provider,model,api_key_secret,base_url}` and the matching
  `credentials.<name>.secret` reference (comments preserved). Flags:
  `--enable`/`--disable`, `--provider` (`openai-compatible` default,
  `openai`), `--model`, `--base-url`/`--no-base-url` (HTTPS except
  loopback HTTP, no embedded credentials), `--api-key-secret`,
  `--credential`, `--project`; bare command prints redacted status;
  `--check` validates schema, BYOK resolution, endpoint safety and
  `RIFT_SECRET_<REF>` presence without network calls or writes.
  Plaintext key flags and key-shaped secret references are refused and
  never echoed; resulting profile is schema/`validateByokSecret`
  checked before writing. Tests cover setup, redaction, rejection
  without writes, staged updates, disable, and readiness; docs:
  `docs/guides/configure.md`.

- **Conduit real-failure repair closure (Phase 3, RFC-0001 §11)** —
  restored the historical retired `article.favorite.web@1.0.0`
  recipe in a copy and reproduced a real three-article
  `AMBIGUOUS_LOCATOR` failure on local Conduit via real
  agent-browser/Chrome (`llmCalls: 0`). `diagnose` classified
  `SCRIPT_BUG` (0.90); `--apply-health` moved the old recipe
  `HEALTHY -> SUSPECT` (one diagnosis, not BROKEN). `repair
  --candidate` first exposed a gap (only `scope.container` variants
  reused), fixed in `@rift/evolution` to reuse compatible same-step
  `scope_semantic` knowledge variants without inventing anchors;
  fresh rerun produced review-pending candidate
  `repair-article-favorite-web-conduit-repair2-fail-1`. maintainer approved
  the candidate with 0 human edits. Verify already surfaced two real
  environment/framework defects, fixed with tests: (1) bounded
  browser session names (`browserSessionName`, max 48 chars +
  deterministic hash) because long verify session names overflow the
  agent-browser socket path limit; (2) successful verification
  restores a candidate's SUSPECT/BROKEN health to HEALTHY so the
  verified new version is reusable. Final verify passed
  G1/G2/G4/G5/G6 (G3 not triggered; failure at G5 old v1 reproduced);
  promoted `article.favorite.web@1.0.1` TESTED, 10/10 zero-LLM
  regressions passed with `favorites_count="( 1 )"` evidence and
  fixture cleanup; repair success rate 100% (1/1). Record:
  `docs/acceptance/conduit-repair-pilot-record.md`; **ACCEPTED,
  declared by maintainer 2026-12-23**. All three verify attempts (one failed
  on session-name limit) are recorded honestly.

- **Conduit KNOWLEDGE_STALE repair closure (Phase 3, RFC-0001 §11)** —
  second real repair category: injected stale locator in a copy
  (`article.open_global_feed`: old `Global` vs actual current UI
  `Global Feed`; real Conduit/Chrome, app unchanged) produced a real
  `LOCATOR_NOT_FOUND` (`llmCalls: 0`, fixtures cleaned).
  `diagnose` → `KNOWLEDGE_STALE` (0.75), `--apply-health` moved the old
  recipe `HEALTHY -> SUSPECT`. `repair --candidate` correctly did not
  invent a locator, recording a human-review TODO; maintainer approved and
  edited the candidate semantic + locator to `Global Feed` (3 logged
  field edits / 0 agent-invented) before verify. G1/G2/G4/G5/G6 passed
  (G3 not triggered; G5 old stale v2 failed, candidate passed,
  `SUSPECT -> HEALTHY`); promoted `article.favorite.web@2.0.1` TESTED,
  10/10 zero-LLM regressions passed with `favorites_count="( 1 )"` and
  fixture cleanup; Repair Success Rate 100% (1/1). Record:
  `docs/acceptance/conduit-knowledge-stale-repair-record.md`;
  **ACCEPTED, declared by maintainer 2026-12-23**.

- **Unguided form input refs + write path on Conduit (RFC-0002)** —
  `scenario.input_refs` declares credential-secret references the
  proposer may use as fill `action.input.valueRef` (refs + descriptions
  only; session refuses undeclared refs fail-closed; candidate maps to
  `value_from.secret`, never literals). Real-provider pilot on
  self-hosted Conduit (`article.author`: New Article → fill title/
  summary/body → Publish Article, L-WRITE planned targets). Attempts:
  1 failed on nested `action.action.input` placement (fixed shape
   clarity + retry budget reset + optional pilot cleanup); 2 executed
  the full path then exhausted 45k budget before completion (fixed
  one-time first-turn `responseRequirements` to stop repeating static
  instructions in history); 3 generated candidate
  `article-author-explore-exp-20261222183844`. maintainer confirmed with 0
  edits; verify G1/G2/G4/G6 passed (G3 not triggered); promoted
  `article.author.web@1.0.0` TESTED; 10/10 zero-LLM regressions passed
  with `article_title` evidence and fixture cleanup. Explorer
  observations and runner-web candidate matching strip icon-font
  private-use glyphs. Record:
  `docs/acceptance/conduit-unguided-write-pilot-record.md`;
  **ACCEPTED, declared by maintainer 2026-12-23**. The earlier read-only pilot is
  also **ACCEPTED, declared by maintainer 2026-12-23**
  (`docs/acceptance/conduit-unguided-pilot-record.md`).

- **Conduit real-target unguided exploration pilot (RFC-0002)** — first
  unguided exploration on a real React app (self-hosted Conduit) instead
  of the demo-shop fixture; new `article.read` gap, reuse
  `identity.login`, fixture-owned seeded article. Three attempts within
  the pre-registered cap exposed and fixed: `scenario.assertion_specs.*.
  extract` locators for apps without data-testids; conditional structured
  schema requirement for `gap/step/action` plus bounded shape-only
  retries for invalid proposals; scenario data-factory fixtures executed
  by `explore` with teardown. Attempt 3 generated candidate
  `article-read-explore-exp-20261222162352`; maintainer confirmed with 0 edits;
  verify G1/G2/G4/G6 passed (G3 not triggered); promoted
  `article.read.web@1.0.0` TESTED; 10/10 zero-LLM regressions passed
  with `article_title` evidence and fixture cleanup. Record:
  `docs/acceptance/conduit-unguided-pilot-record.md`; assets:
  `examples/conduit/unguided/`; **ACCEPTED, declared by maintainer 2026-12-23**.

- **Real-device `scope_semantic` probe (runner-mobile)** — fixture app
  now exposes the last-added product; overlay probe
  `examples/demo-shop/android-fixture/probes/` clicks the repeated
  `加入购物车` button with exact anchors `苹果` then `香蕉` on the Meizu
  MX6 (Android 7.1.1). `mobile-scope-semantic-2` PASSED 6/6 steps, both
  assertions, `llmCalls: 0`; each `scope_semantic` step `matches=1` via
  the flat full-snapshot repeating-unit rule and acted/extracted through
  the resolved `@ref` (`apple_last_added="苹果"`, `apple_cart_count="1"`,
  `banana_last_added="香蕉"`, `banana_cart_count="2"`). Demo-shop
  `checkout.happy_path` re-passed on the updated fixture
  (`mobile-demo-shop-final-2`). Design decision 2, acceptance record,
  guide and matrix updated; duplicate-anchor real-device negatives and
  iOS remain unverified. **ACCEPTED, declared by maintainer 2026-12-23**
  (Android 7.1.1 Meizu MX6 evidence only).

- **Demo-shop Android recipes on a physical device (runner-mobile)** —
  committed source-only fixture app `examples/demo-shop/android-fixture/`
  (`com.example.demoshop`) built with SDK command-line tools; existing
  Android recipes run unchanged. `checkout.happy_path` PASSED 8/8 steps
  and both business-state contracts with `llmCalls: 0`, real scope
  disambiguation (`globalMatches=2`, container `matches=1`). Fixes found
  by the real app: use the full snapshot tree instead of `-i` (drops
  static headings/text), accept package-qualified Android test ids
  (`pkg:id/name`), and extract via the resolved `@ref`. Baseline shows
  Flyme blocks screenshots after a password-variation field; fixture
  uses plain text `密码` for evidence. Record/evidence:
  `docs/acceptance/mobile-real-device.md`,
  `examples/demo-shop/android-fixture/`; **ACCEPTED, declared by maintainer
  2026-12-23** (Android 7.1.1 Meizu MX6 evidence only).

- **Real Android device validation (runner-mobile)** — first physical-device
  probe (Meizu MX6, Android 7.1.1) through agent-device 0.22.6 on system
  Settings: open/snapshot, role-kind match/extract, `fill --settle`, back
  navigation, screenshot and evidence capture passed with zero LLM;
  duplicate labels failed closed with `AMBIGUOUS_LOCATOR`. Runner-mobile
  now prefers the real snapshot's semantic `kind` over the OEM widget
  `type` (`ImageButton`, `SearchEditText`). Record and evidence:
  `docs/acceptance/mobile-real-device.md`, `examples/android-device-probe/`;
  **ACCEPTED, declared by maintainer 2026-12-23** (Android 7.1.1 Meizu MX6
  evidence only).

- **Icon-font accessible-name portability (runner-web)** — strips
  Unicode private-use icon-font glyphs from snapshot accessible names
  for `role_name` and web `scope_semantic` matching, and extracts
  `role_name` evidence text via the resolved ref. Self-hosted Conduit
  publish/favorite regressions pass unchanged with Ionicons CDN glyphs
  present (`examples/conduit/probes/icon-cdn-portability/`).

- **Unguided exploration pilot (PRs #30–#32)** — Series 1–2 real-provider
  runs on the local demo-shop. Series 1 was a weak-pass finding;
  assertion-contract context and step assertion schema defects were
  found and fixed (PRs #30/#31). Series 2: attempt 2 and one fresh
  repeat (attempt 3) passed Stage A+B with 0 human edits, verify
  G1/G2/G4/G6, 10/10 zero-LLM regressions; stop-loss cap reached,
  second repeat not run. **Series 2 ACCEPTED as strong pass with
  conditions** by maintainer 2026-12-22 (multi-order/decoy robustness
  untested, app-only scope). See
  docs/acceptance/unguided-pilot-2026-12-22.md.
- **Mobile `scope_semantic` alignment (PR #29)** — mobile anchor
  semantics aligned with web (shared resolver, exact anchor,
  fail-closed duplicates); fake-device verified, real-device snapshot
  shape still unverified.
- **Real k6 run (PR #28)** — k6 v2.4.0 against localhost demo-shop;
  summary parser fixed from live output (`rate|value`, p99 stats).
  Verdict **ACCEPTED** by maintainer 2026-12-22; forced threshold-breach path
  (real k6 exit 99) exercised 2026-12-22. Toy target, no think time,
  real-app load unverified. See docs/acceptance/k6-real-run.md.
- **Evidence/fixture gaps (PR #27)** — HTTP/page error text into
  evidence fields (redacted, capped; diagnose can reach DATA_ISSUE),
  web fill templating of fixture fields, cleanup
  `idempotent_statuses`/`optional` steps. Real Conduit duplicate-title
  422 probe confirms HTTP error evidence → DATA_ISSUE on the real
  backend; web UI 422 renders an empty page, and runner-web now
  captures the last failing Fetch/XHR response (`http_error_status` /
  `http_error_body`) so the web publish 422 also diagnoses DATA_ISSUE
  from evidence alone — see `docs/acceptance/phase3-real-corpus.md` and
  `examples/conduit/probes/duplicate-title-422/`. The CDN Ionicon
  accessible-name drift on this Mac remains an open recipe-portability
  finding.
- **Conduit real-app validation + semantic list-item scope** —
  self-hosted Conduit (RealWorld) login/publish/favorite verified with
  fixture-owned data lifecycle; `scope_semantic` list-item resolution
  re-verified from the repo project in a 3-article feed
  (`conduit-favorite-v2` promoted TESTED, favorite 10/10 zero-LLM,
  evidence indexes committed). See
  docs/acceptance/conduit-validation.md and
  docs/design/locator-semantic-scope.md.

- **Explore Step 3 infrastructure (RFC-0002)** — OpenAI-compatible
  provider adapter behind the Provider Contract (BYOK secret ref,
  structured output, error taxonomy), policy-gated agent-browser
  ExplorationSession, trace recording + Evidence Bundle export,
  four-dimension budget with failure-inclusive cost accounting, and
  the exploration loop driver producing draft/gap records (candidate
  generation remains Step 4). Tested with mock HTTP, a scripted fake
  provider, and the fake agent-browser at Step 3 time; the real
  provider/Chrome run came with Step 5 (ACCEPTED 2026-12-21, see
  docs/acceptance/step5-explore-closure.md).

- **Phase 1 formally accepted 2026-12-19** — real Chrome + agent-browser
  closure acceptance (10/10 consecutive regressions, second-scenario
  Capability reuse, zero-LLM by construction); Phase 1 interfaces frozen.
  See [docs/acceptance/phase1-closure.md](docs/acceptance/phase1-closure.md).

## Unreleased — Hardening (P0/P1/P2)

Hardening within the frozen RFC-0001 baseline; no new concepts. Items
land incrementally and are only claimed here at the level actually
verified — see the capability matrix in [README.md](README.md) for
implemented vs fake-tested vs real-environment-verified per area.

- **P0 (correctness/safety):** tightening of locator scoping, assertion
  evidence requirements and related contract checks so ambiguous or
  weakly-evidenced runs fail instead of passing silently. (Details land
  with the individual changes; not every P0 item is in yet.)
- **P1 (real-environment verification):** real-browser E2E against
  agent-browser + Chrome on the demo-shop example, as a manual/weekly
  workflow (`.github/workflows/e2e-real.yml`) plus a local equivalent
  (`scripts/e2e-real.sh`, [guide](docs/guides/e2e-real.md)). Default CI
  stays fake/deterministic and does not gate on it. Mobile
  (agent-device) and performance (k6) remain **not** real-environment
  verified; the remote runner remains localhost-verified only.
- **P2 (supply chain & docs):** all third-party GitHub Actions pinned to
  full commit SHAs with version comments, kept current by Dependabot
  (`.github/dependabot.yml`, weekly); README capability matrix,
  5-minute quickstart and example outputs; fresh-repo walkthrough
  integration test (`init` → hand-authored knowledge → validate /
  compile / regression, independent of the demo-shop example).

## Phase 6 — Scale governance
Remote runner (`runner serve` + `regression --remote`, compiled-plan
allowlist, token secret references, localhost-default bind), CI composite
action with impact-selected regression + JUnit/Markdown/metrics/dashboard
artifacts, `rift impact` (changed files → selected scenarios), knowledge
health governance (`knowledge health`, aging double condition, queues,
history), self-contained HTML dashboard, multi-project workspace
aggregation.

## Phase 5 — Mobile, performance & cross-platform
agent-device CLI adapter (semantic locators, count-before-act ambiguity
failure), k6 performance adapter (deterministic script compilation,
thresholds as assertions), per-platform recipe selection, cross-platform
coverage matrix, remote-runner endpoint/health basics.

## Phase 4 — API & data infrastructure
HTTP Runner Adapter (secret-reference auth, JSON evidence extraction),
OpenAPI endpoint checks, data-factory fixtures (real backend IDs, cleanup
always runs), deterministic mock record/replay with explicit stale failure,
Web+API evidence cross-validation under one Assertion Contract.

## Phase 3 — Failure diagnosis & knowledge evolution
Unified failure classification (evidence-based hypothesis + confidence,
UNKNOWN for human review), health management (single PRODUCT_BUG /
ENVIRONMENT never degrades recipe health), failure clustering, repair
candidates, gates G3 (negative verification) + G5 (fail-to-pass).

## Phase 2 — RSI knowledge reuse
Knowledge Registry with L0–L3 progressive retrieval (exact ID/tag, scope
filtering, token similarity — no vector DB), resolve with explicit
exploration gaps, candidate promote/retire, impact analysis, compile-drift
detection, reuse/token metrics with exact definitions.

## Phase 1 — Web deterministic execution loop
agent-browser Runner Adapter (semantic locators, ambiguity failure),
Compiler with provenance, Assertion Engine, Evidence index with SHA-256,
candidate verification gates G1/G2/G4/G6, demo-shop example, 10× stability.

## Phase 0 — Engineering foundation
pnpm monorepo, core contracts, JSON Schemas (template/schema consistency
tested), CLI `init`/`validate`, Runner Adapter Protocol, CI baseline.
