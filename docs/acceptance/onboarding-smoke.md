# Packaged CLI onboarding smoke — full offline loop (2026-12-24)

> **Historical artifact note:** this record predates the package renames to
> `@riftqa/cli` and later `@talonlabs/rift`. It exercised the earlier
> `@rift/cli` / `rift-cli-0.1.0.tgz` artifact; the current package name is
> `@talonlabs/rift` and the local tarball is `talonlabs-rift-0.1.0.tgz`.
> Commands and hashes below are preserved as historical evidence of that run.

Status: **PENDING REVIEW — self-run smoke evidence; not yet accepted.**
Recorded by the operator on a local Mac. The maintainer owns the acceptance
verdict. This record covers the onboarding demo: one command demonstrates the
labeled offline loop **fake explore → review gate → verify gates → zero-LLM
regression** with no real API key, Chrome or network.

## Scope

- `rift demo [directory]` (alias `quickstart`): copies the bundled demo-shop
  project, installs the Step 5 refund exploration overlay **only in that
  copy** (default `examples/demo-shop` project behavior unchanged), starts the
  in-memory demo-shop server and an in-process scripted fake OpenAI-compatible
  provider, then runs:
  1. `validate` (quiet);
  2. `explore checkout.refund --execute --allow-writes` with **fake** scripted
     provider (3 calls, scripted usage 800 in / 200 out per call = 3,000
     tokens labeled fake) → review-pending candidate;
  3. demo-only simulated human confirm of that exact candidate as reviewer
     `rift-demo` (real projects require human `--confirm`);
  4. `verify` gates G4/G6 static + G1/G2 independent rerun using bundled fake
     agent-browser fixture → `UNVERIFIED → TESTED`;
  5. knowledge promote + compile;
  6. 3× zero-LLM regression (`demo-regression-{1,2,3}`), each asserting
     `llmCalls: 0`, `refund.requested` PASSED and
     `refund_status="退款处理中"`.
- Output labels fake provider + fake agent-browser explicitly as a
  fake-tested offline pipeline walkthrough, not real-provider/real-browser
  evidence. Fake provider config is disabled again after the demo so
  `rift doctor` stays green; `demo-app/` (including fake browser wrapper),
  evidence indexes and `demo-summary.json` remain for offline reruns.
- Package layout includes template, demo-shop assets, Step 5 overlay and
  fake-agent-browser fixture; tarball installs and runs from an unrelated cwd.
- Negative coverage: non-empty target refusal, invalid `--port`, occupied port
  exits non-zero with readable server error.

Not covered by this record: npm registry publishing (pending npm credentials),
real-provider/real-browser execution of the demo flow, hosted third-party
target exploration (separate Sauce Demo pilot record, pending review), or CI
execution of the final review commit. GitHub Actions at commit `379f9f6`
passed the prior packaged-tarball smoke step; final CI runs on the branch that
introduced this record.

## Environment and artifact

- Date / operator / machine: 2026-12-24 / operator / maintainer's local Mac (Darwin),
  Node v24.14.1, pnpm 10.34.10, `agent-browser 0.45.1` present, `k6` absent
  (optional doctor warning).
- Tarball: `rift-cli-0.1.0.tgz`, 267,942 bytes (~268 kB; npm reports
  267.9 kB; uncompressed `dist/rift.mjs` 1,163,887 bytes = ~1,137 KB), zero
  runtime dependencies, 71 files.
- Tarball SHA-256:
  `e3e506a9699fb1ff0820ef757ed3d32ef9b8d543b327514d17551e5778573ce1`.
- Tarball contains `package/assets/demo-shop/step5/checkout.refund.yaml`,
  `package/assets/demo-shop/step5/order.request_refund.yaml` and
  `package/assets/fixtures/fake-agent-browser.mjs`; publish keywords exclude
  `playwright`.

## Commands and observed results

