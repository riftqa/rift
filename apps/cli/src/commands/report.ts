import { junitXml, markdownReport } from "@rift/reporter";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { registryFromProject } from "../lib/knowledge.js";
import { parseOptions, parsePlatform } from "../lib/options.js";
import { projectName, reportRuns } from "../lib/runs.js";
import { loadProject } from "../project.js";

/** Phase 6 CI reporting: JUnit XML for test reporting, Markdown for PR
 *  summaries, from recorded evidence only. */
export function cmdReport(args: string[]): number {
  const { flags } = parseOptions(args);
  const format = flags.format ?? "markdown";
  if (format !== "junit" && format !== "markdown") {
    console.error(`✗ rift report: --format must be junit or markdown (got "${format}")`);
    return 1;
  }
  const project = loadProject(flags.project ?? ".");
  const runs = reportRuns(project);
  let content: string;
  if (format === "junit") {
    content = junitXml(runs, projectName(project));
  } else {
    const registry = registryFromProject(project);
    const health = registry.healthReport({
      agingDays: ((project.profile.lifecycle ?? {}) as { agingDays?: number })
        .agingDays ?? 14,
    });
    content = markdownReport({
      projectName: projectName(project), runs,
      metrics: registry.metrics(parsePlatform(flags)),
      health: {
        distribution: health.distribution,
        broken: health.queues.broken, suspect: health.queues.suspect,
        aging: health.queues.aging,
      },
      generatedAt: new Date().toISOString(),
    });
  }
  if (flags.out) {
    const path = resolve(flags.out);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    console.log(`✓ report written: ${path} (${format}, ${runs.length} run(s))`);
  } else {
    console.log(content);
  }
  return 0;
}
