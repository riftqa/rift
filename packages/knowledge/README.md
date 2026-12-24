# @rift/knowledge

Knowledge Registry, L0–L3 progressive retrieval, scope filtering, resolve /
impact, and RSI metrics (RFC §8, Phase 2).

Pure in-memory engine over project assets (capabilities, recipes, scenarios,
assertions, candidates, domain docs, evidence run indexes): exact ID/tag
first, then scope filtering, then deterministic token similarity — no vector
database. The CLI persists `knowledge/index.json` (deterministic, no
timestamps) and owns all file mutation (promote/retire).

See [docs/guides/phase2-knowledge-reuse.md](../../docs/guides/phase2-knowledge-reuse.md)
for command behavior and exact metric definitions.
