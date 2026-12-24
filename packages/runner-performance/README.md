# @rift/runner-performance

k6 performance adapter (`performance.k6`, RFC §6.6 / §16 Phase 5).

Compiles an `ExecutionPlan` into a deterministic k6 script and, when k6 is
available, runs it and evaluates the plan's performance thresholds as
assertions (RFC §7): breaching a threshold fails the run.

## Prerequisite: k6

Execution needs the [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/)
binary on `PATH`, or `RIFT_K6_BIN` pointing at it:

```sh
RIFT_K6_BIN=/usr/local/bin/k6 rift regression <scenario>
```

Script generation (`generateK6Script`) is pure and works without k6.
`healthcheck()` runs `k6 version` (falling back to `k6 --version`) and
reports `ok: false` with an install hint when the binary is absent;
`execute()` then returns `ERROR` / `K6_UNAVAILABLE` with steps `SKIPPED`,
but still writes the generated script as evidence. No load is faked.

> **Unverified against real k6.** k6 is not installed in the development
> sandbox, so only the documented CLI surface (`k6 version`,
> `k6 run --summary-export <file> <script.js>`) and the documented
> summary-export metric shape are targeted. CI exercises the adapter through
> `tests/fixtures/fake-k6.mjs`; a real k6 run still needs verification on a
> machine with k6 installed.

## What it does

- `generateK6Script(plan, { baseUrl })` — deterministic (same plan + baseUrl
  → byte-identical script; the provenance header carries scenario id, recipe
  versions, compiler version and scenario hash, never a timestamp). HTTP
  steps become `http.request(...)` calls in plan order with a `check()` on
  `expect_status` (default: 2xx). There is no invented think time (no sleep).
- `parseK6Summary(summary)` — tolerant parser for the summary-export JSON
  (`http_req_duration`, `http_req_failed`, `http_reqs`, `checks`); missing
  metrics stay `undefined`.
- `evaluateThresholds(metrics, thresholds)` — one entry per declared
  threshold; a missing metric is a failed entry with `actual: undefined`.
- `K6PerformanceAdapter` — writes `<scenario>.k6.js` and `k6-summary.json`
  into the run artifacts dir, spawns k6, and returns step results plus
  evidence references (script = `report`, summary = `metric`, both with
  SHA-256). Metrics surface as string fields for assertion contracts:
  `perf_p95_ms`, `perf_p99_ms`, `perf_avg_ms`, `perf_error_rate`,
  `perf_requests`.

## Load profile and thresholds

From `plan.performance` (aggregated by the compiler from recipe
`action.load`):

| RIFT field | k6 mapping |
| --- | --- |
| `load.vus` + `load.duration` | `options.vus` / `options.duration` |
| `load.stages[{duration,target}]` | `options.stages` (takes precedence) |
| `thresholds.p95_ms_max` | `http_req_duration: p(95)<X` |
| `thresholds.p99_ms_max` | `http_req_duration: p(99)<X` |
| `thresholds.avg_ms_max` | `http_req_duration: avg<X` |
| `thresholds.error_rate_max` | `http_req_failed: rate<Y` |
| `thresholds.min_requests` | `http_reqs: count>=N` |

Threshold semantics: RIFT `*_max` limits are **inclusive** in
`evaluateThresholds` (actual ≤ limit passes; `min_requests` needs
actual ≥ limit). The generated k6 expressions use `<` per k6 convention, and
the adapter also honours k6's exit code 99 (threshold breach), so a value
exactly at the limit fails the run via k6 even though RIFT evaluation alone
would pass it. Breached thresholds mark the load steps `FAILED` with code
`PERF_THRESHOLD`.

## Environment variables and secrets

Secret values are never embedded in the generated script (RFC §12.2); the
script references them and k6 resolves them from its environment:

| Reference in recipe | In script | Supplied by |
| --- | --- | --- |
| `bearer_secret: "api_token"` | `Authorization: Bearer ${__ENV.RIFT_SECRET_API_TOKEN}` | process env / `secretRefs` mapping |
| `{{secret:name}}` in header/body/url | `__ENV.RIFT_SECRET_NAME` | process env / `secretRefs` mapping |
| `{{fields.x}}` | `__ENV.RIFT_FIELD_X` | adapter, from `RunnerContext.fields` |
| `{{inputs.x}}` | `__ENV.RIFT_INPUT_X` | adapter, from `RunnerContext.inputs` |
| (no baseUrl at compile time) | `__ENV.RIFT_BASE_URL + "/path"` | adapter, from `RunnerContext.baseUrl` |

`RIFT_K6_BIN` selects the k6 binary. Adapter options: `binary`, `env`
(extra child-process environment, merged over `process.env`), and
`commandTimeoutMs`. Secret values are forwarded env-to-env only and are
never logged; raw k6 stdout/stderr is not echoed into results.