```bash
pnpm pack:cli
npm install --global --prefix "$TMP/prefix" \
  "$PWD/apps/cli/dist/rift-cli-0.1.0.tgz"
cd "$TMP"                       # unrelated cwd, outside the monorepo
export PATH="$TMP/prefix/bin:$PATH"

rift --version                  # 0.1.0 (exit 0)
rift doctor --json              # exit 0, ok=true (no project; optional warnings only)
/usr/bin/time -p rift demo "$TMP/demo"   # exit 0, 23.90 s wall
rift validate "$TMP/demo" --quiet   # Validation PASSED (exit 0)
rift doctor --project "$TMP/demo" --json  # exit 0, ok=true (provider disabled warning)
```

`rift demo` observed output (packaged, fresh directory):

- Six labeled sections `1/6`…`6/6`; fake-provider/fake-browser labels at
  header and footer; `✓ demo complete in 23487 ms — 1 fake explore → verify
  gates → 3/3 zero-LLM regressions`.
- Explore: `reused identity.login, account.view_orders`; gap
  `order.request_refund [missing_recipe]`; exploration completed with
  `(3000 tokens, 3 steps)` scripted fake usage; candidate
  `order-request-refund-explore-exp-20261223190839` written review-pending,
  canonical SHA-256
  `a5d3712835754f9f830f02aa4b1dfcaf3bf30eabb69730a0e07172df5eec6e8a`.
- Confirm: demo-only reviewer `rift-demo`, 0 human edits, hash-bound;
  installed `refund.requested`, attached to scenario/capability.
- Verify: `✓ G4 dynamic-value rejection`, `✓ G6 assertion strength`
  (`identity.authenticated`, `orders.listed`, `refund.requested` all
  business_state), `✓ G1 uniqueness` (7/7 located steps matched exactly 1),
  `✓ G2 independent rerun` (`demo-verify`); G3 explicitly not triggered;
  `✓ verify PASSED ... UNVERIFIED -> TESTED`.
- Promote/compile: recipe `order.request_refund.web@1.0.0` (`TESTED`);
  compiled `checkout.refund` plan with 8 steps / 3 recipes.
- Zero-LLM regression ×3: all `PASSED`; each evidence index `llmCalls: 0`,
  assertions `identity.authenticated`, `orders.listed`, `refund.requested`
  PASSED with `session_user_id="demo-user"`, `orders_count="1"`,
  `refund_status="退款处理中"`.
- Evidence indexes: `demo-regression-1.json` SHA-256
  `c69924d86298f0999d5e4a12372a605a97d65244773e21d895459130b2b0162d`;
  run 2 `9668e6442a2254d80672dce597d849c248858baae1f5a0847c4031da4185fd43`;
  run 3 `978a20cb7ad6e47facfa7fee5bc809409beb636b1bf4667187d95e53bb28adb2`;
  `demo-summary.json` SHA-256
  `6399a003298273eab33fa039fa21d1594006ee9d77b18146b155b9bc353dcd07`
  (mode `offline-fake-pipeline`, `candidateLifecycle: TESTED`,
  `regressionRuns: 3`, `regressionLlmCalls: 0`).

## Test evidence

`pnpm exec vitest run tests/integration/onboarding.test.ts tests/integration/cli.test.ts`
→ 2 files passed, 14 tests passed (2026-12-24, 40.21 s). New onboarding tests
cover full demo flow, artifact/evidence assertions, `rift doctor` (JSON,
project, boolean `--json <dir>`), non-empty target refusal, occupied-port
non-zero readable failure, `quickstart` alias/help, and `validate --quiet`.

Full suite: `pnpm exec vitest run` → 43 files passed, 497 tests passed,
exit 0, 361.34 s (2026-12-24).

## Limits / findings

- `npm whoami` reported `ENEEDAUTH`; no npm registry publish was attempted
  during this smoke. At the time of this record the package was `@rift/cli`
  (renamed to `@riftqa/cli` afterward); it was packed and smoke-tested
  locally. `@riftqa/cli@0.1.0` was subsequently published on npm on
  2026-12-24 and anonymously verified (see `docs/release.md`).
- Demo is explicitly fake-tested/offline: scripted provider and fake
  agent-browser fixture, not evidence of real LLM or real browser behavior.
  Real-environment claims remain in `docs/status.md`.
- Real browser execution of the promoted demo refund recipe was not run in
  this smoke; the demo's offline rerun uses the bundled fake fixture.

## Verdict

**PENDING REVIEW** — maintainer owns acceptance. No acceptance is claimed here.
