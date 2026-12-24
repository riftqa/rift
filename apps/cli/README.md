# @riftqa/cli

The `rift` CLI — evidence-first AI E2E testing. Exploration produces reviewable
candidates, human confirmation and gates verify them, and deterministic
regression runs with zero LLM calls.

## Install

From a repository checkout / release tarball (works today):

```bash
pnpm pack:cli
npm install --global apps/cli/dist/riftqa-cli-0.1.0.tgz
```

Not yet available on npm: the publishable `@riftqa/cli` package layout is built
and smoke-tested, but publishing is pending npm credentials and npm org
(`riftqa`) setup. The commands below currently return 404:

```bash
npm install --global @riftqa/cli
# or run without installing
npx @riftqa/cli demo
```

The package is self-contained: one ESM bundle with no runtime dependencies,
plus the project template, demo-shop assets, Step 5 overlay and fake
agent-browser fixture.

## First 5 minutes

```bash
rift demo /tmp/rift-demo
rift doctor --project /tmp/rift-demo
rift init /tmp/my-tests --name my-project
rift validate /tmp/my-tests
```

`rift demo` (alias `rift quickstart`) copies the bundled demo-shop project,
installs the refund exploration overlay only in that copy, and runs the full
offline **fake-tested** loop in typically under 30 s (timing depends on the
machine): scripted fake provider explores the
missing `order.request_refund` capability → candidate review-pending →
demo-only simulated confirm (`rift-demo`) → verify gates G1/G2/G4/G6 with the
bundled fake agent-browser fixture → promote `TESTED` → compile → 3× zero-LLM
regression asserting `refund.requested` PASSED (`llmCalls: 0`). It leaves
evidence in `/tmp/rift-demo/evidence/`, `demo-summary.json`, and `demo-app/`
for offline reruns. No API key, Chrome or network is required; output labels
the fake provider/browser explicitly (not real-provider/real-browser evidence).

`rift doctor [directory] [--project <directory>] [--json]` checks Node.js >= 20,
bundled assets, optional `agent-browser` / `k6`, and inside a project the
profile schema and provider readiness. Warnings for optional tools exit 0;
failures exit 1.

## Provider setup (for `rift explore`)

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
plaintext key. See the configure guide in the repository
(`docs/guides/configure.md`).

## Commands

Implemented: `demo` / `quickstart`, `doctor`, `init`, `configure`, `validate`
(`--quiet` prints only the result/errors), `compile` (+ `--check` drift
detection), `explore` (dry-run, `--execute`, `--confirm`/`--reject`,
`export`), `regression` (zero LLM, `--remote` dispatch), `verify`
(G1/G2/G4/G6, plus G3/G5 for repairs; `UNVERIFIED → TESTED` only),
`diagnose`, `repair --candidate|--confirm|--reject`, `knowledge
index|list|inspect|resolve|impact|promote|retire|health`, `metrics`,
`api check`, `mock record|replay|check`, `runner health|serve`, `impact`,
`report`, `dashboard`, and `workspace list|validate|metrics`. Unknown commands
exit 2; nothing fakes behavior that is not implemented.

See the repository [README](https://github.com/riftqa/rift#readme) and
[verification status](https://github.com/riftqa/rift/blob/main/docs/status.md)
for what is implemented, fake-tested and real-environment-verified.
