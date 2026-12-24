import { checkAssertionStrength } from "@rift/assertion";
import { checkDynamicValueAnchors, compileScenario } from "@rift/compiler";
import type { AssertionContract, Candidate, Scenario } from "@rift/contracts";
import { evaluateG3, evaluateG5, checkRepairVerifyPrecheck } from "@rift/evolution";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { checkExploreVerifyPrecheck } from "@rift/explorer";
import {
  installedAssertionHashes, loadConfirmationRecord,
} from "./explore.js";
import { registryFromProject } from "../lib/knowledge.js";
import { parseOptions } from "../lib/options.js";
import { pickScenarios } from "../lib/plan.js";
import {
  type RunOutcome, executePlan, newRunId, printRun, runScenarioWithRecipe,
  runWithScenarioFixtures,
} from "../lib/run.js";
import { byId, loadProject, resolveEnvironment } from "../project.js";

export async function cmdVerify(args: string[]): Promise<number> {
  const { positional, flags } = parseOptions(args);
  const candidateId = positional[0];
  if (!candidateId) { console.error("✗ rift verify: missing <candidate-id>"); return 1; }
  const project = loadProject(flags.project ?? ".");
  const loaded = project.candidates.find((c) => c.data.id === candidateId);
  if (!loaded) {
    console.error(`✗ candidate "${candidateId}" not found in candidates/ `
      + `(have: ${project.candidates.map((c) => c.data.id).join(", ") || "none"})`);
    return 1;
  }
  const candidate: Candidate = loaded.data;
  // RFC-0002 §7.2 verify precheck: explore candidates must be
  // human-confirmed, hash-intact, and carry a matching Confirmation
  // Record before any gate runs. A blocked precheck is not a
  // verification attempt and records nothing.
  const confirmation = loadConfirmationRecord(project, candidate.id);
  if (candidate.exploration) {
    const precheck = checkExploreVerifyPrecheck(
      candidate,
      confirmation,
      installedAssertionHashes(project));
    if (precheck.length > 0) {
      console.error(`✗ verify blocked for explore candidate ${candidate.id}:`);
      for (const e of precheck) console.error(`  - ${e}`);
      return 1;
    }
    console.log(`✓ explore confirmation precheck passed for ${candidate.id}`);
  }
  if (candidate.kind === "repair" || candidate.repair_of) {
    const precheck = checkRepairVerifyPrecheck(candidate, confirmation);
    if (precheck.length > 0) {
      console.error(`✗ verify blocked for repair candidate ${candidate.id}:`);
      for (const e of precheck) console.error(`  - ${e}`);
      return 1;
    }
    console.log(`✓ repair review precheck passed for ${candidate.id}`);
  }
  const scenario = pickScenarios(project, candidate.scenario)[0] as Scenario;
  const assertionIds = candidate.assertions ?? scenario.assertions;
  const contractsById = byId(project.assertions);
  const contracts = assertionIds
    .map((id) => contractsById.get(id))
    .filter((c): c is AssertionContract => Boolean(c));

  console.log(`▶ verify candidate ${candidate.id} (recipe ${candidate.recipe.id}@${candidate.recipe.version}, `
    + `lifecycle ${candidate.recipe.lifecycle}, scenario ${scenario.id})`);
  const gates: Record<string, boolean> = {};

  // G4 static: dynamic-value anchors (RFC §10.5).
  const g4 = checkDynamicValueAnchors(candidate.recipe);
  gates.G4 = g4.ok;
  console.log(`  ${g4.ok ? "✓" : "✗"} G4 dynamic-value rejection: `
    + (g4.ok ? "no dynamic display value anchors a locator"
      : g4.findings.map((f) => `${f.step_key} anchor "${f.anchor}" (${f.why})`).join("; ")));

  // G6 static: assertion strength (RFC §10.7).
  const g6 = checkAssertionStrength(contracts);
  gates.G6 = g6.ok && contracts.length === assertionIds.length;
  console.log(`  ${gates.G6 ? "✓" : "✗"} G6 assertion strength: `
    + (contracts.length !== assertionIds.length
      ? "missing assertion contract(s)"
      : g6.ok ? `${contracts.map((c) => `${c.id}:${c.kind}`).join(", ")}`
        : `no strong assertion (weak: ${g6.weakIds.join(", ") || "none"}; unknown kind: ${g6.unknownIds.join(", ") || "none"}) cannot prove the business goal (RFC §7.3)`));

  // G2 independent rerun in a fresh session + G1 uniqueness during it (§10.2/§10.3).
  // The candidate recipe replaces the stored recipe for its capability.
  const capability = byId(project.capabilities).get(candidate.recipe.capabilityId);
  const recipes = project.recipes.map((r) => r.data)
    .filter((r) => r.capabilityId !== candidate.recipe.capabilityId);
  let outcome: RunOutcome | undefined;
  let runError: string | undefined;
  let setupFailed = false;
  let teardownFailed = false;
  let verifyRunId = "";
  try {
    const env = resolveEnvironment(project, flags.env);
    const plan = compileScenario({
      scenario,
      capabilities: new Map([...byId(project.capabilities)].map(([id, cap]) => [
        id,
        id === candidate.recipe.capabilityId && capability
          ? { ...cap, implementations: [{ recipeId: candidate.recipe.id, platform: candidate.recipe.platform, adapter: candidate.recipe.adapter }] }
          : cap,
      ])),
      recipes: [...recipes, candidate.recipe],
      platform: candidate.recipe.platform, environment: env.name,
      environmentProfile: { name: env.name, baseUrl: env.baseUrl },
      baseUrl: env.baseUrl,
      allowedLifecycles: ["TESTED", "STABLE"],
      lifecycleExemptRecipeIds: [candidate.recipe.id],
    });
    verifyRunId = newRunId(flags, `verify-${candidate.id}`);
    // Same data-factory lifecycle as regression (RFC §13.2): fixture-
    // dependent scenarios must be verifiable from the repo too.
    const fixtureRun = await runWithScenarioFixtures(
      project, scenario, flags.env, (fields) =>
        executePlan(project, plan, flags.env, verifyRunId, assertionIds, fields));
    outcome = fixtureRun.outcome;
    setupFailed = fixtureRun.setupFailed;
    teardownFailed = fixtureRun.teardownFailed;
    if (outcome) printRun(outcome);
    if (setupFailed) runError = "scenario setup fixture failed";
  } catch (e) {
    runError = (e as Error).message;
    console.log(`  ✗ independent compile/execute error: ${runError}`);
  }
  const locatedSteps = outcome?.result.steps.filter((s) => s.locator) ?? [];
  const ambiguous = outcome?.result.steps.some(
    (s) => s.error?.code === "AMBIGUOUS_LOCATOR") ?? false;
  gates.G1 = Boolean(outcome) && !ambiguous
    && locatedSteps.every((s) => s.locator?.matches === 1)
    && outcome?.result.status === "PASSED";
  console.log(`  ${gates.G1 ? "✓" : "✗"} G1 uniqueness: `
    + (ambiguous ? "a locator matched multiple elements in scope"
      : gates.G1
        ? `${locatedSteps.length} located steps each matched exactly 1 element in scope`
        : "not established (independent run did not complete cleanly)"));
  gates.G2 = Boolean(outcome?.passed) && !setupFailed && !teardownFailed;
  console.log(`  ${gates.G2 ? "✓" : "✗"} G2 independent rerun: `
    + (setupFailed
      ? "did not complete (scenario setup fixture failed)"
      : teardownFailed
        ? "scenario passed but fixture teardown failed (cleanup not proven); not promoted"
        : outcome ? `fresh-session compile+execute+assert ${outcome.passed ? "passed" : "failed"} (run ${outcome.result.runId})`
          : `did not complete (${runError ?? "unknown"})`));

  // G3 negative verification (§10.4): required when duplicates exist.
  const declaredDisambiguation = candidate.recipe.steps.some(
    (s) => Boolean(s.disambiguation) || Boolean(s.scope.container));
  const g3 = evaluateG3({
    steps: (outcome?.result.steps ?? []).map((s) => ({
      step_key: s.step_key, status: s.status,
      ...(s.error ? { error: s.error } : {}),
      ...(s.locator ? { locator: s.locator } : {}),
    })),
    declaredDisambiguation,
  });
  gates.G3 = g3.passed;
  console.log(`  ${g3.passed ? "✓" : "✗"} G3 negative verification: ${g3.detail}`
    + `${g3.required ? "" : " (not required)"}`);

  // G5 fail-to-pass (§10.6): repair candidates only.
  const isRepair = candidate.kind === "repair" || Boolean(candidate.repair_of);
  if (isRepair) {
    const oldRecipe = project.recipes
      .find((r) => r.data.id === candidate.repair_of?.recipe_id)?.data;
    if (!oldRecipe) {
      gates.G5 = false;
      console.log(`  ✗ G5 fail-to-pass: old recipe "${candidate.repair_of?.recipe_id ?? "?"}" not found in recipes/; cannot prove fail-to-pass`);
    } else {
      let oldPassed = true;
      let g5FixtureFailure = false;
      try {
        const oldRun = await runWithScenarioFixtures(
          project, scenario, flags.env, (fields) =>
            runScenarioWithRecipe(
              project, scenario, oldRecipe, flags.env,
              newRunId({}, `verify-${candidate.id}-g5-old`), assertionIds, fields));
        if (oldRun.setupFailed || oldRun.teardownFailed) {
          g5FixtureFailure = true;
          oldPassed = false;
          console.log(`  ✗ G5 old version ${oldRecipe.id}@${oldRecipe.version}: scenario fixture `
            + `${oldRun.setupFailed ? "setup" : "teardown"} failed; cannot prove fail-to-pass`);
        } else {
          oldPassed = Boolean(oldRun.outcome?.passed);
          console.log(`  ${oldPassed ? "✗" : "✓"} G5 old version ${oldRecipe.id}@${oldRecipe.version}: `
            + `${oldPassed ? "passed (failure NOT reproduced)" : "failed as expected (failure reproduced)"}`);
        }
      } catch (e) {
        oldPassed = false;
        console.log(`  ✓ G5 old version ${oldRecipe.id}@${oldRecipe.version}: failed to compile/execute (${(e as Error).message})`);
      }
      const adjacentIds = registryFromProject(project).impact(oldRecipe.id).scenarios
        .filter((id) => id !== scenario.id);
      const adjacent: Array<{ scenarioId: string; passed: boolean }> = [];
      for (const adjacentId of adjacentIds) {
        const adjacentScenario = pickScenarios(project, adjacentId)[0] as Scenario;
        try {
          const adjacentRun = await runWithScenarioFixtures(
            project, adjacentScenario, flags.env, (fields) =>
              runScenarioWithRecipe(
                project, adjacentScenario, candidate.recipe, flags.env,
                newRunId({}, `verify-${candidate.id}-g5-${adjacentId}`),
                adjacentScenario.assertions, fields));
          const adjacentPassed = !adjacentRun.setupFailed
            && !adjacentRun.teardownFailed && Boolean(adjacentRun.outcome?.passed);
          adjacent.push({ scenarioId: adjacentId, passed: adjacentPassed });
          console.log(`  ${adjacentPassed ? "✓" : "✗"} G5 adjacent ${adjacentId}: ${adjacentPassed ? "passed" : "FAILED"}`);
        } catch (e) {
          adjacent.push({ scenarioId: adjacentId, passed: false });
          console.log(`  ✗ G5 adjacent ${adjacentId}: error (${(e as Error).message})`);
        }
      }
      const g5 = evaluateG5({
        oldRunPassed: oldPassed,
        candidateRunPassed: Boolean(outcome?.passed) && !teardownFailed,
        adjacent,
      });
      gates.G5 = g5.passed && !g5FixtureFailure;
      console.log(`  ${gates.G5 ? "✓" : "✗"} G5 fail-to-pass: `
        + (g5FixtureFailure
          ? "scenario fixture setup/teardown failed; cannot prove fail-to-pass"
          : g5.detail));
    }
  }

  const required = ["G1", "G2", "G4", "G6",
    ...(g3.required ? ["G3"] : []), ...(isRepair ? ["G5"] : [])];
  const failed = required.filter((g) => !gates[g]);
  // Record every attempt, pass or fail: Verification Success Rate needs an
  // honest denominator, and a failed attempt is history, not a promotion.
  const attempt = {
    verified_at: new Date().toISOString(),
    ...(verifyRunId ? { run_id: verifyRunId } : {}),
    passed: failed.length === 0,
    ...(outcome
      ? { evidence_index: outcome.evidenceIndex.slice(project.root.length + 1) }
      : {}),
    gates: Object.fromEntries(required.map((g) => [g, gates[g] as boolean])),
  };
  candidate.verification_attempts = [
    ...(candidate.verification_attempts ?? []), attempt,
  ];
  if (failed.length > 0) {
    writeFileSync(join(project.root, loaded.file), stringifyYaml(candidate));
    console.log(`✗ verify FAILED: candidate ${candidate.id} not promoted (failed gates: ${failed.join(", ")}; attempt recorded in ${loaded.file})`);
    return 1;
  }
  // Promote UNVERIFIED -> TESTED only; STABLE needs its own threshold (§9).
  const from = candidate.recipe.lifecycle;
  if (from === "UNVERIFIED") candidate.recipe.lifecycle = "TESTED";
  // Independent verification passed: a candidate that carried degraded
  // health from its pre-repair diagnosis (e.g. SUSPECT from SCRIPT_BUG)
  // is now a freshly proven version and must not be blocked from reuse
  // by the old version's health state.
  const fromHealth = candidate.recipe.health;
  if (fromHealth === "SUSPECT" || fromHealth === "BROKEN") {
    candidate.recipe.health = "HEALTHY";
  }
  candidate.verification = {
    verifier: "rift verify (independent rerun, zero LLM)",
    verified_at: new Date().toISOString(),
    run_id: outcome?.result.runId ?? "",
    evidence_index: outcome ? outcome.evidenceIndex.slice(project.root.length + 1) : "",
    gates: Object.fromEntries(required.map((g) => [g, gates[g] as boolean])),
  };
  writeFileSync(join(project.root, loaded.file), stringifyYaml(candidate));
  const healthNote = fromHealth && fromHealth !== "HEALTHY"
    && candidate.recipe.health !== fromHealth
    ? `, health ${fromHealth} -> ${candidate.recipe.health}` : "";
  console.log(`✓ verify PASSED: candidate ${candidate.id} lifecycle ${from} -> ${candidate.recipe.lifecycle}${healthNote} `
    + `(recorded in ${loaded.file}; STABLE promotion is never automatic)`);
  return 0;
}
