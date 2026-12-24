# Real k6 Validation Record

Status: **LIVE RUN COMPLETED** (2026-12-21). Verdict: **ACCEPTED**,
declared by maintainer on 2026-12-22. Acceptance keeps the honest boundaries
below; addendum 2026-12-22 exercised the real-k6 threshold-breach
path (Run 3). Localhost toy target, no think time and no real-app load
remain unvalidated.

First execution of the performance adapter against a real k6 binary
(previously fake-k6 only). Target: self-hosted demo-shop on localhost
(`examples/demo-shop/serve.mjs`, port 4173) — not a hosted third-party
site, and demo-shop is an in-memory toy API, so latency numbers say
nothing about any real service. What this validates is the adapter
against real k6 output shapes and threshold/evidence plumbing.

## Environment

- k6 **v2.4.0** (commit dd9395906d, linux/amd64), official GitHub
  release tarball, sha256 verified before extraction.
- Scenario `checkout.performance` (platform performance), recipe
  `checkout.load_test.performance@0.1.0`, stages 10s→5 VU / 20s→10 VU /
  10s→0, thresholds p95 ≤ 500ms, error rate ≤ 0.01, ≥ 100 requests.
- Command: `RIFT_K6_BIN=<k6> node apps/cli/dist/main.js regression
  checkout.performance --platform performance --project <copy>`.

## Run 1 — FAILED honestly, real gap found

`k6-real-1`: 267,111 requests, p95 1.07ms, but regression FAILED with
`error_rate_max: metric missing`. Root cause: k6 v2 `--summary-export`
reports rate metrics as `value` (with passes/fails), not `rate`;
`parseK6Summary` only read `rate`, so `perf_error_rate` evidence was
missing and the assertion failed closed. No false green — but a real
adapter incompatibility fake k6 never exposed. Also found: real k6
summary omits `p(99)` unless `summaryTrendStats` declares it.

## Fix

- `parseK6Summary` accepts `rate` or `value` for `http_req_failed`
  and `checks`.
- Generated script declares
  `summaryTrendStats: [avg, min, med, max, p(90), p(95), p(99)]`.
- Regression test with the captured real k6 v2 summary shape.

## Run 2 — PASSED

`k6-real-2`: regression PASSED, llmCalls 0.

| Metric | Value | Threshold |
|---|---|---|
| requests | 198,358 | ≥ 100 |
| p95 | 1.44 ms | ≤ 500 ms |
| p99 | 39.65 ms | (evidence only) |
| avg | 1.00 ms | (evidence only) |
| error rate | 0 | ≤ 0.01 |

Evidence index committed at
`examples/demo-shop/project/evidence/k6-real-2026-12-21.json`
(sha256 `1cddb787…`); raw k6 summary sha256 `66e6fbfa…` recorded in
the index metadata chain (summary file itself stayed in the run
workdir).

## Run 3 — Threshold breach with real k6 (2026-12-22 addendum)

- Environment: macOS 14.8.9 x86_64, k6 **v2.4.0** (commit
  dd9395906d, darwin/amd64), official GitHub release zip
  `k6-v2.4.0-macos-amd64.zip` sha256
  `e4ab42bf4546fb13d54008dee1d018a37ff74f74536da27496c12cc1dfedfd59`
  matching the published checksums file.
- Target: a temporary copy of `examples/demo-shop/project` with
  `p95_ms_max: 0.001` forced in both `checkout.load_test.performance`
  and the `checkout.performance` assertion contract (error rate and
  min-request limits unchanged); the committed example project is
  untouched. Command: `RIFT_K6_BIN=<k6>
  RIFT_SECRET_DEMO_TOKEN=demo-token-001 node apps/cli/dist/main.js
  regression checkout.performance --platform performance --project
  <copy> --run-id k6-real-breach-2`.
- Result: regression **FAILED** (exit 1), `llmCalls: 0`; load step
  `checkout.load_create_order` failed with code `PERF_THRESHOLD`
  (`p95_ms_max: actual 1.462 vs limit 0.001`); assertion
  `checkout.performance` FAILED (`p95=1.462 vs limit 0.001`); fields
  `perf_p95_ms=1.462`, `perf_p99_ms=2.177`,
  `perf_avg_ms=0.6950659395585018`, `perf_error_rate=0`,
  `perf_requests=268094`. `error_rate_max` and `min_requests` both
  passed, isolating the p95 breach.
- Running k6 directly on the generated script with the same env
  exited **99** with `thresholds on metrics 'http_req_duration' have
  been crossed`, so the real exit-99 path was exercised.
- Evidence index: `examples/demo-shop/project/evidence/k6-real-breach-2026-12-22.json`
  sha256 `0e047a0e71973c78b29ad8bb33eba4225ec5ffe18cd3a3d63264ef92ceac103a`;
  raw k6 summary sha256
  `806547ea18397c5b209144f417196af85c0dc4d5534794380f10405321aad546`
  (summary stays in run workdir). An initial attempt with an incorrect
  fixture token (`demo-token` instead of the server's `demo-token-001`)
  also breached (p95 1.197ms, error_rate 1); the committed evidence is
  the clean rerun with the correct fixture token.

## Honest boundaries / observations

- No think time in the generated script: ~5–6.7k req/s against a toy
  in-memory server. Load shape realism (sleep/pacing, arrival-rate
  executors) is unvalidated.
- Recipe provenance remains `phase5-example-fake-k6`, lifecycle
  TESTED as before; these runs do not promote anything to STABLE.
- Threshold breach was exercised against real k6 (Run 3, exit 99) but
  only with a forced p95 limit of 0.001ms on the toy in-memory target,
  not natural latency under realistic load.
- Conduit (real app) performance run not done.
