import { evaluateAssertions } from "@rift/assertion";
import { compileScenario } from "@rift/compiler";
import type {
  AssertionContract, DataFixture, ExecutionPlan, Platform, Recipe, Scenario,
} from "@rift/contracts";
import { writeEvidenceIndex } from "@rift/evidence";
import { cleanupFixtureData, createFixtureData, HttpApiAdapter } from "@rift/runner-api";
import { AgentDeviceMobileAdapter } from "@rift/runner-mobile";
import { K6PerformanceAdapter } from "@rift/runner-performance";
import type { RunnerAdapter, RunnerResult } from "@rift/runner-protocol";
import { AgentBrowserWebAdapter } from "@rift/runner-web";
import { join } from "node:path";
import { type Project, byId, resolveEnvironment, secretRefs } from "../project.js";

export interface RunOutcome {
  result: RunnerResult;
  assertions: ReturnType<typeof evaluateAssertions>;
  evidenceIndex: string;
  passed: boolean;
}

export async function executePlan(
  project: Project, plan: ExecutionPlan, envName: string | undefined,
  runId: string, assertionIds: string[],
  initialFields: Record<string, string> = {},
  opts: { keepWebSessionOpen?: boolean } = {},
): Promise<RunOutcome> {
  const env = resolveEnvironment(project, envName);
  const artifactsDir = join(project.root, ".rift", "runs", runId);
  // Phase 4: execute contiguous per-platform segments in plan order,
  // carrying extracted evidence fields across adapters (Web order_id ->
  // API verification), so one Assertion Contract judges combined evidence.
  const segments: Array<{ platform: Platform; steps: ExecutionPlan["steps"] }> = [];
  for (const step of plan.steps) {
    const last = segments[segments.length - 1];
    if (last && last.platform === step.platform) last.steps.push(step);
    else segments.push({ platform: step.platform, steps: [step] });
  }
  let fields: Record<string, string> = { ...initialFields };
  const allSteps: RunnerResult["steps"] = [];
  const allEvidence: RunnerResult["evidence"] = [];
  let finalUrl: string | undefined;
  let status: RunnerResult["status"] = "PASSED";
  const startedAt = new Date().toISOString();
  for (const segment of segments) {
    const adapter: RunnerAdapter = segment.platform === "api"
      ? new HttpApiAdapter()
      : segment.platform === "ios" || segment.platform === "android"
        ? new AgentDeviceMobileAdapter({ platform: segment.platform })
        : segment.platform === "performance"
          ? new K6PerformanceAdapter()
          : new AgentBrowserWebAdapter({
              keepSessionOpen: opts.keepWebSessionOpen ?? false,
            });
    const context = {
      runId, environment: env.name, baseUrl: env.baseUrl,
      secretRefs: secretRefs(project),
      projectRoot: project.root, artifactsDir, fields,
      platform: segment.platform,
      ...(env.device ? { device: env.device } : {}),
      ...(env.runner ? { runnerEndpoint: env.runner.endpoint } : {}),
    };
    let segmentResult: RunnerResult;
    try {
      await adapter.initialize(context);
      segmentResult = await adapter.execute(
        { ...plan, platform: segment.platform, steps: segment.steps,
          requiredCapabilities: segment.platform === "api" ? ["http"]
            : segment.platform === "performance" ? ["load_test"]
            : segment.platform === "ios" || segment.platform === "android"
              ? ["semantic_locator", "screenshot", "device"]
              : ["semantic_locator", "screenshot"] }, context);
    } finally {
      await adapter.cleanup(context).catch(() => undefined);
    }
    allSteps.push(...segmentResult.steps);
    allEvidence.push(...segmentResult.evidence);
    fields = { ...fields, ...(segmentResult.fields ?? {}) };
    if (segmentResult.url) finalUrl = segmentResult.url;
    if (segmentResult.status !== "PASSED") {
      status = segmentResult.status;
      break;
    }
  }
  const result: RunnerResult = {
    runId, status, startedAt, finishedAt: new Date().toISOString(),
    steps: allSteps, evidence: allEvidence, fields,
    ...(finalUrl ? { url: finalUrl } : {}),
  };
  const contractsById = byId(project.assertions);
  const contracts: AssertionContract[] = [];
  for (const id of assertionIds) {
    const contract = contractsById.get(id);
    if (!contract) throw new Error(`assertion contract "${id}" not found`);
    contracts.push(contract);
  }
  const visible: Record<string, boolean> = {};
  for (const step of result.steps) {
    if (step.status === "PASSED") visible[step.step_key] = true;
  }
  const assertions = evaluateAssertions(contracts, {
    ...(result.url ? { url: result.url } : {}),
    fields: result.fields ?? {}, visible,
  });
  const passed = result.status === "PASSED"
    && assertions.every((a) => a.status === "PASSED");
  const planStepByKey = new Map(plan.steps.map((s) => [s.step_key, s]));
  // §12.6: token/password-like evidence fields never persist in the index.
  const redactFields = (fields: Record<string, string> | undefined) =>
    Object.fromEntries(Object.entries(fields ?? {}).map(([k, v]) =>
      [k, /token|password|secret/i.test(k) ? "[redacted]" : v]));
  const evidenceIndex = writeEvidenceIndex(project.root, {
    runId, scenarioId: plan.scenarioId,
    status: passed ? "PASSED" : "FAILED",
    createdAt: new Date().toISOString(),
    llmCalls: 0,
    environment: env.name,
    adapter: [...new Set(plan.steps.map((s) => s.adapter))].join("+"),
    ...(result.url ? { url: result.url } : {}),
    recipeVersions: plan.provenance.recipe_versions,
    evidence: result.evidence,
    fields: redactFields(result.fields),
    assertions: assertions.map((a) => ({
      id: a.id, kind: a.kind, status: a.status, message: a.message,
      ...(a.missingEvidence.length ? { missingEvidence: a.missingEvidence } : {}),
    })),
    steps: result.steps.map((s) => {
      const planStep = planStepByKey.get(s.step_key);
      return {
        step_key: s.step_key, status: s.status, durationMs: s.durationMs,
        ...(planStep ? {
          capabilityId: planStep.capabilityId,
          recipeId: planStep.recipeId,
          recipeVersion: planStep.recipeVersion,
          scope: [planStep.scope.app, planStep.scope.page, planStep.scope.container]
            .filter(Boolean).join("/"),
        } : {}),
        ...(s.error ? { error: s.error } : {}),
        ...(s.locator ? { locator: s.locator } : {}),
        ...(s.fields ? { fields: redactFields(s.fields) } : {}),
      };
    }),
  });
  return { result, assertions, evidenceIndex, passed };
}

