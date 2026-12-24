# Phase 2 — RSI knowledge reuse loop

RFC-0001 §16 Phase 2: prove the core value is knowledge reuse, not script
execution. A new scenario first retrieves existing Capability/Recipe
knowledge; known steps need no exploration; compilation is reproducible and
CI detects drift; a Recipe change names the scenarios it affects.

## Try it (example project)

```bash
pnpm install && pnpm build
RIFT="node apps/cli/dist/main.js"
P=examples/demo-shop/project
$RIFT knowledge index --project $P          # write knowledge/index.json
$RIFT knowledge list --project $P           # L0 entries, all kinds
$RIFT knowledge list --kind recipe --scope order-summary --project $P
$RIFT knowledge list --query "submit order" --project $P
$RIFT knowledge inspect identity.login.web --level 0 --project $P
$RIFT knowledge inspect checkout.submit_order.web --level 2 --project $P
$RIFT knowledge resolve checkout.cart_ready --project $P   # zero gaps, exit 0
$RIFT knowledge impact identity.login.web --project $P
$RIFT compile --check --project $P          # drift check vs generated/*.plan.json
$RIFT metrics --project $P
```

`checkout.cart_ready` is the Phase 2 cross-scenario reuse proof: it combines
`identity.login` + `cart.add_item` (both already serving
`checkout.happy_path`) with no new capability, resolves with zero gaps, and
executes deterministically (`rift regression checkout.cart_ready`).

## Knowledge Registry and L0–L3 retrieval (RFC §8.2)

`@rift/knowledge` indexes a project's capabilities, recipes, scenarios,
assertions, candidates, and domain documents (`domain/*.md|*.yaml|*.json`)
into L0 entries: `{id, kind, tags, lifecycle?, health?, scope?,
capabilityId?, platform?, file}`. `rift knowledge index` persists them, plus
Capability Registry (recipes per platform) and Recipe Registry (transitive
reuse counts) views, to `knowledge/index.json`. The index contains no
timestamps: rebuilding an unchanged project is byte-identical.

Retrieval order is exactly RFC §8.2:

1. **Exact ID / tag** (a recipe/candidate whose `capabilityId` matches also
   ranks here),
2. **Scope filtering** (`--scope` matches any app/page/container segment or
   scope-path prefix; `--kind`/`--tag` filter too),
3. **Semantic retrieval** — deterministic keyword/token similarity
   (query-token coverage over id/name/purpose/description/tags/step purposes;
   CJK text tokenizes per character). No vector database (RFC §18.3).

Results always carry lifecycle/health, so an UNVERIFIED candidate is visible
as such and never silently treated as reusable knowledge.

`rift knowledge inspect <id> --level 0-3` is progressive disclosure:

| Level | Content |
|---|---|
| L0 | Compact index entry (id, kind, tags, lifecycle, health, scope, file) |
| L1 | Summary: purpose, pre/postconditions, recipes + reuse, resolution |
| L2 | Recipe metadata + semantic steps + assertion contracts |
| L3 | Full asset + history: evidence run indexes, verification record, related assets |

If a capability and a scenario share an id (e.g. `account.view_orders`),
inspect refuses to guess and asks for `--kind`.

## Retrieval-driven resolution: reuse or explore

`rift knowledge resolve <scenario> [--platform web]` walks the scenario's
capability references and, per reference, either reports the reused recipe
(id, version, lifecycle, health — a known step needing no exploration) or an
explicit gap:

- `missing_capability` — capability not defined in `capabilities/`
- `missing_recipe` — no recipe for the platform (or declared implementation
  file missing)
- `only_unverified_recipe` — knowledge exists but has not passed independent
  verification; it must not be reused unattended (RFC §9.1)
- `retired_recipe` — the selected recipe is RETIRED
- `unhealthy_recipe` — the selected recipe is SUSPECT/BROKEN; retrieval is
  discovery, the reuse policy (RFC-0002 §3.6) is the decision, and unhealthy
  knowledge is never reused as trusted whatever its lifecycle
- `ambiguous_recipe` — multiple usable recipes and no declared implementation

Exit code is 0 only when there are zero gaps. Recipe selection mirrors the
compiler: a declared `implementations` entry for the platform is
authoritative; otherwise the unique TESTED/STABLE recipe for
capability+platform wins.

## Candidate lifecycle: promote and retire

- `rift knowledge promote <candidate-id>` — explicit operator action, never
  automatic (RFC §9.5). Only a candidate whose recipe lifecycle is `TESTED`
  (i.e. it passed `rift verify`) may promote; UNVERIFIED is refused with the
  reason. The recipe is written into `recipes/` (replacing the same recipe
  id's file, whose prior version remains in git history, or creating
  `recipes/<id>.yaml`), `provenance.promotion` records
  `{promoted_at, from_candidate, evidence}`, the capability's implementation
  for that platform is pointed at the promoted recipe, and the candidate
  file is kept and marked `promoted`. Affected scenarios are printed; plans
  using the recipe then drift until recompiled.
