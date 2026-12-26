# @talonlabs/rift

**Explore with AI, review with humans, verify behind gates. Regression runs with zero LLM calls.**

`rift` is the command-line interface for **RIFT** (Reusable Intelligence
Framework for Testing), an evidence-first AI end-to-end testing framework. A
model explores only an unresolved capability gap into a review-pending
candidate; a human confirms it and explicit gates (G1–G6) verify it; promoted
knowledge is compiled into a plan, and later regression runs deterministically
with **zero model calls**. Promotion stops at `TESTED`; nothing becomes
`STABLE` automatically.

![RIFT demo: offline fake-tested pipeline walkthrough](https://raw.githubusercontent.com/talonlabs/rift/main/docs/assets/demo.gif)

## Install

Requires Node.js >= 20.

The publishable package is now `@talonlabs/rift`. It is **not yet published**
to npm; until then, build the local tarball from a source checkout with
`pnpm pack:cli` (`apps/cli/dist/talonlabs-rift-0.1.0.tgz`).

```bash
npm install --global @talonlabs/rift
# or run without installing
npx @talonlabs/rift demo /tmp/rift-demo
```

The package is self-contained (zero runtime dependencies) and exposes the
`rift` command plus the project template, demo-shop assets, Step 5 overlay,
and the offline fake agent-browser fixture.

## Quick start

```bash
npx @talonlabs/rift demo /tmp/rift-demo
npx @talonlabs/rift doctor --project /tmp/rift-demo
npx @talonlabs/rift init /tmp/my-tests --name my-project
npx @talonlabs/rift validate /tmp/my-tests
```

With a global install, use `rift` directly: `rift demo /tmp/rift-demo`,
`rift doctor --project /tmp/rift-demo`, and so on.

`rift demo` (alias `quickstart`) copies the bundled demo-shop project, installs
the refund exploration overlay only in that copy, and walks the full loop
offline in typically under 30 s (timing depends on the machine): scripted fake
provider explores the missing `order.request_refund` capability → candidate
review-pending → demo-only simulated confirm (`rift-demo`) → verify gates
G1/G2/G4/G6 with the bundled fake agent-browser → promote `TESTED` → compile →
3× zero-LLM regression (`llmCalls: 0`). It needs no API key, Chrome or network,
and the target directory must be fresh/empty. Output labels the fake
provider/browser explicitly and states it is not real-provider/real-browser
evidence. Evidence lands in `/tmp/rift-demo/evidence/`, `demo-summary.json`,
and `demo-app/` for offline reruns.

## What is and is not verified

- **implemented:** RFC-0001 phases 0–6, including Web, API/data, mobile,
  performance, knowledge reuse, diagnosis/repair, remote runner, CI/reporting,
  and the `rift` CLI.
- **fake-tested:** `rift demo` is an offline fake-tested pipeline walkthrough
  (scripted fake provider + fake agent-browser). It proves the product flow,
  not real exploration quality.
- **real-verified:** small, disclosed real-provider/real-browser evidence exists
  for local/self-hosted fixtures in the [benchmark](https://github.com/talonlabs/rift/blob/main/docs/benchmark.md)
  and [verification status](https://github.com/talonlabs/rift/blob/main/docs/status.md).
  Failures are recorded honestly: all 8 decoy series failed, and the only
  hosted third-party attempt failed closed and is pending review. "Explore
  once" is a design goal, not a measured result. Promotion stops at `TESTED`;
  nothing becomes `STABLE` automatically.
- **human-gated:** real projects require human review and explicit
  confirmation (`rift explore --confirm <id>` or `--reject --reason`); the
  built-in demo's auto-confirm is a demo-only fixture.

## Provider setup (for `rift explore`)

Exploration is opt-in and BYOK:

```bash
rift configure --enable \
  --provider openai-compatible \
  --model <model-id> \
  --base-url <https-url> \
  --api-key-secret provider-key
export RIFT_SECRET_PROVIDER_KEY=<your-key>
rift configure --check
```

`rift configure` edits only `framework.ai` and the matching
`credentials.<name>.secret` reference; it never accepts, prints or writes a
plaintext key. The environment must declare `exploration.allowed: true` and its
policy vocabulary. See the [configure guide](https://github.com/talonlabs/rift/blob/main/docs/guides/configure.md)
and [exploration guides](https://github.com/talonlabs/rift/blob/main/docs/guides/README.md).

## Commands

Implemented: `demo` / `quickstart`, `doctor`, `init`, `configure`, `validate`
(`--quiet` prints only the result/errors), `compile` (+ `--check` drift
detection), `explore` (dry-run, `--execute`, `--confirm`/`--reject`, `export`),
`regression` (zero LLM, `--remote` dispatch), `verify` (G1/G2/G4/G6, plus
G3/G5 for repairs; `UNVERIFIED → TESTED` only), `diagnose`,
`repair --candidate|--confirm|--reject`, `knowledge
index|list|inspect|resolve|impact|promote|retire|health`, `metrics`,
`api check`, `mock record|replay|check`, `runner health|serve`, `impact`,
`report`, `dashboard`, and `workspace list|validate|metrics`. Unknown commands
exit 2; nothing fakes behavior that is not implemented.

## Links

- [Repository](https://github.com/talonlabs/rift)
- [5-minute quickstart](https://github.com/talonlabs/rift/blob/main/docs/guides/quickstart.md)
- [Benchmark and failures](https://github.com/talonlabs/rift/blob/main/docs/benchmark.md)
- [Verification status](https://github.com/talonlabs/rift/blob/main/docs/status.md)
- [Security policy](https://github.com/talonlabs/rift/blob/main/SECURITY.md)
- [Contributing](https://github.com/talonlabs/rift/blob/main/CONTRIBUTING.md)
- [Changelog](https://github.com/talonlabs/rift/blob/main/CHANGELOG.md)

MIT license.
