# Phase 6 — Scale governance (RFC §16)

Phase 6 is the final RFC-0001 phase: remote runner, CI deep integration,
impact analysis enhancement, knowledge health governance, optional
dashboard, and multi-project management. No new concepts beyond the RFC.

## Remote runner

```bash
# On the runner host (project repo checked out there):
RIFT_SECRET_RUNNER_TOKEN=… rift runner serve --port 7438 \
  --token-secret runner-token --project /path/to/project-tests

# Client environment profile (rift.yaml):
#   environments:
#     remote:
#       baseUrl: https://staging.example.test
#       runner:
#         endpoint: http://runner-host:7438
#         tokenSecret: runner-token   # reference only, never a value
#         remote: true                # dispatch by default
rift regression checkout.happy_path --env remote        # or --remote
rift runner health --env remote
```

- Protocol: `GET /health`, `POST /execute` (compiled plan JSON +
  environment + assertion ids → RunnerResult + assertions + evidence index
  path), `POST /cancel` (cooperative; a running plan finishes its current
  adapter segment).
- Security (RFC §12): compiled plans only, allowlist-validated server-side
  (step platforms/action kinds/locator strategies; any `shell`/`command`/
  `exec`/`script` key rejects the plan); binds `127.0.0.1` by default;
  non-localhost binds require `--token-secret <reference>`; the token is
  resolved from `RIFT_SECRET_<REF>`, sent as a bearer header, and never
  logged. Client timeout via `--timeout <ms>`.
- Secrets for the executed steps resolve on the runner host from its own
  environment (secret references travel, values do not).

## Impact analysis enhancement

```bash
rift impact --since origin/main          # git diff vs worktree + untracked
rift impact --files recipes/checkout.submit_order.web.yaml,rift.yaml
rift impact --all --format lines         # CI-friendly scenario list
```

Changed files map to knowledge assets (capabilities/scenarios/recipes/
assertions/candidates/fixtures/domain/generated plans); `rift.yaml`
selects everything; unmapped files are reported and select nothing.
Output is deterministic (sorted), `--json` for machines, `--format lines`
for shell loops.

## Knowledge health governance

```bash
rift knowledge health                    # report + record history
rift knowledge health --fail-on-broken   # cron/CI gate
rift knowledge health --json --no-record
```

Aging uses the §9.3 double condition (beyond `agingDays` **and** no success
in the window, from recorded evidence). Queues: BROKEN, SUSPECT, aging,
stale candidates (never verified successfully), unverified; plus
cross-platform coverage gaps. Each run appends a summary to
`knowledge/health-history.json` unless `--no-record`.

## CI deep integration

- Composite action: `.github/actions/rift/action.yml` — validate, compile
  drift check, impact-select (PR base ref), run selected regression, emit
  JUnit + Markdown + metrics + dashboard, upload artifacts, write the PR
  summary to `GITHUB_STEP_SUMMARY`.
- Project template workflow (`templates/default/.github/workflows/ci.yml`)
  shows the wiring including an optional `gh pr comment` step; it stays
  disabled until RIFT is vendored/published for the project (honest stub,
  not a fake green).
- `rift report --format junit|markdown [--out file]` renders recorded
  evidence for CI test reporting / PR summaries.

## Optional dashboard

```bash
rift dashboard [--out dashboard.html]
```

One self-contained HTML file (inline CSS, no scripts, no external assets)
with metrics, health distribution, cross-platform coverage matrix, failure
clusters, and recent runs — recorded data only, honest empty states. It is
a generated report, not a server.

## Multi-project management

```yaml
# rift-workspace.yaml
projects:
  - name: shop-tests
    path: ./shop-tests
  - name: app-tests
    path: ../app-tests
```

```bash
rift workspace list|validate|metrics [--workspace rift-workspace.yaml] [--json]
```

Each project repository stays isolated (its own knowledge, evidence,
environments); workspace commands are read-only aggregation. One broken
project is reported without hiding the others.

## What is NOT in Phase 6

`rift explore` (LLM exploration) and `rift configure` (project
provider/BYOK setup) are not part of Phase 6: exploration is defined
separately by RFC-0002, and `configure` edits the existing profile
fields from RFC-0001 §12.2/§14. Post-Phase-6 work is hardening and
documentation within the frozen baseline only.