export function printRun(outcome: RunOutcome): void {
  for (const step of outcome.result.steps) {
    const mark = step.status === "PASSED" ? "✓" : step.status === "SKIPPED" ? "–" : "✗";
    const loc = step.locator
      ? ` [${step.locator.strategy} matches=${step.locator.matches}`
        + `${step.locator.container ? ` container=${step.locator.container}` : ""}]`
      : "";
    console.log(`  ${mark} ${step.step_key} (${step.durationMs}ms)${loc}`
      + `${step.error ? ` — ${step.error.message}` : ""}`);
  }
  for (const a of outcome.assertions) {
    console.log(`  ${a.status === "PASSED" ? "✓" : "✗"} assertion ${a.id} (${a.kind}): ${a.message}`);
  }
  console.log(`  evidence index: ${outcome.evidenceIndex}`);
}

export function newRunId(flags: Record<string, string>, label: string): string {
  if (flags["run-id"]) return flags["run-id"];
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `run-${stamp}-${label.replace(/[^A-Za-z0-9_-]/g, "-")}`;
}

export interface ScenarioFixtureRun<T = RunOutcome> {
  outcome?: T;
  setupFailed: boolean;
  teardownFailed: boolean;
}

/**
 * Phase 4 data factory lifecycle shared by regression, verify and
 * explore (RFC §13.2): setup fixtures create real backend data in
 * declared order (fail-stop), the scenario executes with the setup
 * fields, and teardown cleanup always runs (reverse order,
 * fail-continue). Callers decide how a setup/teardown failure fails
 * the run; the optional fieldsForCleanup extracts extra fields (e.g.
 * recipe-extracted ids) used by teardown templates.
 */