- `rift knowledge retire <id> --reason <text> [--replaced-by <id>]` — sets
  lifecycle `RETIRED` with a retirement record (time, reason, replacement)
  in the recipe (or candidate) file. The file and its history are kept
  (RFC §9.4); a missing `--reason` is refused. RETIRED recipes no longer
  resolve or compile, and affected scenarios are printed before the change
  takes effect in resolution.
- `rift verify` now records every attempt (pass or fail) in the candidate's
  `verification_attempts`, so verification metrics have an honest
  denominator. Lifecycle promotion from verify remains UNVERIFIED → TESTED
  only, never STABLE.

## Dependency graph, impact, compile drift (RFC §5.4/§5.5)

The registry builds the Scenario → Capability → Recipe graph.
`rift knowledge impact <recipe-or-capability-id>` lists affected scenarios
(transitively, counting only scenarios whose selection actually picks that
recipe), plus related assertions and candidates.

`rift compile --check [--project] [--env] [scenario]` recompiles every
scenario and diffs against `generated/*.plan.json`, excluding
`provenance.generated_at`. A missing artifact, invalid JSON, a stale plan
for a deleted scenario, or a scenario that no longer compiles all count as
drift; exit is non-zero and drifted scenarios are listed with the differing
top-level keys. Generated plans are therefore committed artifacts in the
example project, and CI runs `compile --check` on the committed plans before
recompiling, then again after.

## Metrics (RFC §8.4) — exact definitions

`rift metrics [--platform web] [--json]` derives everything from project
assets plus `evidence/*.json` run indexes. Nothing is estimated: absent data
is reported as `n/a`. A *capability reference* is one occurrence of a
capability in one scenario's `capabilities` list; references are resolved on
the chosen platform (default `web`) with the same rules as
`knowledge resolve`.

| Metric | Definition |
|---|---|
| Knowledge Reuse Rate | Resolved references whose capability is also used by at least one *other* scenario (distinct-scenario count ≥ 2) ÷ total references |
| Exploration Ratio | Gap references (missing capability/recipe, only-UNVERIFIED, retired, ambiguous) ÷ total references — the share of steps that would need exploration |
| Cache Hit Rate | Resolved references (TESTED/STABLE recipe found by retrieval) ÷ total references |
| Token per Scenario | Total recorded exploration tokens ÷ scenario count. The total splits into successful (`explorationTokens`/`tokens` in an evidence index or candidate provenance) and failed (negative-knowledge `tokens_used` in `knowledge/negative/*.yaml`, cumulative per deduped record); each class is `n/a` when unrecorded, never silently zero. Reporting provenance only understates cost (Step 5: 5,955 successful vs 17,528 total). Regression tokens are 0 |
| Regression LLM Calls | 0 by construction: compile/regression/verify code paths make no LLM calls (RFC §14); evidence indexes record `llmCalls: 0`, and any recorded total is reported alongside |
| Knowledge Coverage | Capabilities with at least one TESTED/STABLE recipe (any platform) ÷ total capabilities |
| Recipe Reuse Count | Per recipe: scenario references (each occurrence) whose capability selects this recipe for its platform, with the scenario list |
| Verification Success Rate | Candidates with a passed verification record ÷ candidates with any recorded verification attempt (`verification` or `verification_attempts`); `n/a` when none. Raw attempt counts are reported too |

Example project (3 scenarios, 7 references): Knowledge Reuse Rate 71.4%
(5/7 — `identity.login` ×3 and `cart.add_item` ×2 are cross-scenario),
Exploration Ratio 0%, Cache Hit Rate 100%, Knowledge Coverage 100% (4/4),
Token per Scenario `n/a` (nothing recorded), Regression LLM Calls 0,
Verification Success Rate `n/a` (the example candidate stays UNVERIFIED with
no attempts).

## Not in Phase 2

Phase 2 is knowledge-reuse infrastructure only (RFC-0001 §16): registry,
L0–L3 retrieval, candidate lifecycle, independent verification, quality
gates, compiler/DAG, metrics. `explore` is **not** part of Phase 2 — it is
defined separately by RFC-0002 as a capability built on top of this
infrastructure, sequenced after the Phase 2 loop is accepted.
`diagnose`/`repair` remain Phase 3 (failure classification, health
management, G3/G5); provider setup for AI exploration is `rift configure`
(see the [configure guide](configure.md)). Unknown CLI commands exit 2
rather than faking behavior. No vector database, no dashboard, no
automatic promotion, no new platform adapters.
