/**
 * RFC-0002 Step 4 CLI: `rift explore` candidate workflow.
 *
 * Default is dry-run (resolve + plan + plannedWrites display; no
 * model call, no browser, no writes). `--execute` runs the
 * semi-automatic exploration loop and writes review-pending
 * candidate files. `--confirm` is the sole confirm transition;
 * `export` produces the self-contained Evidence Bundle.
 */
import type {
  AssertionContract, Candidate, ConfirmationRecord, NegativeKnowledge,
} from "@rift/contracts";
import { canonicalize, sha256Hex } from "@rift/contracts";
import {
  AgentBrowserExplorationSession, TraceRecorder,
  assertValidAssertionContractId, checkExploreVerifyPrecheck,
  confirmExploreCandidate, createProviderFromConfig,
  exportEvidenceBundle, generateExploreCandidates,
  pendingAssertionContractFile, runExploration,
  type PlannedAction,
} from "@rift/explorer";
import {
  existsSync, lstatSync, mkdirSync, readFileSync, realpathSync,
  writeFileSync,
} from "node:fs";
import {
  dirname, isAbsolute, join, relative, resolve, sep,
} from "node:path";
import {
  isSeq, parse as parseYaml, parseDocument,
  stringify as stringifyYaml,
} from "yaml";
import { registryFromProject } from "../lib/knowledge.js";
import { parseOptions } from "../lib/options.js";
import { compileProjectScenario } from "../lib/plan.js";
import {
  executePlan, printRun, runWithScenarioFixtures, type RunOutcome,
} from "../lib/run.js";
import { VERSION } from "../lib/version.js";
import {
  byId, explorationDomainContext, explorationPolicyRules, loadProject,
  resolveEnvironment, secretRefs, type Project,
} from "../project.js";

function draftSnapshotPath(project: Project, candidateId: string): string {
  return join(project.root, ".rift", "candidate-drafts", `${candidateId}.json`);
}
function confirmationPath(project: Project, candidateId: string): string {
  return join(project.root, ".rift", "confirmations", `${candidateId}.json`);
}
/** Resolve a project-relative path with boundary enforcement
 *  (PR #11 P1-1): lexical escape, absolute paths and symlink escape
 *  (checked via realpath of the deepest existing ancestor, and of
 *  the file itself when present) are refused fail-closed. */
function resolveInsideProject(project: Project, relPath: string): string {
  if (!relPath || isAbsolute(relPath) || relPath.includes("\\")) {
    throw new Error(`unsafe project-relative path: ${JSON.stringify(relPath)}`);
  }
  const root = realpathSync(resolve(project.root));
  const target = resolve(root, relPath);
  const rel = relative(root, target);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`path escapes project root: ${relPath}`);
  }
  let ancestor = target;
  while (!existsSync(ancestor)) ancestor = dirname(ancestor);
  const realAncestor = realpathSync(ancestor);
  if (realAncestor !== root && !realAncestor.startsWith(root + sep)) {
    throw new Error(`path escapes project root via symlink: ${relPath}`);
  }
  if (existsSync(target)) {
    if (lstatSync(target).isSymbolicLink()) {
      throw new Error(`refusing symlinked path inside project: ${relPath}`);
    }
    const realTarget = realpathSync(target);
    if (realTarget !== root && !realTarget.startsWith(root + sep)) {
      throw new Error(`path escapes project root via symlink: ${relPath}`);
    }
  }
  return target;
}
function assertSafeCandidateId(candidateId: string): void {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(candidateId)
    || candidateId.includes("..")) {
    throw new Error(`invalid candidate id: ${JSON.stringify(candidateId)}`);
  }
}

export function loadConfirmationRecord(
  project: Project, candidateId: string,
): ConfirmationRecord | undefined {
  const path = confirmationPath(project, candidateId);
  if (!existsSync(path)) return undefined;
  return JSON.parse(readFileSync(path, "utf8")) as ConfirmationRecord;
}
/** Canonical-content hashes of installed assertion contracts, for
 *  pending-contract tamper checks in the verify precheck. */
