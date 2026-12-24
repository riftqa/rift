import { parseOptions, parsePlatform } from "../lib/options.js";
import { compileProjectScenario, pickScenarios } from "../lib/plan.js";
import { executeRemoteOutcome } from "../lib/remote.js";
import {
  executePlan, newRunId, printRun, runWithScenarioFixtures,
} from "../lib/run.js";
import { loadProject, resolveEnvironment } from "../project.js";

export async function cmdRegression(args: string[]): Promise<number> {
  const { positional, flags } = parseOptions(args);
  const project = loadProject(flags.project ?? ".");
  const scenarios = pickScenarios(project, positional[0]);
  const platform = flags.platform ? parsePlatform(flags) : undefined;
  let allPassed = true;
  for (const scenario of scenarios) {
    const plan = compileProjectScenario(project, scenario, flags.env,
      platform ? { platform } : {});
    const runId = scenarios.length === 1
      ? newRunId(flags, scenario.id)
      : newRunId({}, scenario.id);
    console.log(`▶ regression ${scenario.id} (env ${plan.environment}, run ${runId}, zero LLM)`);
    // Phase 4 data factory (RFC §13.2): setup fixtures create real backend
    // data first; teardown cleanup always runs, even when the scenario fails.
    const env = resolveEnvironment(project, flags.env);
    // Phase 6: --remote (or environment runner.remote=true) dispatches
    // the compiled plan to a remote runner; assertions/evidence return
    // with the result. Local execution remains the default.
    const { outcome, setupFailed, teardownFailed } = await runWithScenarioFixtures(
      project, scenario, flags.env, (fields) =>
        (flags.remote || env.runner?.remote)
          ? executeRemoteOutcome(
            project, plan, env, runId, scenario.assertions, fields, flags)
          : executePlan(
            project, plan, flags.env, runId, scenario.assertions, fields));
    if (outcome) printRun(outcome);
    if (teardownFailed) allPassed = false;
    const passed = !setupFailed && Boolean(outcome?.passed);
    console.log(passed
      ? `✓ regression PASSED: ${scenario.id}`
      : `✗ regression FAILED: ${scenario.id}`);
    if (!passed) allPassed = false;
  }
  return allPassed ? 0 : 1;
}
