# @rift/reporter

Human- and CI-readable run reporting (Phase 6, RFC §16). Pure functions,
no I/O and no dependencies — the CLI reads evidence/metrics/health and
passes plain data in.

- `junitXml(runs, suiteName?)` — JUnit XML for CI: one testsuite per run,
  one testcase per step and assertion; non-PASSED → `<failure>`
  (SKIPPED → `<skipped/>`); an empty run still yields one testcase.
- `markdownReport({ projectName, runs, metrics?, health?, impact?, generatedAt? })`
  — PR summary: pass count first, runs table, metrics ratios (`n/a` when
  the ratio value is null), health distribution with broken/suspect/aging
  lists, impact changed/selected, zero-LLM footer.
- `dashboardHtml({ projectName, generatedAt, metrics, healthDistribution, coverage, failureClusters, recentRuns })`
  — single self-contained HTML page: inline CSS only, no scripts, no
  external assets, honest empty states.
- `escapeXml` / `escapeHtml` — escaping helpers used by all renderers;
  every interpolated value is escaped for its format.
