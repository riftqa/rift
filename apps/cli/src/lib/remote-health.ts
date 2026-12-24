import type { ExecutionPlan, Recipe } from "@rift/contracts";

/**
 * Remote-runner stale-plan health recheck (PR #8 audit follow-up,
 * RFC-0002 Step 2): a compiled plan is a derived artifact, so before
 * POST /execute runs it, every recipe it references is re-checked
 * against the project's CURRENT knowledge by id+version. A recipe
 * degraded to SUSPECT/BROKEN after compilation, an unknown
 * recipe/version, or missing provenance rejects the plan — the
 * verify exemption does not apply to ordinary remote execution.
 * Missing health means HEALTHY (stated compat policy).
 */
export function validatePlanRecipeHealth(
  plan: ExecutionPlan | undefined,
  recipes: Array<{ data: Recipe }>,
): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  if (!plan || typeof plan !== "object") {
    return { ok: false, problems: ["plan is missing"] };
  }
  const declared = plan.provenance?.recipe_versions;
  if (!Array.isArray(declared) || declared.length === 0) {
    problems.push("plan provenance.recipe_versions is missing or empty; recipe health cannot be rechecked");
  }
  const refs = new Map<string, string>();
  for (const ref of declared ?? []) {
    if (ref && typeof ref.id === "string" && typeof ref.version === "string") {
      refs.set(ref.id, ref.version);
    } else {
      problems.push("plan provenance contains a malformed recipe_versions entry");
    }
  }
  for (const step of plan.steps ?? []) {
    const declaredVersion = refs.get(step.recipeId);
    if (declaredVersion === undefined) {
      problems.push(
        `step "${step.step_key}" references recipe "${step.recipeId}" absent from plan provenance`);
    } else if (declaredVersion !== step.recipeVersion) {
      problems.push(
        `step "${step.step_key}" recipe "${step.recipeId}" version ${step.recipeVersion} != provenance version ${declaredVersion}`);
    }
    refs.set(step.recipeId, step.recipeVersion);
  }
  for (const [id, version] of [...refs.entries()].sort()) {
    const current = recipes.find((r) => r.data.id === id)?.data;
    if (!current) {
      problems.push(`recipe "${id}@${version}" is unknown to this project; refusing stale/foreign plan`);
      continue;
    }
    if (current.version !== version) {
      problems.push(
        `recipe "${id}" plan version ${version} != current version ${current.version} (lifecycle=${current.lifecycle} health=${current.health ?? "HEALTHY"}); recompile against current knowledge`);
      continue;
    }
    const health = current.health ?? "HEALTHY";
    if (current.lifecycle !== "TESTED" && current.lifecycle !== "STABLE") {
      problems.push(
        `recipe "${id}@${version}" lifecycle=${current.lifecycle} health=${health}; only TESTED/STABLE knowledge may execute remotely`);
    } else if (health === "SUSPECT" || health === "BROKEN") {
      problems.push(
        `recipe "${id}@${version}" lifecycle=${current.lifecycle} health=${health}; unhealthy knowledge must not execute (stale plan rejected)`);
    }
  }
  return { ok: problems.length === 0, problems };
}
