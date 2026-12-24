import { compileScenario, stableStringify } from "@rift/compiler";
import type { ExecutionPlan, Platform, Recipe, Scenario } from "@rift/contracts";
import { type Project, byId, resolveEnvironment } from "../project.js";

export function compileProjectScenario(
  project: Project, scenario: Scenario, envName: string | undefined,
  opts: { extraRecipes?: Recipe[]; exemptRecipeIds?: string[]; platform?: Platform } = {},
): ExecutionPlan {
  const env = resolveEnvironment(project, envName);
  return compileScenario({
    scenario,
    capabilities: byId(project.capabilities),
    recipes: [...project.recipes.map((r) => r.data), ...(opts.extraRecipes ?? [])],
    ...(opts.platform ? { platform: opts.platform } : {}),
    environment: env.name,
    environmentProfile: { name: env.name, baseUrl: env.baseUrl },
    baseUrl: env.baseUrl,
    allowedLifecycles: ["TESTED", "STABLE"],
    ...(opts.exemptRecipeIds ? { lifecycleExemptRecipeIds: opts.exemptRecipeIds } : {}),
  });
}

export function pickScenarios(project: Project, id: string | undefined): Scenario[] {
  const all = project.scenarios.map((s) => s.data)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!id) return all;
  const found = all.find((s) => s.id === id);
  if (!found) {
    throw new Error(`scenario "${id}" not found (have: ${all.map((s) => s.id).join(", ") || "none"})`);
  }
  return [found];
}

/** Plan comparison for drift detection: everything except the generation
 *  timestamp must reproduce exactly (RFC §5.4). */
export function planForComparison(plan: unknown): string {
  const copy = JSON.parse(JSON.stringify(plan)) as {
    provenance?: Record<string, unknown>;
  };
  if (copy.provenance) delete copy.provenance.generated_at;
  return stableStringify(copy);
}

export function differingKeys(a: unknown, b: unknown): string[] {
  const left = (a ?? {}) as Record<string, unknown>;
  const right = (b ?? {}) as Record<string, unknown>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])]
    .filter((key) => stableStringify(left[key]) !== stableStringify(right[key]))
    .sort();
}

/** Explicit --platform plans are suffixed so per-platform artifacts coexist
 *  with the default-platform plan instead of overwriting it (Phase 5). */
export function planFileName(scenarioId: string, platform?: Platform): string {
  return platform ? `${scenarioId}.${platform}.plan.json` : `${scenarioId}.plan.json`;
}