export function installedAssertionHashes(
  project: Project,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of project.assertions) {
    out[a.data.id] = sha256Hex(canonicalize(a.data));
  }
  return out;
}

function plannedWritesFrom(
  project: Project, scenarioId: string,
): PlannedAction[] {
  const scenario = project.scenarios
    .find((s) => s.data.id === scenarioId)?.data as
    Record<string, unknown> | undefined;
  const profile = project.profile.exploration as
    Record<string, unknown> | undefined;
  const raw = (scenario?.plannedWrites ?? scenario?.planned_writes
    ?? profile?.plannedWrites ?? profile?.planned_writes ?? []) as unknown[];
  const out: PlannedAction[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const kind = (r.actionKind ?? r.action_kind ?? r.kind ?? "click") as PlannedAction["actionKind"];
    const rawTarget = r.target && typeof r.target === "object"
      ? r.target as Record<string, unknown> : undefined;
    out.push({
      ...(typeof r.stepKey === "string" ? { stepKey: r.stepKey } : {}),
      ...(typeof r.step_key === "string" ? { stepKey: r.step_key } : {}),
      ...(typeof r.intent === "string" ? { intent: r.intent } : {}),
      actionKind: kind,
      ...(rawTarget
        ? {
            target: {
              ...(typeof rawTarget.accessibleName === "string"
                ? { accessibleName: rawTarget.accessibleName } : {}),
              ...(typeof rawTarget.accessible_name === "string"
                ? { accessibleName: rawTarget.accessible_name } : {}),
              ...(typeof rawTarget.role === "string"
                ? { role: rawTarget.role } : {}),
              ...(rawTarget.scope && typeof rawTarget.scope === "object"
                ? { scope: rawTarget.scope as NonNullable<PlannedAction["target"]>["scope"] }
                : {}),
            },
          }
        : {}),
    });
  }
  return out;
}

