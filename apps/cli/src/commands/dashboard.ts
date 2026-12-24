
import { dashboardHtml } from "@rift/reporter";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { registryFromProject } from "../lib/knowledge.js";
import { parseOptions, parsePlatform } from "../lib/options.js";
import { evolutionMetrics, projectName, reportRuns } from "../lib/runs.js";
import { loadProject } from "../project.js";

/** Phase 6 optional dashboard: one self-contained HTML file from recorded
 *  data (metrics, health, coverage matrix, failure clusters, recent runs). */
export function cmdDashboard(args: string[]): number {
  const { flags } = parseOptions(args);
  const project = loadProject(flags.project ?? ".");
  const registry = registryFromProject(project);
  const metrics = registry.metrics(parsePlatform(flags));
  const health = registry.healthReport({
    agingDays: ((project.profile.lifecycle ?? {}) as { agingDays?: number })
      .agingDays ?? 14,
  });
  const html = dashboardHtml({
    projectName: projectName(project),
    generatedAt: new Date().toISOString(),
    metrics: {
      counts: metrics.counts,
      ratios: {
        "Knowledge Reuse Rate": metrics.knowledgeReuseRate,
        "Exploration Ratio": metrics.explorationRatio,
        "Cache Hit Rate": metrics.cacheHitRate,
        "Knowledge Coverage": metrics.knowledgeCoverage,
        "Verification Success Rate": metrics.verificationSuccessRate,
      },
    },
    healthDistribution: health.distribution,
    coverage: registry.platformCoverage(),
    failureClusters: evolutionMetrics(project).failureClusters,
    recentRuns: reportRuns(project).slice(-20).reverse(),
  });
  const path = resolve(flags.out ?? join(project.root, "dashboard.html"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, html);
  console.log(`✓ dashboard written: ${path} (single self-contained HTML, no external assets)`);
  return 0;
}
