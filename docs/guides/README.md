# Guides

- [5-minute quickstart](quickstart.md): `rift demo`, `rift doctor`,
  `rift init`, packaged CLI, troubleshooting.
- [Verification status and capability matrix](../status.md): what is
  implemented, fake-tested and real-environment-verified.
- Phase 0: run `rift init <directory>`, optional BYOK provider setup with
  `rift configure` ([configure guide](configure.md)), then `rift validate <directory>`.
- [Phase 1 Web deterministic loop](phase1-web-loop.md): compile, regression,
  verify, gates G1/G2/G4/G6, evidence.
- [Phase 2 RSI knowledge reuse loop](phase2-knowledge-reuse.md): Knowledge
  Registry, L0–L3 retrieval, resolve/impact, promote/retire, compile drift,
  metrics definitions.
- [Phase 3 failure diagnosis & knowledge evolution](phase3-diagnosis-evolution.md):
  classification, health, clustering, repair candidates, gates G3/G5.
- [Phase 4 API & data infrastructure](phase4-api-data.md): HTTP adapter,
  OpenAPI checks, data-factory fixtures, mock record/replay, Web+API
  evidence cross-validation.
- [Phase 5 Mobile, Performance & cross-platform](phase5-mobile-performance.md):
  agent-device CLI adapter, k6 thresholds as assertions, per-platform
  coverage matrix, remote-runner health basics.
- [Phase 6 Scale governance](phase6-scale-governance.md): remote runner,
  CI composite action, impact selection, knowledge health, dashboard,
  workspace aggregation.
- [Real-browser E2E](e2e-real.md): real agent-browser + Chrome against
  demo-shop (manual/weekly workflow + `scripts/e2e-real.sh`); default CI
  stays fake/deterministic.
