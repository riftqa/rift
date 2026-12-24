# Real-browser E2E (agent-browser + Chrome)

Default CI is deliberately **fake and deterministic**: `ci.yml` runs on
every push/PR with `tests/fixtures/fake-agent-browser.mjs`, no Chrome, no
network. That keeps the gate fast and reproducible, but it cannot catch
upstream drift in the real `agent-browser` CLI or Chrome.

The real-browser check therefore lives in two places, neither of which
gates pushes or PRs:

| Where | When |
|---|---|
| `.github/workflows/e2e-real.yml` | `workflow_dispatch` (manual) + weekly schedule (Mon 03:17 UTC) |
| `scripts/e2e-real.sh` | Locally, on demand |

Both do the same thing:

1. Build the RIFT CLI (`pnpm install --frozen-lockfile && pnpm build`).
2. Install `agent-browser@0.45.1` (the version Phase 1 was verified
   against; bump deliberately via `AGENT_BROWSER_VERSION`) and Chrome
   via `agent-browser install` (the workflow adds `--with-deps` for the
   Linux system libraries; locally set `WITH_DEPS=1` if Chrome fails to
   launch).
3. Serve `examples/demo-shop` on port 4173 and copy its project test
   repository to a temp directory (regression writes evidence, `verify`
   mutates the candidate file — the checkout stays clean).
4. `validate` → `compile checkout.happy_path` → **real** `regression
   checkout.happy_path` (zero LLM calls) → `verify
   checkout-submit-order-v2` (candidate gates against the real browser).
5. On failure the workflow uploads the evidence index, run artifacts
   (screenshot/DOM snapshot) and the demo-shop server log as the
   `e2e-real-evidence` artifact; the script prints the kept workdir path.

Fixture credentials (`demo-user` / `demo-pass`, from
`examples/demo-shop/README.md`) are passed as
`RIFT_SECRET_DEMO_USERNAME` / `RIFT_SECRET_DEMO_PASSWORD`; they are not
real secrets.

## Local run

```bash
pnpm install && pnpm build
scripts/e2e-real.sh
```

Knobs (see the script header): `AGENT_BROWSER_BIN` to use an existing
binary, `SKIP_AGENT_BROWSER_INSTALL=1` to never install anything,
`WITH_DEPS=1` on Linux hosts missing Chrome's system libraries,
`KEEP_WORKDIR=0` to delete the copied project on success.

## Honest scope

- This verifies the **Web** adapter against one real site (demo-shop)
  and one pinned agent-browser version. It says nothing about mobile
  (agent-device) or performance (k6) real-environment behaviour — those
  remain fake-tested only; see the capability matrix in the
  [README](../../README.md).
- A green run is evidence for that browser/CLI version pair at that
  moment, not a standing guarantee; that is exactly why it re-runs
  weekly instead of only when someone remembers.
- If this workflow starts failing while `ci.yml` stays green, suspect
  upstream agent-browser/Chrome drift first and check the uploaded
  evidence before changing recipes.
