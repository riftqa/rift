# RIFT

**Explore with AI, review with humans, verify behind gates. Regression runs with zero LLM calls.**

RIFT is an **evidence-first AI end-to-end testing framework**. For an unresolved
business capability, a model proposes a path; the proposal stays a review-pending
candidate until a human confirms it and explicit gates (G1–G6) pass. Promoted
knowledge is compiled into a plan, and later regression runs deterministically
with **zero model calls**. Promotion stops at `TESTED`; nothing becomes `STABLE`
automatically.

Current real-provider evidence is small and fully disclosed in the
[benchmark](docs/benchmark.md): on local and self-hosted fixtures, some unguided
explorations produced candidates that were confirmed, gated and passed 10/10
zero-LLM regressions; all 8 decoy series failed; the only hosted third-party
attempt failed closed and is pending review. The built-in demo is offline and
**fake-tested**.

[5-minute quickstart](docs/guides/quickstart.md) ·
[Verification status](docs/status.md) ·
[Benchmark](docs/benchmark.md) ·
[Guides](docs/guides/README.md) ·
[RFC-0001](docs/RFC/RFC-0001.md) ·
[RFC-0002 explore](docs/RFC/RFC-0002-explore.md) ·
[Changelog](CHANGELOG.md)

![RIFT demo: offline fake-tested pipeline walkthrough](docs/assets/demo.gif)

*Recorded from `pnpm demo /tmp/rift-demo`: scripted fake provider + fake
agent-browser, offline; npm preamble trimmed and idle waits shortened.*

## Try it in under 5 minutes

Requires Node.js >= 20. The built-in demo is **offline and fake-tested**: it
needs no API key, no Chrome and no network.

