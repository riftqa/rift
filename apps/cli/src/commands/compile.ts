import type { ExecutionPlan, Platform, Scenario } from "@rift/contracts";
import { generateK6Script } from "@rift/runner-performance";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseOptions, parsePlatform } from "../lib/options.js";
import {
  compileProjectScenario, differingKeys, pickScenarios, planFileName, planForComparison,
} from "../lib/plan.js";
import { type Project, loadProject } from "../project.js";

/** `rift compile --check`: recompile and diff against generated/*.plan.json.
 *  A missing artifact, an unparseable artifact, a stale artifact for a
 *  deleted scenario, or a scenario that no longer compiles is drift. */

function cmdCompileCheck(
  project: Project, scenarios: Scenario[], envName: string | undefined,
  checkAll: boolean, platform?: Platform,
): number {
  const drifted: string[] = [];
  // Phase 5: also drift-check any committed per-platform artifacts.
  const checks: Array<{ scenario: Scenario; platform?: Platform }> =
    scenarios.map((scenario) => ({ scenario, ...(platform ? { platform } : {}) }));
  if (checkAll && !platform) {
    const generatedDir = join(project.root, "generated");
    if (existsSync(generatedDir)) {
      for (const entry of readdirSync(generatedDir).sort()) {
        const m = entry.match(/^(.+)\.(web|ios|android|api|performance)\.plan\.json$/);
        if (!m) continue;
        const scenario = scenarios.find((s) => s.id === m[1]);
        if (scenario) checks.push({ scenario, platform: m[2] as Platform });
      }
    }
  }
  for (const { scenario, platform: checkPlatform } of checks) {
    const fileName = planFileName(scenario.id, checkPlatform);
    const path = join(project.root, "generated", fileName);
    let fresh: ExecutionPlan;
    try {
      fresh = compileProjectScenario(project, scenario, envName,
        checkPlatform ? { platform: checkPlatform } : {});
    } catch (e) {
      drifted.push(scenario.id);
      console.log(`✗ drift ${scenario.id}: no longer compiles (${(e as Error).message})`);
      continue;
    }
    if (!existsSync(path)) {
      drifted.push(scenario.id);
      console.log(`✗ drift ${scenario.id}: generated/${fileName} is missing (run: rift compile ${scenario.id}${checkPlatform ? ` --platform ${checkPlatform}` : ""})`);
      continue;
    }
    let stored: unknown;
    try {
      stored = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      drifted.push(scenario.id);
      console.log(`✗ drift ${scenario.id}: generated/${fileName} is not valid JSON`);
      continue;
    }
    if (planForComparison(stored) === planForComparison(fresh)) {
      console.log(`✓ no drift ${scenario.id}${checkPlatform ? ` (${checkPlatform})` : ""}: generated/${fileName} reproduces from current knowledge`);
    } else {
      drifted.push(scenario.id);
      const storedCopy = JSON.parse(JSON.stringify(stored)) as {
        provenance?: Record<string, unknown>;
      };
      const freshCopy = JSON.parse(JSON.stringify(fresh)) as {
        provenance?: Record<string, unknown>;
      };
      if (storedCopy.provenance) delete storedCopy.provenance.generated_at;
      if (freshCopy.provenance) delete freshCopy.provenance.generated_at;
      console.log(`✗ drift ${scenario.id}: generated/${fileName} differs from recompiled plan (differing: ${differingKeys(storedCopy, freshCopy).join(", ") || "provenance"}; run: rift compile ${scenario.id}${checkPlatform ? ` --platform ${checkPlatform}` : ""})`);
    }
  }
  if (checkAll) {
    const generatedDir = join(project.root, "generated");
    const known = new Set(checks.map(({ scenario, platform: cp }) =>
      planFileName(scenario.id, cp)));
    if (existsSync(generatedDir)) {
      for (const entry of readdirSync(generatedDir).sort()) {
        if (entry.endsWith(".plan.json") && !known.has(entry)) {
          drifted.push(entry.replace(/\.plan\.json$/, ""));
          console.log(`✗ drift ${entry}: stale artifact, no such scenario in scenarios/`);
        }
      }
    }
  }
  if (drifted.length > 0) {
    console.log(`\nCompile check FAILED: drift in ${drifted.join(", ")}`);
    return 1;
  }
  console.log(`\nCompile check PASSED: ${checks.length} scenario plan(s) reproduce exactly (generated_at excluded)`);
  return 0;
}

export function cmdCompile(args: string[]): number {
  const { positional, flags } = parseOptions(args);
  const project = loadProject(flags.project ?? ".");
  const scenarios = pickScenarios(project, positional[0]);
  const platform = flags.platform ? parsePlatform(flags) : undefined;
  if (flags.check) {
    return cmdCompileCheck(project, scenarios, flags.env, !positional[0], platform);
  }
  for (const scenario of scenarios) {
    const plan = compileProjectScenario(project, scenario, flags.env,
      platform ? { platform } : {});
    const dir = join(project.root, "generated");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, planFileName(scenario.id, platform));
    writeFileSync(path, `${JSON.stringify(plan, null, 2)}\n`);
    console.log(`✓ compiled ${scenario.id}${platform ? ` (${platform})` : ""}: ${plan.steps.length} steps, `
      + `recipes ${plan.provenance.recipe_versions.map((r) => `${r.id}@${r.version}`).join(", ")}`);
    console.log(`  plan: ${path}`);
    if (plan.platform === "performance" || plan.steps.some((s) => s.platform === "performance")) {
      const scriptPath = join(dir, platform
        ? `${scenario.id}.${platform}.k6.js` : `${scenario.id}.k6.js`);
      writeFileSync(scriptPath, generateK6Script(plan, { baseUrl: plan.baseUrl }));
      console.log(`  k6 script: ${scriptPath} (deterministic; thresholds are assertions)`);
    console.log(`  provenance: scenario ${plan.provenance.scenario_hash.slice(0, 19)}…, `
      + `compiler ${plan.provenance.compiler_version}, generated_at ${plan.provenance.generated_at}`);
    }
  }
  return 0;
}
