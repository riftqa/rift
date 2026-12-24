# 5-minute quickstart

RIFT's fastest path from a fresh checkout to a passing, auditable regression
takes under five minutes. The built-in demo is **offline and fake-tested**:
no real API key, Chrome or network — it uses a scripted fake provider and a
bundled fake agent-browser fixture.

Prerequisites: Node.js >= 20 and pnpm 10 (`packageManager` in `package.json`).

Source-checkout commands below run from the repository root via
`node apps/cli/dist/main.js ...`. If you installed the packaged CLI, use
`rift ...` directly instead.

## 1. Run the built-in demo

From a fresh clone:

```bash
git clone https://github.com/riftqa/rift.git
cd rift
pnpm install
pnpm build
pnpm demo /tmp/rift-demo
```

Expected result (typically well under 30 s; timing depends on the machine):
six labeled sections covering
`validate` → fake-provider `explore` candidate (review pending) → demo-only
confirm gate → verify gates G1/G2/G4/G6 (`UNVERIFIED → TESTED`) → promote +
compile → 3× zero-LLM regression with `refund.requested` PASSED
(`refund_status="退款处理中"`). Evidence indexes land in
`/tmp/rift-demo/evidence/demo-regression-{1,2,3}.json` and the run summary in
`/tmp/rift-demo/demo-summary.json`. All output labels the fake provider and
fake browser explicitly; it is a fake-tested pipeline walkthrough, not
real-provider/real-browser evidence.

What `rift demo` does:

1. Copies the bundled `demo-shop` project into a fresh directory (refuses a
   non-empty target) and installs the refund exploration overlay **only in
   that copy** (`checkout.refund` gap + `order.request_refund` capability).
2. Starts the in-memory demo-shop server on a free localhost port plus an
   in-process scripted fake OpenAI-compatible provider; configures the copy to
   use them (fixture secret refs only, never real keys).
3. Runs `rift explore checkout.refund --execute --allow-writes`: reused login
   and orders list run deterministically, then the scripted fake proposes the
   three refund steps → candidate review-pending.
4. Auto-confirms the exact fixture candidate hash as reviewer `rift-demo`
   (demo-only simulation; real projects require a human `--confirm`).
5. Runs `rift verify` with gates G1/G2/G4/G6 + G3-not-triggered using the
   bundled fake agent-browser fixture, promotes the recipe to `TESTED`, then
   compiles and runs 3 zero-LLM regressions, asserting `llmCalls: 0` and
   `refund.requested` PASSED in each evidence index.
6. Disables the fake provider config again, stops both servers, writes
   `demo-summary.json`, and leaves `demo-app/` (including the fake browser
   wrapper) for offline reruns.

No Chrome or real `agent-browser` is required for the demo; the bundled fake
fixture simulates the demo-shop state machine offline.

## 2. Check your environment

```bash
node apps/cli/dist/main.js doctor --project /tmp/rift-demo
```

`rift doctor` prints `✓` / `!` / `✗` checks for Node.js, bundled assets,
optional `agent-browser` and `k6`, and (inside a project) profile schema and
provider readiness. Warnings for optional tools do not fail the command; a
broken enabled provider or invalid profile does. Add `--json` for CI.

## 3. Create your own project

```bash
node apps/cli/dist/main.js init /tmp/my-tests --name my-project
node apps/cli/dist/main.js validate /tmp/my-tests
```

`rift init` copies the project template. Edit `rift.yaml`, then describe
capabilities, scenarios, recipes and assertion contracts; see the
[Phase 1 guide](phase1-web-loop.md) and [Phase 2 guide](phase2-knowledge-reuse.md).

## 4. Optional: use a BYOK provider for exploration

Exploration is opt-in and needs a provider configured by you:

```bash
node apps/cli/dist/main.js configure --project /tmp/my-tests --enable \
  --provider openai-compatible \
  --model <model-id> \
  --base-url <https-url> \
  --api-key-secret provider-key
export RIFT_SECRET_PROVIDER_KEY=<your-key>
node apps/cli/dist/main.js configure --project /tmp/my-tests --check
```