> **Package migration:** the publishable package is now `@talonlabs/rift`.
> It is **not yet published** to npm, so the `npx` / `npm install --global`
> commands below will work only after that publish. Until then, use the
> source checkout or the local tarball described under
> [npm package](#npm-package).

```bash
npx --yes @talonlabs/rift@0.1.0 demo /tmp/rift-demo
```

Or install the CLI globally (Node.js >= 20; pnpm is not needed):

```bash
npm install --global @talonlabs/rift
rift demo /tmp/rift-demo
```

From a source checkout (contributors; requires pnpm 10):

```bash
git clone https://github.com/talonlabs/rift.git
cd rift
pnpm install
pnpm build
pnpm demo /tmp/rift-demo
```

`rift demo` copies the bundled `demo-shop` project, installs the refund
exploration gap **only in that copy**, and walks the full loop in typically
well under 30 s on a developer machine (timing depends on the machine):

1. scripted **fake** provider explores the missing `order.request_refund`
   capability → candidate pending review;
2. demo-only simulated human confirmation of that exact candidate hash;
3. `verify` runs gates G1/G2/G4/G6 with the bundled **fake** agent-browser and
   promotes `UNVERIFIED → TESTED`;
4. knowledge promotion, compile, then **3× zero-LLM regression** with
   `refund.requested` business-state evidence (`llmCalls: 0`);
5. evidence indexes, `demo-summary.json` and a rerunnable `demo-app/` are left
   in `/tmp/rift-demo` (fake provider config is disabled again).

Actual output (trimmed, paths/ids elided; one local run):

```console
▶ RIFT demo: /tmp/rift-demo
▶ demo-shop serving on http://127.0.0.1:<port>/ (in-memory API + Web UI)
▶ labels: FAKE scripted provider + FAKE agent-browser fixture — offline
          pipeline walkthrough, NOT real-provider/real-browser evidence

━━ 1/6 validate project ━━
Validation PASSED

━━ 2/6 explore candidate (FAKE scripted provider; no real LLM) ━━
▶ explore plan for checkout.refund (env local)
  reused: identity.login (...), account.view_orders (...)
  gaps: order.request_refund [missing_recipe]
  exploration completed (3000 tokens, 3 steps)
✓ candidate order-request-refund-explore-... written (review pending)
  scripted provider calls: 3 (fake usage 800 in / 200 out per call)

━━ 3/6 simulated human review + confirm (demo-only fixture gate) ━━
  Demo-only: auto-confirming the fixture candidate as reviewer "rift-demo".
✓ confirmed order-request-refund-explore-... by rift-demo (0 human edit(s), hash ...)

━━ 4/6 verify gates with independent rerun (fake browser) ━━
  ✓ G4 dynamic-value rejection: no dynamic display value anchors a locator
  ✓ G6 assertion strength: identity.authenticated:business_state, orders.listed:business_state, refund.requested:business_state
  ...
  ✓ assertion refund.requested (business_state): business state evidenced (refund_status="退款处理中")
  ✓ G1 uniqueness: 7 located steps each matched exactly 1 element in scope
  ✓ G2 independent rerun: fresh-session compile+execute+assert passed (run demo-verify)
✓ verify PASSED: candidate ... lifecycle UNVERIFIED -> TESTED

━━ 5/6 promote verified knowledge + compile ━━
✓ promoted candidate ... -> recipe order.request_refund.web@1.0.0 (TESTED)

━━ 6/6 zero-LLM regression ×3 (fake browser, offline) ━━
  ✓ assertion refund.requested (business_state): business state evidenced (refund_status="退款处理中")
✓ regression PASSED: checkout.refund

✓ demo complete in 23487 ms — 1 fake explore → verify gates → 3/3 zero-LLM regressions
  labels: FAKE scripted provider + FAKE agent-browser; offline pipeline walkthrough
```

The fake provider and fake browser labels are deliberate: this proves the
product flow deterministically and offline, not real-LLM or real-browser
exploration. Real-environment evidence lives in
[`docs/status.md`](docs/status.md).

The built-in demo uses the **guided** Step 5 overlay (`mode: guided` in the
full output: planned writes are shown to the scripted proposer); unguided
exploration is covered in the [benchmark](docs/benchmark.md). Chinese UI and
state strings in the output (e.g. `申请退款`, `退款处理中`) are the demo-shop
fixture's own labels, kept verbatim so locators and business-state assertions
match them. The demo target must be a fresh, empty directory; pass a new path
to rerun it.

Check your environment and start your own project:

```bash
npx --yes @talonlabs/rift@0.1.0 doctor --project /tmp/rift-demo
npx --yes @talonlabs/rift@0.1.0 init /tmp/my-tests --name my-project
npx --yes @talonlabs/rift@0.1.0 validate /tmp/my-tests
```

With a global install, replace `npx --yes @talonlabs/rift@0.1.0` with `rift`; from
a source checkout, use `node apps/cli/dist/main.js ...` from the repository
root.

### npm package

The publishable package is now `@talonlabs/rift` (bin `rift` unchanged). It is
**not yet published** to npm; npm publication waits for maintainer approval.
Until then, install from a source checkout (above) or from the local tarball
`pnpm pack:cli` builds (`apps/cli/dist/talonlabs-rift-0.1.0.tgz`, zero runtime
dependencies, with the project template, demo-shop assets, Step 5 overlay and
offline fake agent-browser fixture bundled):

```bash
pnpm pack:cli
npm install --global apps/cli/dist/talonlabs-rift-0.1.0.tgz
cd /tmp && rift demo
```

The previously published `@riftqa/cli@0.1.0` (2026-12-24) remains on
[npm](https://www.npmjs.com/package/@riftqa/cli) under its old name.

## What just happened

- **Explore only the gap.** Reused knowledge (`identity.login`,
  `account.view_orders`) runs deterministically; the scripted provider proposes
  the three missing refund steps and produces a review-pending candidate.
- **Review gate stays explicit.** The demo auto-confirms this exact fixture
  candidate hash as `rift-demo`; real projects require a human to review and
  run `rift explore --confirm <id>` (or `--reject --reason`).
- **Gates decide trust.** `rift verify` checks G4 dynamic-value rejection, G6
  assertion strength, G1 uniqueness and G2 independent rerun; promotion is
  `UNVERIFIED → TESTED` only, never automatic `STABLE`.
- **Zero LLM in regression.** After promotion + compile, 3 regressions run with
  the fake browser fixture; every evidence index records `llmCalls: 0` and
  links artifacts by URI + SHA-256 with `refund.requested` passing on extracted
  `refund_status="退款处理中"`.
- **Labels are honest.** `rift demo` is explicitly fake-tested/offline; real
  BYOK exploration and real browser runs are separate, opt-in flows.

## Why RIFT

| Typical AI test workflow | RIFT |
|---|---|
| LLM called on every run / flaky by construction | LLM used only for explicit exploration; regression is zero-LLM |
| Generated tests are trusted immediately | Human confirmation + gates G1–G6 before promotion |
| Regenerated outputs, hard to audit | Compiled plans + evidence indexes with SHA-256 references |
| Failures become rerun attempts | Failure diagnosis, health lifecycle, repair candidates, negative knowledge |
| Claims blur fake vs real verification | Capability matrix labels implemented / fake-tested / real-environment-verified |

## Verification snapshot

RIFT keeps its evidence boundaries explicit. Full details and links live in
[verification status and capability matrix](docs/status.md).

- **All RFC-0001 phases (0–6) are implemented** — Web, API/data, mobile,
  performance, knowledge/RSI, diagnosis/repair, remote runner, CI/reporting.
- **Real-environment verified:** real agent-browser + Chrome on the local
  `demo-shop` and self-hosted Conduit (RealWorld); HTTP API, data fixtures and
  mocks against local services; k6 against localhost; one physical Android 7.1
  device; localhost remote runner.
- **Not yet verified:** third-party hosted production targets, iOS/other
  Android hardware, production-scale load, remote multi-host/TLS deployment.
- **Explicitly not automatic:** auto-confirm and auto-STABLE require a new RFC;
  every exploration candidate and repair stays human-reviewed.

## Explore your own app

From any directory with the published package:

```bash
npx --yes @talonlabs/rift@0.1.0 init my-tests --name my-app
npx --yes @talonlabs/rift@0.1.0 configure --project my-tests --enable \
  --provider openai-compatible \
  --model <model-id> \
  --base-url <https-url> \
  --api-key-secret provider-key
export RIFT_SECRET_PROVIDER_KEY=<your-key>   # value stays in the environment
npx --yes @talonlabs/rift@0.1.0 configure --project my-tests --check
```

With a global install, replace `npx --yes @talonlabs/rift@0.1.0` with `rift`; from
a source checkout, use `node apps/cli/dist/main.js ...` from the repository
root.

Then declare your environment's `exploration.allowed` and business policy
vocabulary in `rift.yaml` (see the [configure guide](docs/guides/configure.md),
[exploration guide](docs/guides/explore-step5.md) and
[unguided exploration guide](docs/guides/explore-unguided.md)). RIFT never
stores the API key or plaintext secrets in the project.

## Docs

- [5-minute quickstart](docs/guides/quickstart.md)
- [Verification status and capability matrix](docs/status.md)
- [Benchmark: unguided Series 1–10 and real-target pilots](docs/benchmark.md)
- [Configure a BYOK provider](docs/guides/configure.md)
- [Phase guides](docs/guides/README.md): [Web loop](docs/guides/phase1-web-loop.md),
  [knowledge reuse](docs/guides/phase2-knowledge-reuse.md),
  [diagnosis & evolution](docs/guides/phase3-diagnosis-evolution.md),
  [API & data](docs/guides/phase4-api-data.md),
  [mobile & performance](docs/guides/phase5-mobile-performance.md),
  [scale governance](docs/guides/phase6-scale-governance.md)
- [Real-browser E2E](docs/guides/e2e-real.md)
- [Architecture RFC-0001](docs/RFC/RFC-0001.md) ·
  [Explore RFC-0002](docs/RFC/RFC-0002-explore.md)
- [Contributing](CONTRIBUTING.md) ·
  [Security policy](SECURITY.md) ·
  [Release checklist](docs/release.md)
- [CHANGELOG](CHANGELOG.md)

## Repository layout

- `apps/cli` — the `rift` CLI (bundled into the installable package)
- `packages/*` — contracts, schemas, compiler, runners, assertions, evidence,
  knowledge, evolution, reporter
- `examples/demo-shop` — fixture site + example project (also bundled in the CLI)
- `examples/conduit`, `examples/demo-shop-decoy` — real-target and decoy pilot assets
- `templates/default` — project template used by `rift init` / `rift demo`
- `docs/` — guides, RFCs, acceptance/pilot records, design notes
- `tests/` — deterministic fake-based test suite
- `.github/workflows/ci.yml` — deterministic CI + packaged CLI smoke

## Status

**v0.1.0 — research-grade core, productized onboarding, published CLI.** All
RFC-0001 phases are implemented, the CLI, template and demo are packaged, and
the publishable package is now `@talonlabs/rift` (npm publication pending).
Broader external validation remains open. See [CHANGELOG.md](CHANGELOG.md) and the
[verification status](docs/status.md) for what is implemented, fake-tested and
real-environment-verified.

MIT license.
