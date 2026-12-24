
import type { Metrics, } from "@rift/knowledge";
import { registryFromProject } from "../lib/knowledge.js";
import { formatRatio, parseOptions, parsePlatform } from "../lib/options.js";
import { evolutionMetrics } from "../lib/runs.js";
import { loadProject } from "../project.js";

function printMetrics(m: Metrics): void {
  console.log(`RIFT metrics (platform ${m.platform})`);
  console.log(`  counts: scenarios=${m.counts.scenarios} capabilities=${m.counts.capabilities} recipes=${m.counts.recipes} assertions=${m.counts.assertions} candidates=${m.counts.candidates} domain=${m.counts.domainDocs} evidenceRuns=${m.counts.evidenceRuns}`);
  console.log(`  capability refs: total=${m.totalCapabilityRefs} resolved=${m.resolvedRefs} gaps=${m.gapRefs}`);
  console.log(`  Knowledge Reuse Rate: ${formatRatio(m.knowledgeReuseRate)}`);
  console.log(`  Exploration Ratio: ${formatRatio(m.explorationRatio)}`);
  console.log(`  Cache Hit Rate: ${formatRatio(m.cacheHitRate)}`);
  console.log(`  Knowledge Coverage: ${formatRatio(m.knowledgeCoverage)}`);
  const t = m.tokenPerScenario;
  console.log(t.value === null
    ? "  Token per Scenario: n/a (no exploration tokens recorded in evidence/candidate/negative-knowledge files; regression 0)"
    : `  Token per Scenario: ${t.value.toFixed(1)} exploration tokens (total ${t.totalExplorationTokens} = successful ${t.successfulExplorationTokens ?? "n/a"} + failed ${t.failedExplorationTokens ?? "n/a"}, recorded in ${t.sources.join(", ")}; regression 0)`);
  console.log(`  Regression LLM Calls: ${m.regressionLlmCalls.value} (${m.regressionLlmCalls.basis}${m.regressionLlmCalls.recordedInEvidence !== null ? `; recorded in evidence: ${m.regressionLlmCalls.recordedInEvidence}` : ""})`);
  const v = m.verificationSuccessRate;
  console.log(`  Verification Success Rate: ${formatRatio(v)} candidates passed of candidates with recorded attempts (attempts=${v.totalAttempts}, passedAttempts=${v.passedAttempts})`);
  console.log("  Recipe Reuse Count:");
  for (const r of m.recipeReuseCounts) {
    console.log(`    ${r.id} (capability=${r.capabilityId}, platform=${r.platform}, lifecycle=${r.lifecycle}): ${r.reuseCount}${r.usedByScenarios.length ? ` [${r.usedByScenarios.join(", ")}]` : ""}`);
  }
}

export function cmdMetrics(args: string[]): number {
  const { flags } = parseOptions(args);
  const project = loadProject(flags.project ?? ".");
  const metrics = registryFromProject(project).metrics(parsePlatform(flags));
  const evolution = evolutionMetrics(project);
  if (flags.json) {
    console.log(JSON.stringify({ ...metrics, evolution }, null, 2));
  } else {
    printMetrics(metrics);
    console.log("  Evolution (Phase 3, RFC §11):");
    console.log(`    Failure Clusters: ${evolution.failureClusterCount}`
      + (evolution.failureClusters.length
        ? ` (${evolution.failureClusters.map((c) => `${c.category}x${c.count}`).join(", ")})`
        : ""));
    console.log(`    Diagnoses by Category: ${
      Object.entries(evolution.diagnosesByCategory)
        .map(([k, v]) => `${k}=${v}`).join(" ") || "-"}`);
    console.log(`    Recipe Health Distribution: ${
      Object.entries(evolution.healthDistribution)
        .map(([k, v]) => `${k}=${v}`).join(" ")}`);
    console.log(`    Repair Success Rate: ${formatRatio(evolution.repairSuccessRate)}`
      + " verified repair candidates / repair candidates");
  }
  return 0;
}