The key value stays in the environment variable named by the secret
reference; `rift configure` never accepts, prints or writes plaintext keys.
The environment must also declare `exploration.allowed: true` and its policy
vocabulary. See [configure](configure.md), [explore](explore-step5.md) and
[unguided exploration](explore-unguided.md). Candidates are review-pending;
`rift explore --confirm` / `--reject` is the human gate.

## 5. Optional: real browser or mobile paths

The demo's Web UI path needs a **real** `agent-browser` + Chrome/Chromium:

1. Install `agent-browser` and Chrome first (version and install commands are
   in the [real-browser E2E guide](e2e-real.md), e.g. `agent-browser install`).
   Do not set `RIFT_AGENT_BROWSER_BIN` for a real run; the default resolves
   `agent-browser` from `PATH`.
2. `pnpm demo` is offline and stops its demo server when it finishes. The demo
   copy pins its local URL in `/tmp/rift-demo/rift.yaml`
   (`environments.local.baseUrl`), so restart `serve.mjs` on that exact port.
3. From the repository root, start the server and run the regression against
   `/tmp/rift-demo`:

```bash
PORT=$(node -e 'const s=require("fs").readFileSync("/tmp/rift-demo/rift.yaml","utf8"); console.log(s.match(/baseUrl:\s*http:\/\/127\.0\.0\.1:(\d+)/)[1])')
node /tmp/rift-demo/demo-app/serve.mjs "$PORT" &
export RIFT_SECRET_DEMO_USERNAME=demo-user
export RIFT_SECRET_DEMO_PASSWORD=demo-pass
node apps/cli/dist/main.js regression checkout.happy_path --env local \
  --project /tmp/rift-demo
```

For an offline **fake-tested** rerun against the same demo copy, use the
bundled fake browser wrapper instead:
`RIFT_AGENT_BROWSER_BIN=/tmp/rift-demo/demo-app/agent-browser` and
`FAKE_AGENT_BROWSER_STATE_DIR=/tmp/rift-demo/.rift/demo-browser-state`.
That override runs the fake fixture, not a real browser, so label it
fake-tested. The demo copy's `generated/` only contains the refund plan;
`regression` resolves/compiles the selected scenario for the run.

See the [real-browser E2E guide](e2e-real.md), [Phase 5 guide](phase5-mobile-performance.md)
and [Phase 4 guide](phase4-api-data.md) for the other platforms. The
[verification status page](../status.md) records what has actually been proven on
real environments.

## Packaged CLI (no monorepo)

`pnpm pack:cli` builds a self-contained tarball:

```bash
pnpm pack:cli
ls apps/cli/dist/rift-cli-*.tgz
npm install --global apps/cli/dist/rift-cli-0.1.0.tgz
cd /tmp && rift demo
```

The tarball bundles the CLI (zero runtime dependencies), `templates/default`,
the demo-shop assets, the Step 5 refund overlay and the fake agent-browser
fixture. The npm package layout for `@rift/cli` is not yet published
(registry commands currently 404); publishing is pending credentials and
package-name confirmation. Once published, `npx @rift/cli demo` will be the
one-command entry. The CI workflow runs the same tarball install + `rift doctor`
+ `rift demo` + evidence checks in a fresh directory so template/asset
packaging cannot silently break.

## Troubleshooting

- **`rift demo` refuses the target directory**: choose a new/empty directory;
  it never overwrites an existing project.
- **`node` version too old**: install Node.js >= 20; `rift doctor` reports the
  requirement.
- **`agent-browser` missing**: only needed for optional real Web paths; the
  built-in demo uses its bundled offline fake browser fixture.
- **Port already in use**: pass `--port <n>` or let `rift demo` allocate a
  free localhost port; a startup failure exits non-zero with the server error.
- **Provider checks fail**: run
  `node apps/cli/dist/main.js configure --check --project /tmp/my-tests`
  (or `rift configure --check` with the packaged CLI) to see the exact missing
  field or environment variable; never put the key in `rift.yaml`.
- **`pnpm` not found**: install pnpm 10 (`corepack enable` or the official
  installer).