async function cmdExploreRun(
  positional: string[], flags: Record<string, string>,
): Promise<number> {
  const scenarioId = positional[0];
  if (!scenarioId) {
    console.error("✗ rift explore: missing <scenario>");
    return 1;
  }
  const project = loadProject(flags.project ?? ".");
  const env = resolveEnvironment(project, flags.env);
  const scenario = project.scenarios
    .find((s) => s.data.id === scenarioId)?.data;
  if (!scenario) {
    console.error(`✗ scenario "${scenarioId}" not found`);
    return 1;
  }
  const resolve = registryFromProject(project)
    .resolveScenario(scenarioId, "web", { environment: env.name });
  const plannedWrites = plannedWritesFrom(project, scenarioId);
  const inputRefs = (scenario.input_refs ?? {}) as Record<
    string, { description?: string } | undefined>;
  const availableInputRefs = Object.entries(inputRefs).map(
    ([ref, spec]) => ({
      ref,
      ...(typeof spec?.description === "string" && spec.description
        ? { description: spec.description } : {}),
    }),
  );
  const credentialSecrets = secretRefs(project);
  for (const { ref } of availableInputRefs) {
    if (!(ref in credentialSecrets)) {
      console.error(
        `✗ scenario input_refs "${ref}" is not declared by any `
        + "credentials.<name>.secret; value_from.secret would not resolve "
        + "during regression");
      return 1;
    }
  }
  const allowWrites = flags["allow-writes"] === "true";
  // Unguided isolation: plannedWrites stay a policy authorization
  // constraint only — never serialized into the proposer prompt —
  // and policy matches writes by framework-resolved target, since
  // the model cannot guess hidden intent/scope declarations.
  const unguided = flags.unguided === "true";
  const budgetTokens = Number(flags["budget-tokens"] ?? 100_000);
  const budgetSteps = Number(flags["budget-steps"] ?? 60);
  console.log(`▶ explore plan for ${scenarioId} (env ${env.name})`);
  console.log(`  reused: ${resolve.resolved
    .map((r) => `${r.capabilityId} (${r.recipeId}@${r.version})`)
    .join(", ") || "none"}`);
  console.log(`  gaps: ${resolve.gaps
    .map((g) => `${g.capabilityId} [${g.reason}]`).join(", ") || "none"}`);
  console.log(`  plannedWrites (${plannedWrites.length}, declared, `
    + "dry-run displays never generates):");
  for (const p of plannedWrites) {
    console.log(`    - ${p.actionKind} ${p.stepKey ?? p.intent ?? ""} `
      + `${p.target?.accessibleName ?? ""}`);
  }
  if (availableInputRefs.length > 0) {
    console.log(
      `  input_refs (${availableInputRefs.length}, declared refs only, `
      + "values never shown): "
      + availableInputRefs.map((i) => i.ref).join(", "));
  }
  console.log(`  authorization: ${allowWrites ? "L-WRITE (--allow-writes)" : "L-READ"}`);
  console.log(`  mode: ${unguided
    ? "UNGUIDED (plannedWrites hidden from proposer; policy "
      + "resolved-target matching)"
    : "guided (plannedWrites shown to proposer)"}`);
  console.log(`  budget: ${budgetTokens} tokens / ${budgetSteps} steps`);
  console.log(`  environment exploration.allowed: ${env.explorationAllowed}`);

  const dryRun = flags.execute !== "true" || flags["dry-run"] === "true";
  if (dryRun) {
    console.log("  dry-run: no model call, no browser, no writes. "
      + "Re-run with --execute to explore.");
    return 0;
  }
  if (!env.explorationAllowed) {
    console.error(
      `✗ environment "${env.name}" does not declare `
      + "exploration.allowed: true (default off, RFC-0002 §5.2)");
    return 1;
  }
  if (resolve.gaps.length === 0) {
    console.log("✓ no gaps: reuse covers the scenario, zero exploration");
    return 0;
  }
  const framework = project.profile.framework as
    Record<string, unknown> | undefined;
  const provider = createProviderFromConfig(
    framework?.ai as Parameters<typeof createProviderFromConfig>[0],
    { secretRefs: secretRefs(project) });
  const explorationId = `exp-${new Date().toISOString()
    .replace(/[^0-9]/g, "").slice(0, 14)}`;
  const policyRules = explorationPolicyRules(env);
  const domainContext = explorationDomainContext(project);
  const intent = flags.intent
    ?? `${scenario.name}; expected assertions: ${scenario.assertions.join(", ")}`;
  // Interface context: the proposer may only reference contract ids it
  // can see (existing scenario assertions + declared pending specs).
  // Ids are not target hints; planned writes still stay hidden.
  const availableAssertionContracts = [...new Set([
    ...scenario.assertions,
    ...Object.keys(scenario.assertion_specs ?? {}),
  ])];
  // Step 5 reuse-first setup + Phase 4 data fixtures: scenario setup
  // fixtures create real backend data before reuse/exploration and
  // teardown always runs afterwards. Resolved capabilities are known
  // steps — execute their trusted recipes deterministically (zero LLM)
  // in the same named browser session exploration will resume, so the
  // LLM only explores the gap from the page reuse reaches. Setup runId
  // `explore-<id>` makes the runner session name `rift-explore-<id>`,
  // identical to the exploration session name.
  let setupFailure: string | undefined;
  let setupOutcome: RunOutcome | undefined;
  const fixtureRun = await runWithScenarioFixtures(
    project, scenario, flags.env,
    async (fixtureFields) => {
      let resumeExistingSession = false;
      if (resolve.resolved.length > 0) {
        const resolvedIds = new Set(resolve.resolved.map((r) => r.capabilityId));
        const setupScenario = {
          ...scenario,
          capabilities: scenario.capabilities.filter((c) =>
            resolvedIds.has(typeof c === "string" ? c : c.id)),
        };
        console.log(
          `  reuse setup: executing ${[...resolvedIds].join(", ")} `
          + "deterministically before exploration (zero LLM)");
        try {
          const setupPlan = compileProjectScenario(
            project, setupScenario, flags.env);
          // Only assertions the reused capabilities themselves declare:
          // the gap's expected outcome cannot hold before exploration.
          const setupAssertionIds = scenario.assertions.filter((id) =>
            project.capabilities.some((c) =>
              resolvedIds.has(c.data.id)
              && (c.data.assertionContracts ?? []).includes(id)));
          setupOutcome = await executePlan(
            project, setupPlan, flags.env, `explore-${explorationId}`,
            setupAssertionIds, fixtureFields, { keepWebSessionOpen: true });
          printRun(setupOutcome);
          if (!setupOutcome.passed) {
            setupFailure = "reuse setup failed; exploration not started "
              + "(fix reused knowledge/environment first)";
            return { setupOutcome };
          }
          resumeExistingSession = true;
        } catch (e) {
          setupFailure = `reuse setup failed: ${(e as Error).message}; `
            + "exploration not started";
          return { setupOutcome };
        }
      }
      const recorder = new TraceRecorder({
        projectRoot: project.root, explorationId,
        scenarioId, environment: env.name,
      });
      const session = new AgentBrowserExplorationSession({
        plannedActions: plannedWrites,
        ...(policyRules ? { policyRules } : {}),
        ...(unguided ? { plannedMatchMode: "resolved-target" as const } : {}),
        secretRefs: credentialSecrets,
        allowedInputRefs: availableInputRefs.map((i) => i.ref),
        traceRecorder: recorder,
        resumeExistingSession,
      });
      const result = await runExploration({
        provider, session, intent,
        gaps: resolve.gaps.map((g) => g.capabilityId),
        availableAssertionContracts,
        ...(availableInputRefs.length > 0 ? { availableInputRefs } : {}),
        ...(domainContext.length > 0 ? { domainContext } : {}),
        plannedActions: plannedWrites,
        exposePlannedWritesToProposer: !unguided,
        context: {
          explorationId, scenarioId, environment: env.name,
          baseUrl: env.baseUrl,
          scenarioAuthorization: allowWrites ? "L-WRITE" : "L-READ",
          budget: {
            tokens: budgetTokens, steps: budgetSteps, wallClockMs: 15 * 60_000,
          },
        },
        finalizeTrace: () => recorder.finalize(),
        recordTraceEvent: (type, detail) => recorder.record(type, detail),
      });
      return { setupOutcome, result };
    },
    (outcome) => outcome.setupOutcome?.result.fields ?? {},
  );
  if (fixtureRun.setupFailed) {
    console.error("✗ scenario setup fixture failed; exploration not started");
    return 1;
  }
  if (setupFailure) {
    console.error(`✗ ${setupFailure}`);
    return 1;
  }
  const result = fixtureRun.outcome?.result;
  if (!result) {
    console.error("✗ exploration did not run");
    return 1;
  }
  if (fixtureRun.teardownFailed) {
    console.error("✗ scenario teardown fixture failed after exploration");
    return 1;
  }
  console.log(`  exploration ${result.status}`
    + `${result.reason ? `: ${result.reason}` : ""} `
    + `(${result.cost.tokens} tokens, ${result.cost.steps} steps)`);
  if (result.negativeKnowledge) {
    writeNegativeKnowledge(project, result.negativeKnowledge);
    console.log(`  negative knowledge recorded: ${result.negativeKnowledge.id}`);
  }
  if (result.draftSteps.length === 0) {
    console.log("✗ no complete draft steps; no candidate written "
      + "(partial results never pose as a complete candidate)");
    return 1;
  }
  const existingAssertionKinds: Record<string, string> = {};
  for (const a of project.assertions) existingAssertionKinds[a.data.id] = a.data.kind;
  const existingRecipeVersions: Record<string, string> = {};
  for (const r of project.recipes) {
    if (r.data.platform === "web") {
      existingRecipeVersions[r.data.capabilityId] = r.data.version;
    }
  }
  const generated = generateExploreCandidates({
    scenarioId, explorationId,
    exploredAt: new Date().toISOString(),
    provider: provider.providerId, model: provider.modelId,
    environment: env.name,
    sideEffectLevel: allowWrites ? "L-WRITE" : "L-READ",
    draftSteps: result.draftSteps,
    gapRecords: result.gapRecords,
    exploredGaps: resolve.gaps.map((g) => g.capabilityId),
    completedGaps: result.completedGaps,
    explorationStatus: result.status,
    reuseDecisions: resolve.reuseDecisions,
    reusedCapabilities: resolve.resolved.map((r) => r.capabilityId),
    budget: { tokens: budgetTokens, steps: budgetSteps, wallClockMs: 15 * 60_000 },
    cost: result.cost,
    ...(result.traceReference
      ? { traceReference: result.traceReference } : {}),
    existingAssertionKinds,
    scenarioAssertions: scenario.assertions,
    ...(scenario.assertion_specs
      ? {
          assertionSpecs: Object.fromEntries(
            Object.entries(scenario.assertion_specs).map(([id, spec]) => [
              id,
              {
                ...(spec.kind ? { kind: spec.kind } : {}),
                ...(spec.description
                  ? { description: spec.description } : {}),
                ...(spec.expected ? { expected: spec.expected } : {}),
                ...(spec.evidence_required
                  ? { evidenceRequired: spec.evidence_required } : {}),
                ...(spec.extract
                  ? { extract: spec.extract } : {}),
              },
            ])),
        }
      : {}),
    existingRecipeVersions,
  });
  for (const g of generated) {
    const candidatePath = join(
      project.root, "candidates", `${g.candidate.id}.yaml`);
    if (existsSync(candidatePath)) {
      console.error(`✗ candidate file already exists: ${candidatePath}`);
      return 1;
    }
    mkdirSync(dirname(candidatePath), { recursive: true });
    writeFileSync(candidatePath, stringifyYaml(g.candidate));
    const snapshotPath = draftSnapshotPath(project, g.candidate.id);
    mkdirSync(dirname(snapshotPath), { recursive: true });
    // Immutable draft snapshot: write-once, never overwritten.
    writeFileSync(
      snapshotPath, JSON.stringify(g.draftSnapshot, null, 2),
      { flag: "wx" });
    for (const pending of g.pendingAssertionContracts) {
      assertValidAssertionContractId(pending.contract.id);
      const relFile = pendingAssertionContractFile(
        g.candidate.id, pending.contract.id);
      const file = resolveInsideProject(project, relFile);
      mkdirSync(dirname(file), { recursive: true });
      // Re-check after mkdir: a symlinked parent must not redirect
      // the write outside the project.
      resolveInsideProject(project, relFile);
      if (existsSync(file) && lstatSync(file).isSymbolicLink()) {
        throw new Error(`refusing symlinked pending contract: ${relFile}`);
      }
      writeFileSync(file, stringifyYaml(pending.contract));
    }
    writeFileSync(
      join(project.root, "candidates", `${g.candidate.id}.diff.md`),
      g.diffSummary);
    console.log(`✓ candidate ${g.candidate.id} written (review pending)`);
    console.log(g.diffSummary);
  }
  return result.status === "completed" ? 0 : 1;
}