export async function runWithScenarioFixtures<T = RunOutcome>(
  project: Project, scenario: Scenario, envName: string | undefined,
  run: (fields: Record<string, string>) => Promise<T>,
  fieldsForCleanup: (outcome: T) => Record<string, string> =
    (outcome) => (outcome as unknown as RunOutcome)?.result?.fields ?? {},
): Promise<ScenarioFixtureRun<T>> {
  const env = resolveEnvironment(project, envName);
  const fixturesById = byId(project.fixtures);
  const setupFixtures: DataFixture[] = [];
  let fields: Record<string, string> = {};
  let setupFailed = false;
  for (const fixtureId of scenario.setup ?? []) {
    const fixture = fixturesById.get(fixtureId);
    if (!fixture) {
      throw new Error(`scenario setup references missing fixture "${fixtureId}"`);
    }
    try {
      const created = await createFixtureData(fixture, {
        baseUrl: env.baseUrl, fields, secretRefs: secretRefs(project),
      });
      fields = { ...fields, ...created.fields };
      setupFixtures.push(fixture);
      console.log(`  ✓ setup fixture ${fixture.id}@${fixture.version}: created `
        + `${fixture.required_fields.map((f) => `${f}=${/token|password|secret/i.test(f) ? "[redacted]" : created.fields[f]}`).join(", ")} (HTTP ${created.createStatus})`);
    } catch (e) {
      setupFailed = true;
      console.log(`  ✗ setup fixture ${fixture.id}: ${(e as Error).message}`);
      break;
    }
  }
  let outcome: T | undefined;
  let teardownFailed = false;
  try {
    if (!setupFailed) outcome = await run(fields);
  } finally {
    const teardownIds = scenario.teardown ?? scenario.setup ?? [];
    const outcomeFields = outcome !== undefined
      ? fieldsForCleanup(outcome) : {};
    for (const fixtureId of [...teardownIds].reverse()) {
      const fixture = fixturesById.get(fixtureId);
      if (!fixture?.cleanup) continue;
      if (!setupFixtures.some((f) => f.id === fixtureId)
        && !(scenario.teardown ?? []).includes(fixtureId)) continue;
      try {
        const status = await cleanupFixtureData(fixture, {
          baseUrl: env.baseUrl,
          fields: { ...fields, ...outcomeFields },
          secretRefs: secretRefs(project),
        });
        console.log(`  ✓ teardown fixture ${fixture.id}: cleanup HTTP ${status}`);
      } catch (e) {
        teardownFailed = true;
        console.log(`  ✗ teardown fixture ${fixture.id}: ${(e as Error).message}`);
      }
    }
  }
  return { ...(outcome ? { outcome } : {}), setupFailed, teardownFailed };
}

/** Compile+execute a scenario, optionally substituting one capability's
 *  recipe (candidate or old version) — used by verify G5 (§10.6). */
export async function runScenarioWithRecipe(
  project: Project, scenario: Scenario, override: Recipe | undefined,
  envName: string | undefined, runId: string, assertionIds: string[],
  initialFields: Record<string, string> = {},
): Promise<RunOutcome> {
  const env = resolveEnvironment(project, envName);
  const capability = override
    ? byId(project.capabilities).get(override.capabilityId) : undefined;
  const recipes = override
    ? [...project.recipes.map((r) => r.data)
      .filter((r) => r.capabilityId !== override.capabilityId), override]
    : project.recipes.map((r) => r.data);
  const plan = compileScenario({
    scenario,
    capabilities: new Map([...byId(project.capabilities)].map(([id, cap]) => [
      id,
      override && id === override.capabilityId && capability
        ? { ...cap, implementations: [{ recipeId: override.id, platform: override.platform, adapter: override.adapter }] }
        : cap,
    ])),
    recipes,
    platform: override?.platform ?? scenario.platform ?? "web",
    environment: env.name,
    environmentProfile: { name: env.name, baseUrl: env.baseUrl },
    baseUrl: env.baseUrl,
    allowedLifecycles: ["TESTED", "STABLE"],
    ...(override ? { lifecycleExemptRecipeIds: [override.id] } : {}),
  });
  return executePlan(project, plan, envName, runId, assertionIds, initialFields);
}
