import type { Metrics } from "@rift/knowledge";
import { validate } from "@rift/schema";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { registryFromProject } from "../lib/knowledge.js";
import { formatRatio, parseOptions, parsePlatform } from "../lib/options.js";
import { loadProject } from "../project.js";

/** Phase 6 multi-project management: rift-workspace.yaml lists project
 *  test repositories; each stays isolated, aggregation is read-only. */
interface WorkspaceProject { name: string; path: string; }
function loadWorkspace(flags: Record<string, string>): {
  file: string; projects: WorkspaceProject[];
} {
  const file = resolve(flags.workspace ?? "rift-workspace.yaml");
  if (!existsSync(file)) {
    throw new Error(`workspace config not found: ${file} (use --workspace <file>; format: projects: [{name, path}])`);
  }
  const parsed = parseYaml(readFileSync(file, "utf8")) as {
    projects?: Array<{ name?: string; path: string }>;
  };
  if (!Array.isArray(parsed.projects) || parsed.projects.length === 0) {
    throw new Error(`workspace config ${file} must list projects: [{name, path}]`);
  }
  const base = dirname(file);
  return {
    file,
    projects: parsed.projects.map((p) => ({
      name: p.name ?? p.path.split("/").filter(Boolean).pop() ?? p.path,
      path: resolve(base, p.path),
    })),
  };
}

export function cmdWorkspace(args: string[]): number {
  const [sub, ...rest] = args;
  const { flags } = parseOptions(rest);
  if (!["list", "validate", "metrics"].includes(sub ?? "")) {
    console.error(`rift workspace: unknown subcommand "${sub ?? ""}" (have: list, validate, metrics)`);
    return 2;
  }
  const workspace = loadWorkspace(flags);
  if (sub === "list") {
    if (flags.json) {
      console.log(JSON.stringify(workspace, null, 2));
      return 0;
    }
    console.log(`workspace ${workspace.file}: ${workspace.projects.length} project(s)`);
    for (const p of workspace.projects) {
      console.log(`  ${p.name} -> ${p.path}${existsSync(join(p.path, "rift.yaml")) ? "" : " (missing rift.yaml)"}`);
    }
    return 0;
  }
  let failures = 0;
  const perProject: Array<Record<string, unknown>> = [];
  for (const entry of workspace.projects) {
    try {
      const project = loadProject(entry.path);
      if (sub === "validate") {
        const pv = validate("project", project.profile);
        const counts = {
          scenarios: project.scenarios.length,
          capabilities: project.capabilities.length,
          recipes: project.recipes.length,
        };
        if (!pv.valid) failures++;
        perProject.push({ name: entry.name, path: entry.path, valid: pv.valid, errors: pv.errors, counts });
        if (!flags.json) {
          console.log(`${pv.valid ? "✓" : "✗"} ${entry.name}: ${pv.valid ? "profile valid" : pv.errors.join("; ")} `
            + `(scenarios=${counts.scenarios} capabilities=${counts.capabilities} recipes=${counts.recipes})`);
        }
      } else {
        const metrics = registryFromProject(project).metrics(parsePlatform(flags));
        perProject.push({ name: entry.name, path: entry.path, metrics });
        if (!flags.json) {
          console.log(`${entry.name}: reuse=${formatRatio(metrics.knowledgeReuseRate)} `
            + `coverage=${formatRatio(metrics.knowledgeCoverage)} `
            + `scenarios=${metrics.counts.scenarios} recipes=${metrics.counts.recipes} `
            + `evidenceRuns=${metrics.counts.evidenceRuns}`);
        }
      }
    } catch (e) {
      failures++;
      perProject.push({ name: entry.name, path: entry.path, error: (e as Error).message });
      if (!flags.json) console.log(`✗ ${entry.name}: ${(e as Error).message}`);
    }
  }
  if (sub === "metrics") {
    const ok = perProject.filter((p) => p.metrics) as Array<{
      metrics: Metrics;
    }>;
    const sum = (fn: (m: Metrics) => number) =>
      ok.reduce((n, p) => n + fn(p.metrics), 0);
    const aggregate = {
      projects: ok.length,
      scenarios: sum((m) => m.counts.scenarios),
      capabilities: sum((m) => m.counts.capabilities),
      recipes: sum((m) => m.counts.recipes),
      evidenceRuns: sum((m) => m.counts.evidenceRuns),
      totalCapabilityRefs: sum((m) => m.totalCapabilityRefs),
      resolvedRefs: sum((m) => m.resolvedRefs),
      gapRefs: sum((m) => m.gapRefs),
      regressionLlmCalls: 0,
    };
    if (flags.json) {
      console.log(JSON.stringify({ workspace: workspace.file, projects: perProject, aggregate }, null, 2));
    } else {
      console.log(`aggregate (${aggregate.projects} project(s)): scenarios=${aggregate.scenarios} `
        + `capabilities=${aggregate.capabilities} recipes=${aggregate.recipes} `
        + `evidenceRuns=${aggregate.evidenceRuns} refs resolved=${aggregate.resolvedRefs}/${aggregate.totalCapabilityRefs} `
        + `gaps=${aggregate.gapRefs} regressionLlmCalls=0`);
    }
  } else if (flags.json) {
    console.log(JSON.stringify({ workspace: workspace.file, projects: perProject }, null, 2));
  }
  return failures > 0 ? 1 : 0;
}
