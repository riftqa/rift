import { clusterDiagnoses, healthAfterDiagnoses } from "@rift/evolution";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { registryFromProject } from "../lib/knowledge.js";
import { parseOptions } from "../lib/options.js";
import { diagnoseAll } from "../lib/runs.js";
import { loadProject } from "../project.js";

export function cmdDiagnose(args: string[]): number {
  const { positional, flags } = parseOptions(args);
  const project = loadProject(flags.project ?? ".");
  const all = diagnoseAll(project);
  if (flags.clusters) {
    const clusters = clusterDiagnoses(all.flatMap(({ run, diagnoses }) =>
      diagnoses.map((diagnosis) => ({
        diagnosis, adapter: run.adapter, environment: run.environment,
      }))));
    if (flags.json) { console.log(JSON.stringify(clusters, null, 2)); return 0; }
    console.log(`failure clusters: ${clusters.length} cluster(s) across ${all.length} run(s) (RFC §11.5)`);
    for (const c of clusters) {
      console.log(`  [${c.category}] count=${c.count} step=${c.step_key ?? "-"} scope=${c.scope ?? "-"} `
        + `adapter=${c.adapter ?? "-"} env=${c.environment ?? "-"} recipeVersion=${c.recipeVersion ?? "-"}`);
      console.log(`    signature: ${c.failure_signature}`);
      console.log(`    runs: ${c.runIds.join(", ")} scenarios: ${c.scenarioIds.join(", ") || "-"}`);
    }
    return 0;
  }
  const runId = positional[0];
  if (!runId) {
    console.error("✗ rift diagnose: missing <run-id> (or use --clusters)");
    return 1;
  }
  const found = all.find((x) => x.run.runId === runId);
  if (!found) {
    console.error(`✗ run "${runId}" not found in evidence/ (have: ${all.map((x) => x.run.runId).join(", ") || "none"})`);
    return 1;
  }
  const { run, diagnoses, primary } = found;
  const registry = registryFromProject(project);
  const impactScenarios = [...new Set(diagnoses.flatMap((d) =>
    d.recipeId ? registry.impact(d.recipeId).scenarios : []))].sort();
  const record = {
    runId, scenarioId: run.scenarioId, status: run.status, primary,
    diagnosed_at: new Date().toISOString(),
    note: "diagnosis is a hypothesis with evidence (RFC §11.2), not a fact",
    diagnoses, affected_scenarios: impactScenarios,
  };
  const dir = join(project.root, "evidence");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${runId}.diagnosis.json`);
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
  if (flags.json) { console.log(JSON.stringify(record, null, 2)); }
  else {
    console.log(`▶ diagnose ${runId} scenario=${run.scenarioId ?? "-"} status=${run.status} primary=${primary}`);
    if (diagnoses.length === 0) console.log("  ✓ run passed; no failure to diagnose");
    for (const d of diagnoses) {
      console.log(`  [${d.category}] confidence=${d.confidence.toFixed(2)} step=${d.step_key ?? "-"} recipe=${d.recipeId ?? "-"}@${d.recipeVersion ?? "-"}`);
      console.log(`    rationale: ${d.rationale}`);
      for (const e of d.evidence) console.log(`    evidence: ${e}`);
      console.log(`    signature: ${d.failure_signature}`);
      console.log(`    health_action: ${d.health_action}; recommended: ${d.recommended_action}`);
    }
    console.log(`  affected scenarios: ${impactScenarios.join(", ") || "-"}`);
    console.log(`  diagnosis record: ${path}`);
  }
  if (flags["apply-health"]) {
    // §11.3: write health only on explicit request; diagnose is read-only
    // by default. History counts prior diagnoses for the same recipe.
    for (const d of diagnoses) {
      if (!d.recipeId) continue;
      const loaded = project.recipes.find((r) => r.data.id === d.recipeId);
      if (!loaded) continue;
      const prior = all.filter((x) => x.run.runId !== runId)
        .flatMap((x) => x.diagnoses)
        .filter((x) => x.recipeId === d.recipeId);
      const decision = healthAfterDiagnoses({
        current: loaded.data.health ?? "HEALTHY",
        diagnoses: [...prior, d],
      });
      const before = loaded.data.health ?? "HEALTHY";
      if (decision.health !== before) {
        loaded.data.health = decision.health;
        writeFileSync(join(project.root, loaded.file), stringifyYaml(loaded.data));
      }
      console.log(`  health ${d.recipeId}: ${before} -> ${decision.health} (${decision.rationale})`);
    }
  } else if (diagnoses.length > 0) {
    console.log("  health: unchanged (diagnose is read-only; use --apply-health to write §11.3 health changes)");
  }
  return primary === "PASSED" ? 0 : 1;
}