function writeNegativeKnowledge(
  project: Project, nk: NegativeKnowledge,
): void {
  const dir = join(project.root, "knowledge", "negative");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${nk.id}.yaml`);
  if (existsSync(path)) {
    const existing = parseYaml(
      readFileSync(path, "utf8")) as NegativeKnowledge;
    existing.occurrence_count += 1;
    existing.last_seen_at = nk.last_seen_at;
    existing.tried = [...new Set([...(existing.tried ?? []), ...(nk.tried ?? [])])];
    existing.tokens_used = (existing.tokens_used ?? 0) + (nk.tokens_used ?? 0);
    existing.trace = nk.trace;
    writeFileSync(path, stringifyYaml(existing));
    return;
  }
  writeFileSync(path, stringifyYaml(nk));
}

function loadCandidate(project: Project, candidateId: string) {
  return project.candidates.find((c) => c.data.id === candidateId);
}

/** Append ids to a YAML string-list field, preserving comments and
 *  existing entries/order (idempotent). Returns the ids added. */
function appendYamlListIds(
  path: string, key: string, ids: string[],
): string[] {
  const doc = parseDocument(readFileSync(path, "utf8"));
  const existing = doc.get(key);
  const present = new Set<string>(
    isSeq(existing)
      ? existing.items.map((item) => String(
        (item as { value?: unknown })?.value ?? item))
      : []);
  const added = ids.filter((id) => !present.has(id));
  if (added.length === 0) return added;
  if (isSeq(existing)) {
    for (const id of added) existing.add(id);
  } else if (existing === undefined || existing === null) {
    doc.set(key, [...present, ...added]);
  } else {
    throw new Error(`${path}: "${key}" is not a list; refusing to edit`);
  }
  writeFileSync(path, doc.toString());
  return added;
}

function cmdExploreConfirm(
  candidateId: string, flags: Record<string, string>,
): number {
  const project = loadProject(flags.project ?? ".");
  const loaded = loadCandidate(project, candidateId);
  if (!loaded) {
    console.error(`✗ candidate "${candidateId}" not found`);
    return 1;
  }
  const candidate: Candidate = loaded.data;
  const snapshotPath = draftSnapshotPath(project, candidateId);
  if (!existsSync(snapshotPath)) {
    console.error(
      `✗ no immutable draft snapshot for "${candidateId}" `
      + `(${snapshotPath}); confirmation requires it (RFC §7.2)`);
    return 1;
  }
  const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
  const by = flags.by ?? process.env.USER ?? "unknown";
  const at = new Date().toISOString();
  let result: ReturnType<typeof confirmExploreCandidate>;
  try {
    result = confirmExploreCandidate(candidate, snapshot, {
      by, at, toolVersion: VERSION,
    });
  } catch (e) {
    console.error(`✗ confirm refused: ${(e as Error).message}`);
    return 1;
  }
  const pendingContracts =
    candidate.exploration?.pending_assertion_contracts ?? [];
  // PR #12 P1-1 ordering: a pending contract must not be referenced
  // by the scenario before it exists, but once confirm installs it,
  // the originating scenario (and capability declaration) must
  // reference it — otherwise promote + regression would compile and
  // run without ever evaluating the explored business assertion.
  // Resolve the attach targets up front; the scenario-existence
  // refusal runs after pending-contract path/hash validation below
  // (so traversal/symlink refusals keep their specific errors) but
  // before anything is installed.
  const scenarioLoaded = pendingContracts.length > 0
    ? project.scenarios.find((s) => s.data.id === candidate.scenario)
    : undefined;
  const capabilityLoaded = pendingContracts.length > 0
    ? project.capabilities.find(
      (c) => c.data.id === candidate.recipe.capabilityId)
    : undefined;
  // Validate pending assertion contracts, hash-bound at generation.
  // Nothing is installed until every pending contract validates and
  // the attach target scenario is known to exist.
  const validatedPending: Array<{
    id: string; contract: AssertionContract; dest: string;
    alreadyInstalled: boolean;
  }> = [];
  for (const pending of pendingContracts) {
    // Never trust candidate-supplied pending.file (PR #11 P1-1):
    // recompute the framework path and refuse any deviation.
    let expectedFile: string;
    let pendingPath: string;
    try {
      assertValidAssertionContractId(pending.id);
      expectedFile = pendingAssertionContractFile(candidateId, pending.id);
      if (pending.file !== expectedFile) {
        console.error(
          `✗ pending assertion contract "${pending.id}" file `
          + `${JSON.stringify(pending.file)} does not match `
          + `framework-derived path ${expectedFile}; refusing`);
        return 1;
      }
      pendingPath = resolveInsideProject(project, expectedFile);
    } catch (e) {
      console.error(`✗ confirm refused: ${(e as Error).message}`);
      return 1;
    }
    if (!existsSync(pendingPath)) {
      console.error(`✗ pending assertion contract file missing: ${expectedFile}`);
      return 1;
    }
    const contract = parseYaml(
      readFileSync(pendingPath, "utf8")) as AssertionContract;
    if (sha256Hex(canonicalize(contract)) !== pending.sha256) {
      console.error(
        `✗ pending assertion contract "${pending.id}" was edited after `
        + "generation; its content is bound by the candidate hash — "
        + "regenerate or restore it before confirm");
      return 1;
    }
    const dest = resolveInsideProject(
      project, `assertions/${pending.id}.yaml`);
    let alreadyInstalled = false;
    if (existsSync(dest)) {
      const existing = parseYaml(readFileSync(dest, "utf8")) as AssertionContract;
      if (sha256Hex(canonicalize(existing)) !== pending.sha256) {
        console.error(
          `✗ assertions/${pending.id}.yaml already exists with `
          + "different content; refusing to overwrite knowledge");
        return 1;
      }
      alreadyInstalled = true;
    }
    validatedPending.push({
      id: pending.id, contract, dest, alreadyInstalled,
    });
  }
  if (pendingContracts.length > 0 && !scenarioLoaded) {
    console.error(
      `✗ confirm refused: scenario "${candidate.scenario}" not found; `
      + "installed pending assertion contracts would have no scenario "
      + "to attach to, so regression could not evaluate them");
    return 1;
  }
  for (const pending of validatedPending) {
    if (pending.alreadyInstalled) continue;
    mkdirSync(dirname(pending.dest), { recursive: true });
    resolveInsideProject(project, `assertions/${pending.id}.yaml`);
    writeFileSync(pending.dest, stringifyYaml(pending.contract));
    console.log(`  installed assertion contract ${pending.id}`);
  }
  // Contracts exist now: attach them to the originating scenario so
  // the recompiled plan + regression actually evaluate them (PR #12
  // P1-1), and to the capability declaration so reuse knowledge
  // names its business assertion. Existing assertions are kept.
  if (scenarioLoaded && pendingContracts.length > 0) {
    const ids = pendingContracts.map((p) => p.id);
    try {
      const addedToScenario = appendYamlListIds(
        resolveInsideProject(project, scenarioLoaded.file),
        "assertions", ids);
      if (addedToScenario.length > 0) {
        console.log(
          `  scenario ${candidate.scenario}: assertions += `
          + addedToScenario.join(", "));
      }
      if (capabilityLoaded) {
        const addedToCapability = appendYamlListIds(
          resolveInsideProject(project, capabilityLoaded.file),
          "assertionContracts", ids);
        if (addedToCapability.length > 0) {
          console.log(
            `  capability ${candidate.recipe.capabilityId}: `
            + `assertionContracts += ${addedToCapability.join(", ")}`);
        }
      }
    } catch (e) {
      console.error(`✗ confirm refused: ${(e as Error).message}`);
      return 1;
    }
  }
  writeFileSync(
    join(project.root, loaded.file), stringifyYaml(result.candidate));
  const recordPath = confirmationPath(project, candidateId);
  mkdirSync(dirname(recordPath), { recursive: true });
  writeFileSync(recordPath, JSON.stringify(result.confirmation, null, 2));
  console.log(
    `✓ confirmed ${candidateId} by ${by} `
    + `(${result.editLog.length} human edit(s), `
    + `hash ${result.confirmation.confirmed_content_sha256.slice(0, 12)}…)`);
  console.log(`  next: rift verify ${candidateId}`);
  return 0;
}

function cmdExploreReject(
  candidateId: string, flags: Record<string, string>,
): number {
  const reason = flags.reason;
  if (!reason?.trim()) {
    console.error("✗ rift explore --reject requires --reason <text>");
    return 1;
  }
  const project = loadProject(flags.project ?? ".");
  const loaded = loadCandidate(project, candidateId);
  if (!loaded) {
    console.error(`✗ candidate "${candidateId}" not found`);
    return 1;
  }
  const candidate: Candidate = loaded.data;
  // Policy boundary (PR #11 P2-2): a confirmed (approved) candidate
  // cannot be rejected — its Confirmation Record and content hash
  // stand; supersede it via a new exploration/candidate instead.
  if (candidate.review?.status === "approved") {
    console.error(
      `✗ candidate "${candidateId}" is already confirmed (approved); `
      + "reject refused — confirmation is not silently revoked");
    return 1;
  }
  const { confirmed_content_sha256: _hash, human_edits: _edits,
    edit_log: _log, ...priorReview } = candidate.review
    ?? { required: true, status: "pending" as const };
  candidate.review = {
    ...priorReview,
    required: true,
    status: "rejected",
    rejection_reason: reason,
    reviewed_by: flags.by ?? process.env.USER ?? "unknown",
    reviewed_at: new Date().toISOString(),
  };
  writeFileSync(join(project.root, loaded.file), stringifyYaml(candidate));
  console.log(`✓ rejected ${candidateId} (retained as history): ${reason}`);
  return 0;
}

function cmdExploreExport(
  candidateId: string, flags: Record<string, string>,
): number {
  const project = loadProject(flags.project ?? ".");
  const loaded = loadCandidate(project, candidateId);
  if (!loaded) {
    console.error(`✗ candidate "${candidateId}" not found`);
    return 1;
  }
  const candidate: Candidate = loaded.data;
  const manifest = candidate.exploration?.trace?.manifest;
  if (!manifest) {
    console.error(
      `✗ candidate "${candidateId}" has no trace reference to export`);
    return 1;
  }
  assertSafeCandidateId(candidateId);
  const traceDir = resolveInsideProject(project, dirname(manifest));
  const outDir = flags.out
    ?? join(project.root, "evidence-bundles", candidateId);
  const confirmation = loadConfirmationRecord(project, candidateId);
  const snapshotPath = draftSnapshotPath(project, candidateId);
  const bundle = exportEvidenceBundle({
    traceDir, outDir,
    candidateYaml: readFileSync(
      resolveInsideProject(project, loaded.file), "utf8"),
    ...(confirmation
      ? { confirmation: confirmation as unknown as Record<string, unknown> }
      : {}),
    // Draft snapshot is registered in the bundle manifest with its
    // sha256 (PR #11 P2-1), not appended after export.
    ...(existsSync(snapshotPath)
      ? {
          draftSnapshot: readFileSync(resolveInsideProject(
            project, relative(project.root, snapshotPath))),
          candidateId,
        }
      : {}),
  });
  console.log(`✓ evidence bundle exported to ${bundle.outDir}`);
  for (const f of bundle.files.sort()) console.log(`  - ${f}`);
  if (!confirmation) {
    console.log("  note: no Confirmation Record yet (candidate unconfirmed)");
  }
  return 0;
}

export async function cmdExplore(args: string[]): Promise<number> {
  const { positional, flags } = parseOptions(args);
  try {
    if (flags.confirm && flags.confirm !== "true") {
      return cmdExploreConfirm(flags.confirm, flags);
    }
    if (flags.reject && flags.reject !== "true") {
      return cmdExploreReject(flags.reject, flags);
    }
    if (positional[0] === "export") {
      if (!positional[1]) {
        console.error("✗ rift explore export: missing <candidate-id>");
        return 1;
      }
      return cmdExploreExport(positional[1], flags);
    }
    return await cmdExploreRun(positional, flags);
  } catch (e) {
    console.error(`✗ rift explore: ${(e as Error).message}`);
    return 1;
  }
}

/** Re-exported for verify precheck wiring/tests. */
export { checkExploreVerifyPrecheck };
export function assertionKinds(project: Project): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, a] of byId(project.assertions)) out[id] = a.kind;
  return out;
}
