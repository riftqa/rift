/**
 * RFC-0002 Step 4: Candidate Workflow — generation from exploration
 * draft/gap records, human-readable diff summary, confirmation
 * (edit_log from immutable draft snapshot + canonical content hash +
 * Confirmation Record), and verify prechecks.
 *
 * Discipline: explore proposes, gates dispose, humans confirm.
 * Generated candidates are UNVERIFIED and review-pending; nothing
 * here promotes knowledge or bypasses G1-G6 independent verify.
 * Incomplete steps stay gap records (RFC §4.4 option B) and a
 * candidate carrying unresolved gaps cannot be confirmed or verified.
 */
import type {
  AssertionContract, Candidate, ConfirmationRecord,
  ExplorationProvenance, LocatorCandidate, Recipe,
  ReuseDecision, SemanticStep, StepAssertion, TraceReference,
} from "@rift/contracts";
import {
  candidateContentHash, canonicalize, diffCandidateEdits, sha256Hex,
  validateNewExploreCandidate, type EditLogEntry,
} from "@rift/contracts";
import type { ExplorationCost } from "./budget.js";
import type {
  ExplorationDraftStep, ExplorationGapRecord,
} from "./loop.js";

export { diffCandidateEdits };
export type { EditLogEntry };

export interface PendingAssertionContract {
  contract: AssertionContract;
  /** Canonical-content sha256 binding the pending file at confirm. */
  sha256: string;
}

export interface DraftSnapshot {
  candidate_id: string;
  generated_at: string;
  /** candidateContentHash of the candidate exactly as generated. */
  content_sha256: string;
  candidate: Candidate;
}

export interface GeneratedExploreCandidate {
  candidate: Candidate;
  draftSnapshot: DraftSnapshot;
  pendingAssertionContracts: PendingAssertionContract[];
  unresolvedGaps: string[];
  diffSummary: string;
}

export interface GenerateExploreCandidatesInput {
  scenarioId: string;
  explorationId: string;
  exploredAt: string;
  provider: string;
  model: string;
  environment: string;
  sideEffectLevel: "L-READ" | "L-WRITE";
  draftSteps: ExplorationDraftStep[];
  gapRecords: ExplorationGapRecord[];
  /** Resolve gaps that were targeted for exploration. */
  exploredGaps: string[];
  /** Gaps exploration explicitly completed (loop gapStates). The
   *  generator validates completion itself: any explored gap not
   *  listed here is unresolved, whatever gapRecords claim — a
   *  failed/blocked/budget-exhausted run can never yield a
   *  confirmable candidate for unfinished gaps (PR #11). */
  completedGaps?: string[];
  explorationStatus?: "completed" | "blocked" | "budget_exhausted" | "failed";
  reuseDecisions: ReuseDecision[];
  reusedCapabilities: string[];
  budget: { tokens: number; steps: number; wallClockMs: number };
  cost: ExplorationCost;
  traceReference?: TraceReference;
  /** Assertion contracts already in the project: id -> kind. */
  existingAssertionKinds: Record<string, string>;
  /** Human/scenario-declared specs for contracts exploration references
   *  but the project does not have yet; missing specs get a pending
   *  skeleton the human must review before confirm. */
  assertionSpecs?: Record<string, {
    kind?: string;
    description?: string;
    expected?: unknown;
    evidenceRequired?: string[];
    /** Optional extraction locators per evidence field; absent fields
     *  fall back to the test_id naming convention. */
    extract?: Record<string, LocatorCandidate>;
  }>;
  /** Scenario-level assertion ids carried onto the candidate. */
  scenarioAssertions?: string[];
  /** Existing recipe version per capability, for version bumping. */
  existingRecipeVersions?: Record<string, string>;
  now?: () => Date;
}

const DYNAMIC_ANCHOR = /(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d+(\.\d+)?\s*(%|元|¥|\$)|共\s*\d+\s*[件个条]|ORD[-_]\w+)/;

function bumpMinor(version: string | undefined): string {
  if (!version) return "1.0.0";
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) return "1.0.0";
  return `${m[1]}.${Number(m[2]) + 1}.0`;
}

function slug(id: string): string {
  return id.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
}

/** Strict project ID rule for model-generated assertion contract ids
 *  (PR #11 P1-1): dot/dash/underscore-separated lowercase segments.
 *  No slashes, backslashes, `..`, absolute or Windows paths — such
 *  ids are rejected fail-closed, never sanitized into validity. */
export const ASSERTION_CONTRACT_ID_PATTERN =
  /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
export function isValidAssertionContractId(id: unknown): id is string {
  return typeof id === "string" && ASSERTION_CONTRACT_ID_PATTERN.test(id);
}
export function assertValidAssertionContractId(id: string): string {
  if (!isValidAssertionContractId(id)) {
    throw new Error(
      `invalid assertion contract id ${JSON.stringify(id)}: must match `
      + `${ASSERTION_CONTRACT_ID_PATTERN} (path traversal refused)`);
  }
  return id;
}
/** Deterministic pending-contract path (project-relative), derived
 *  by the framework from candidate + assertion ids only. Confirm
 *  recomputes this and never trusts candidate-supplied pending.file. */
export function pendingAssertionContractFile(
  candidateId: string, assertionId: string,
): string {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(candidateId)
    || candidateId.includes("..")) {
    throw new Error(
      `invalid candidate id ${JSON.stringify(candidateId)} for pending path`);
  }
  assertValidAssertionContractId(assertionId);
  return `.rift/pending-assertions/${candidateId}/${assertionId}.yaml`;
}

/** Quality-first locator ordering (RFC §4.1): role_name exact first,
 *  then test_id, scope_semantic, adapter_native; duplicates dropped.
 *  Quantity is not forced — one valid candidate beats two poor ones. */
function orderLocators(
  step: ExplorationDraftStep,
): SemanticStep["locator_candidates"] {
  const rank: Record<string, number> = {
    role_name: 0, test_id: 1, scope_semantic: 2, adapter_native: 3,
  };
  const seen = new Set<string>();
  return [...step.locatorCandidates]
    .sort((a, b) => (rank[a.strategy] ?? 9) - (rank[b.strategy] ?? 9))
    .filter((c) => {
      const key = canonicalize(c);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export function generateExploreCandidates(
  input: GenerateExploreCandidatesInput,
): GeneratedExploreCandidate[] {
  const now = input.now ?? (() => new Date());
  const generatedAt = now().toISOString();
  // Fail closed on model-generated assertion ids before any use in
  // a file path (PR #11 P1-1).
  for (const step of input.draftSteps) {
    for (const id of step.assertionContracts) {
      assertValidAssertionContractId(id);
    }
  }
  for (const id of input.scenarioAssertions ?? []) {
    assertValidAssertionContractId(id);
  }
  for (const id of Object.keys(input.assertionSpecs ?? {})) {
    assertValidAssertionContractId(id);
  }
  const completedGaps = new Set(input.completedGaps ?? []);
  // Scenario assertion_specs are contracts exploration MUST reference
  // (contract doc on Scenario.assertion_specs). If no explored step
  // references a declared spec, fail closed: the candidate cannot be
  // confirmed or verified with the business assertion silently missing.
  const referencedAssertionIds = new Set(
    input.draftSteps.flatMap((step) => step.assertionContracts));
  const unreferencedAssertionSpecs = Object.keys(input.assertionSpecs ?? {})
    .filter((id) => !referencedAssertionIds.has(id));
  // Group draft steps by the gap (capability) they serve. Steps with
  // no gap attach to the sole explored gap; with several gaps and no
  // attribution they cannot be placed honestly and stay unresolved.
  const byCapability = new Map<string, ExplorationDraftStep[]>();
  const unattributed: ExplorationDraftStep[] = [];
  for (const step of input.draftSteps) {
    const capability = step.gap
      ?? (input.exploredGaps.length === 1 ? input.exploredGaps[0] : undefined);
    if (!capability) { unattributed.push(step); continue; }
    const list = byCapability.get(capability) ?? [];
    list.push(step);
    byCapability.set(capability, list);
  }
  const capabilities = [...new Set([
    ...input.exploredGaps, ...byCapability.keys(),
  ])];
  const results: GeneratedExploreCandidate[] = [];

  for (const capabilityId of capabilities) {
    const steps = byCapability.get(capabilityId) ?? [];
    const unresolved: string[] = [];
    const semanticSteps: SemanticStep[] = [];
    const pendingById = new Map<string, PendingAssertionContract>();
    const referencedAssertions = new Set<string>();

    for (const step of steps) {
      // Incomplete or unsafe steps stay gaps, never Recipe (option B).
      const problems: string[] = [];
      if (!step.stepKey) problems.push("missing stepKey");
      if (!step.scope?.app) problems.push("missing scope.app");
      if (!step.semantic?.role || !step.semantic?.purpose) {
        problems.push("missing semantic role/purpose");
      }
      const locators = orderLocators(step);
      if (locators.length === 0) problems.push("no locator candidates");
      // Recipe schema requires at least one assertion per step
      // (assertions.minItems = 1); an empty assertion list cannot be
      // materialized into a valid recipe step.
      if (!step.assertionContracts || step.assertionContracts.length === 0) {
        problems.push(
          "no assertionContracts referenced (recipe schema requires at least one step assertion)");
      }
      for (const loc of locators) {
        if (loc.name && DYNAMIC_ANCHOR.test(loc.name)
          && !loc.business_anchor) {
          problems.push(`dynamic-value anchor "${loc.name}" (RFC §4.2)`);
        }
      }
      if (step.action.kind === "fill"
        && step.input?.literal !== undefined) {
        problems.push(
          "fill used a literal value; candidate knowledge carries "
          + "secret/value references only — re-explore with valueRef");
      }
      if (problems.length > 0) {
        unresolved.push(`${step.stepKey || step.intent}: ${problems.join("; ")}`);
        continue;
      }
      const assertions: StepAssertion[] = step.assertionContracts.map((id) => {
        referencedAssertions.add(id);
        const existingKind = input.existingAssertionKinds[id];
        if (existingKind) return { kind: existingKind, contract: id };
        if (!pendingById.has(id)) {
          const spec = input.assertionSpecs?.[id];
          const entity = id.split(".")[0] ?? "entity";
          const contract: AssertionContract = {
            id,
            kind: spec?.kind ?? "business_state",
            description: spec?.description
              ?? `Pending assertion contract generated by exploration; `
              + `human must review expected state and evidence before confirm`,
            expected: spec?.expected ?? { entity, fields: {} },
            evidence: {
              required: spec?.evidenceRequired ?? [`${entity}_status`],
            },
            failure_policy: { on_missing_evidence: "fail" },
          };
          pendingById.set(id, {
            contract,
            sha256: sha256Hex(canonicalize(contract)),
          });
        }
        return {
          kind: pendingById.get(id)?.contract.kind ?? "business_state",
          contract: id,
        };
      });
      // Evidence extraction (Step 5): a step referencing a pending
      // assertion contract must extract its required evidence fields
      // after acting, or verify/regression can only fail on missing
      // evidence. Convention, visible in the candidate diff for human
      // review: field `refund_status` is read from test_id
      // `refund-status`. A scenario assertion_specs extract mapping is
      // an explicit human-declared alternative for real apps without
      // data-testids (e.g. role_name heading extraction). Existing
      // contracts keep their established extraction in reused recipes
      // (not re-derived).
      const extract: Record<string, LocatorCandidate> = {};
      for (const id of step.assertionContracts) {
        const pending = pendingById.get(id);
        if (!pending) continue;
        const declared = input.assertionSpecs?.[id]?.extract;
        for (const field of pending.contract.evidence.required) {
          const declaredLocator = declared?.[field];
          extract[field] = declaredLocator
            ? { ...declaredLocator }
            : { strategy: "test_id", value: field.replaceAll("_", "-") };
        }
      }
      const action: SemanticStep["action"] = {
        kind: step.action.kind === "observe"
          ? "wait_visible" : step.action.kind,
        ...(step.action.path ? { path: step.action.path } : {}),
        ...(step.action.key ? { key: step.action.key } : {}),
        ...(step.action.kind === "fill" && step.input?.valueRef
          ? { value_from: { secret: step.input.valueRef } } : {}),
        ...(Object.keys(extract).length > 0 ? { extract } : {}),
      };
      semanticSteps.push({
        step_key: step.stepKey,
        scope: step.scope,
        semantic: step.semantic,
        locator_candidates: locators,
        ...(step.scope.container
          ? {
              disambiguation: {
                description: `Scoped to container "${step.scope.container}" `
                  + `on page "${step.scope.page ?? "?"}"; same-named elements `
                  + "outside this container are not the target",
              },
            }
          : {}),
        action,
        assertions,
        provenance: {
          discovered_by: "explorer",
          source_scenario: input.scenarioId,
          first_seen: generatedAt,
        },
      });
    }

    for (const gap of input.gapRecords) {
      if (gap.gap === capabilityId) {
        unresolved.push(`${gap.gap}: ${gap.reason}`);
      }
    }
    // Generator-side completion validation (PR #11 P1-3): terminal
    // status and caller gapRecords are not trusted — an explored
    // gap without an explicit completion signal is unresolved.
    if (!completedGaps.has(capabilityId)
      && !unresolved.some((u) => u.startsWith(`${capabilityId}:`))) {
      unresolved.push(
        `${capabilityId}: exploration did not complete this gap`
        + (input.explorationStatus
          ? ` (terminal status: ${input.explorationStatus})` : "")
        + "; partial draft steps do not make a complete candidate");
    }
    if (capabilities.length === 1) {
      for (const step of unattributed) {
        unresolved.push(
          `${step.stepKey || step.intent}: step not attributed to a gap`);
      }
    }
    if (semanticSteps.length === 0) {
      unresolved.push(
        `${capabilityId}: exploration produced no complete steps`);
    }
    for (const id of unreferencedAssertionSpecs) {
      unresolved.push(
        `scenario assertion_specs declares "${id}" but no explored step `
        + "references it; exploration must reference declared assertion contracts");
    }

    const recipe: Recipe = {
      id: `${capabilityId}.web`,
      capabilityId,
      platform: "web",
      adapter: "web.agent-browser",
      version: bumpMinor(input.existingRecipeVersions?.[capabilityId]),
      lifecycle: "UNVERIFIED",
      health: "HEALTHY",
      steps: semanticSteps,
      provenance: { source: "explorer", createdAt: generatedAt },
    };
    const candidate: Candidate = {
      id: `${slug(capabilityId)}-explore-${slug(input.explorationId)}`,
      kind: "new",
      scenario: input.scenarioId,
      assertions: [...new Set([
        ...(input.scenarioAssertions ?? []), ...referencedAssertions,
      ])],
      recipe,
      explorationTokens: input.cost.tokens,
      review: { required: true, status: "pending" },
      exploration: {
        exploration_id: input.explorationId,
        explored_at: input.exploredAt,
        provider: input.provider,
        model: input.model,
        environment: input.environment,
        side_effect_level: input.sideEffectLevel,
        budget: {
          tokens: input.budget.tokens,
          steps: input.budget.steps,
          wall_clock_ms: input.budget.wallClockMs,
        },
        used: {
          tokens: input.cost.tokens,
          steps: input.cost.steps,
          wall_clock_ms: input.cost.wallClockMs,
        },
        reused_capabilities: input.reusedCapabilities,
        reuse_decisions: input.reuseDecisions,
        explored_gaps: input.exploredGaps,
        completed_gaps: input.exploredGaps
          .filter((g) => completedGaps.has(g)),
        ...(unresolved.length > 0
          ? { unresolved_gaps: unresolved } : {}),
        ...(pendingById.size > 0
          ? {
              pending_assertion_contracts: [...pendingById.values()].map(
                (p) => ({
                  id: p.contract.id,
                  file: pendingAssertionContractFile(
                    `${slug(capabilityId)}-explore-${slug(input.explorationId)}`,
                    p.contract.id),
                  sha256: p.sha256,
                })),
            }
          : {}),
        ...(input.traceReference ? { trace: input.traceReference } : {}),
      },
    };
    const errors = validateNewExploreCandidate(candidate);
    if (errors.length > 0) {
      throw new Error(
        `generated explore candidate is invalid: ${errors.join("; ")}`);
    }
    const generated: GeneratedExploreCandidate = {
      candidate,
      draftSnapshot: {
        candidate_id: candidate.id,
        generated_at: generatedAt,
        content_sha256: candidateContentHash(candidate),
        candidate: structuredClone(candidate),
      },
      pendingAssertionContracts: [...pendingById.values()],
      unresolvedGaps: unresolved,
      diffSummary: "",
    };
    generated.diffSummary = renderCandidateDiffSummary(generated, input);
    results.push(generated);
  }
  return results;
}

/** Human-readable review summary (RFC §7.2): steps, reuse, risks,
 *  evidence references. Risk first — confirmation is a quality gate,
 *  not a rubber stamp. */
export function renderCandidateDiffSummary(
  generated: GeneratedExploreCandidate,
  input?: Pick<GenerateExploreCandidatesInput,
    "reusedCapabilities" | "reuseDecisions">,
): string {
  const c = generated.candidate;
  const lines: string[] = [
    `# Explore candidate ${c.id}`,
    "",
    `- Scenario: ${c.scenario}`,
    `- Capability: ${c.recipe.capabilityId} `
      + `(recipe ${c.recipe.id}@${c.recipe.version}, UNVERIFIED)`,
    `- Review: pending — confirm with \`rift explore --confirm ${c.id}\`, `
      + "edit the YAML first if needed, or reject with a reason",
    "",
    "## Risks / needs attention",
  ];
  if (generated.unresolvedGaps.length > 0) {
    lines.push("- UNRESOLVED GAPS (cannot confirm/verify until resolved):");
    for (const g of generated.unresolvedGaps) lines.push(`  - ${g}`);
  }
  for (const p of generated.pendingAssertionContracts) {
    lines.push(
      `- Pending assertion contract \`${p.contract.id}\` `
      + `(kind ${p.contract.kind}, evidence required: `
      + `${p.contract.evidence.required.join(", ")}) — review expected `
      + "state/evidence; it installs into assertions/ only at confirm");
  }
  if (c.exploration?.side_effect_level === "L-WRITE") {
    lines.push(
      "- Exploration performed L-WRITE actions under scenario "
      + "authorization; check test-data cleanup/teardown needs");
  }
  if (generated.unresolvedGaps.length === 0
    && generated.pendingAssertionContracts.length === 0
    && c.exploration?.side_effect_level !== "L-WRITE") {
    lines.push("- none flagged");
  }
  lines.push("", "## New steps");
  for (const s of c.recipe.steps) {
    lines.push(
      `- \`${s.step_key}\` ${s.action?.kind ?? "?"} `
      + `${s.semantic.role} "${s.semantic.accessible_name ?? ""}" `
      + `scope=${s.scope.app}/${s.scope.page ?? "-"}`
      + `${s.scope.container ? `/${s.scope.container}` : ""} `
      + `locators=[${s.locator_candidates
        .map((l) => l.strategy).join(", ")}] `
      + `assertions=[${s.assertions
        .map((a) => a.contract ?? a.kind).join(", ")}]`);
    lines.push(`  purpose: ${s.semantic.purpose}`);
  }
  const reused = input?.reusedCapabilities
    ?? c.exploration?.reused_capabilities ?? [];
  lines.push("", "## Reused knowledge (not re-explored)");
  lines.push(reused.length > 0
    ? reused.map((r) => `- ${r}`).join("\n") : "- none");
  const rejected = (input?.reuseDecisions
    ?? c.exploration?.reuse_decisions ?? [])
    .filter((d) => d.decision === "rejected");
  if (rejected.length > 0) {
    lines.push("", "## Rejected reuse (policy)");
    for (const d of rejected) {
      lines.push(`- ${d.capability}: ${d.reason}`);
    }
  }
  lines.push(
    "", "## Evidence",
    c.exploration?.trace
      ? `- Trace manifest: ${c.exploration.trace.manifest} `
        + `(sha256 ${c.exploration.trace.manifest_sha256})`
      : "- No trace reference recorded",
    `- Cost: ${c.exploration?.used?.tokens ?? "?"} tokens, `
      + `${c.exploration?.used?.steps ?? "?"} steps`,
    "",
  );
  return lines.join("\n");
}

/** Explored-but-not-completed gaps missing from unresolved_gaps —
 *  i.e. manually deleted to pose as complete (PR #11 P1-3). */
export function unrecordedUnresolvedGaps(candidate: Candidate): string[] {
  const exploration = candidate.exploration;
  if (!exploration) return [];
  const completed = new Set(exploration.completed_gaps ?? []);
  const unresolved = exploration.unresolved_gaps ?? [];
  return (exploration.explored_gaps ?? []).filter((gap) =>
    !completed.has(gap)
    && !unresolved.some((u) => u === gap || u.startsWith(`${gap}:`)));
}

export interface ConfirmResult {
  candidate: Candidate;
  confirmation: ConfirmationRecord;
  editLog: EditLogEntry[];
}

/** Every system-generated ExplorationProvenance field records facts
 *  observed by the framework, not human judgment (PR #11 trust
 *  boundary): humans review and may edit business content (recipe,
 *  locators, assertion references), but must never rewrite what
 *  exploration actually did — which provider/model ran, in which
 *  environment, at what side-effect level, at what cost, what was
 *  reused, and above all which gaps completed. Confirm compares
 *  these against the immutable draft snapshot and rejects any
 *  deviation. The exhaustiveness check below makes adding a
 *  provenance field without protecting it a compile error. */
export const PROTECTED_EXPLORATION_FIELDS = [
  "exploration_id",
  "explored_at",
  "provider",
  "model",
  "environment",
  "side_effect_level",
  "budget",
  "used",
  "reused_capabilities",
  "reuse_decisions",
  "explored_gaps",
  "completed_gaps",
  "unresolved_gaps",
  "pending_assertion_contracts",
  "trace",
  "evidence",
] as const satisfies readonly (keyof ExplorationProvenance)[];

/** Compile-time guard: every ExplorationProvenance field is protected. */
type UnprotectedProvenanceField = Exclude<
  keyof ExplorationProvenance,
  (typeof PROTECTED_EXPLORATION_FIELDS)[number]>;
const _provenanceFullyProtected: UnprotectedProvenanceField extends never
  ? true : never = true;
void _provenanceFullyProtected;

/** Protected fields whose current value differs from the draft
 *  snapshot (canonical comparison; absent vs present differs). */
export function tamperedExplorationFields(
  candidate: Candidate,
  snapshot: DraftSnapshot,
): string[] {
  const current = candidate.exploration as
    Record<string, unknown> | undefined;
  const original = snapshot.candidate.exploration as
    Record<string, unknown> | undefined;
  return PROTECTED_EXPLORATION_FIELDS.filter((field) =>
    canonicalize(current?.[field]) !== canonicalize(original?.[field]));
}

/**
 * The sole confirm transition (RFC §7.2), pure form: validates the
 * draft snapshot hash, refuses unresolved gaps, computes edit_log
 * from the snapshot diff, binds the canonical content hash, and
 * issues the Confirmation Record. File IO lives in the CLI.
 */
export function confirmExploreCandidate(
  candidate: Candidate,
  snapshot: DraftSnapshot,
  options: { by: string; at: string; toolVersion: string },
): ConfirmResult {
  if (!candidate.exploration) {
    throw new Error("not an explore candidate (no exploration provenance)");
  }
  if (snapshot.candidate_id !== candidate.id) {
    throw new Error(
      `draft snapshot is for "${snapshot.candidate_id}", `
      + `not "${candidate.id}"`);
  }
  if (candidateContentHash(snapshot.candidate) !== snapshot.content_sha256) {
    throw new Error(
      "draft snapshot content does not match its recorded hash; "
      + "the immutable snapshot was tampered with");
  }
  // Exploration metadata is immutable system record: editing
  // completed_gaps/unresolved_gaps (or trace/pending contracts) to
  // pose incomplete exploration as complete is refused, however
  // consistent the edited candidate looks internally.
  const tampered = tamperedExplorationFields(candidate, snapshot);
  if (tampered.length > 0) {
    throw new Error(
      "exploration metadata differs from the draft snapshot "
      + `(${tampered.join(", ")}); exploration facts are immutable `
      + "system metadata — human review may edit business content, "
      + "not rewrite what exploration completed");
  }
  const unresolved = candidate.exploration.unresolved_gaps ?? [];
  if (unresolved.length > 0) {
    throw new Error(
      "candidate has unresolved gaps and cannot be confirmed: "
      + unresolved.join("; "));
  }
  const unrecorded = unrecordedUnresolvedGaps(candidate);
  if (unrecorded.length > 0) {
    throw new Error(
      "candidate explored gaps were not completed and are not "
      + `recorded unresolved (${unrecorded.join(", ")}); incomplete `
      + "exploration cannot be confirmed");
  }
  for (const pending of candidate.exploration.pending_assertion_contracts
    ?? []) {
    assertValidAssertionContractId(pending.id);
    const expected = pendingAssertionContractFile(candidate.id, pending.id);
    if (pending.file !== expected) {
      throw new Error(
        `pending assertion contract "${pending.id}" file `
        + `${JSON.stringify(pending.file)} does not match the `
        + `framework-derived path ${expected}; refusing to trust it`);
    }
  }
  if (candidate.review?.status === "rejected") {
    throw new Error("candidate is rejected; re-explore instead of confirming");
  }
  for (const step of candidate.recipe.steps) {
    if (!step.assertions || step.assertions.length === 0) {
      throw new Error(
        `candidate step "${step.step_key}" has no assertions; recipe `
        + "schema requires at least one assertion per step");
    }
  }
  const editLog = diffCandidateEdits(
    snapshot.candidate, candidate, options.by, options.at);
  const confirmed: Candidate = structuredClone(candidate);
  const hash = candidateContentHash(confirmed);
  confirmed.review = {
    ...(confirmed.review ?? { required: true, status: "pending" as const }),
    required: true,
    status: "approved",
    reviewed_by: options.by,
    reviewed_at: options.at,
    confirmed_content_sha256: hash,
    human_edits: editLog.length,
    edit_log: editLog,
  };
  // Hash excludes confirmation metadata, so it is stable across the
  // review rewrite above; assert rather than assume.
  if (candidateContentHash(confirmed) !== hash) {
    throw new Error("internal error: content hash changed by confirm metadata");
  }
  return {
    candidate: confirmed,
    confirmation: {
      candidate_id: candidate.id,
      confirmed_content_sha256: hash,
      reviewed_by: options.by,
      reviewed_at: options.at,
      tool_version: options.toolVersion,
    },
    editLog,
  };
}

/**
 * Verify precheck for explore candidates (RFC §7.2): confirmed status,
 * content-hash integrity, matching Confirmation Record (process
 * authenticity), no unresolved gaps, pending assertion contracts
 * installed untampered. Returns error strings; empty means verify
 * may proceed to G1-G6. Non-explore candidates are unaffected.
 */
export function checkExploreVerifyPrecheck(
  candidate: Candidate,
  confirmation: ConfirmationRecord | undefined,
  installedAssertionHashes: Record<string, string> = {},
): string[] {
  if (!candidate.exploration) return [];
  const errors: string[] = [];
  const review = candidate.review;
  if (review?.required !== true) {
    errors.push("explore candidate review.required must be true");
  }
  if (review?.status === "rejected") {
    errors.push(
      `explore candidate is rejected (${review.rejection_reason ?? "no reason recorded"}); verify blocked`);
    return errors;
  }
  if (review?.status !== "approved") {
    errors.push(
      "explore candidate is not confirmed (review.status="
      + `${review?.status ?? "missing"}); run rift explore --confirm `
      + `${candidate.id} after human review`);
  }
  const unresolved = candidate.exploration.unresolved_gaps ?? [];
  if (unresolved.length > 0) {
    errors.push(
      `explore candidate has unresolved gaps: ${unresolved.join("; ")}`);
  }
  for (const step of candidate.recipe.steps) {
    if (!step.assertions || step.assertions.length === 0) {
      errors.push(
        `candidate step "${step.step_key}" has no assertions; recipe `
        + "schema requires at least one assertion per step");
    }
  }
  const unrecorded = unrecordedUnresolvedGaps(candidate);
  if (unrecorded.length > 0) {
    errors.push(
      "explore candidate explored gaps were not completed and are "
      + `not recorded unresolved (${unrecorded.join(", ")}); `
      + "incomplete exploration cannot verify");
  }
  const actualHash = candidateContentHash(candidate);
  if (!review?.confirmed_content_sha256) {
    errors.push("explore candidate has no confirmed_content_sha256");
  } else if (review.confirmed_content_sha256 !== actualHash) {
    errors.push(
      "candidate content changed after confirmation "
      + `(confirmed ${review.confirmed_content_sha256}, current ${actualHash}); `
      + "re-confirm with rift explore --confirm before verify");
  }
  if (!confirmation) {
    errors.push(
      "no Confirmation Record found; hand-edited review.status does "
      + "not constitute confirmation (RFC §7.2)");
  } else {
    if (confirmation.candidate_id !== candidate.id) {
      errors.push(
        `Confirmation Record is for "${confirmation.candidate_id}", `
        + `not "${candidate.id}"`);
    }
    if (confirmation.confirmed_content_sha256 !== actualHash) {
      errors.push(
        "Confirmation Record hash does not match current candidate "
        + "content; re-confirm before verify");
    }
    if (review?.reviewed_by
      && confirmation.reviewed_by !== review.reviewed_by) {
      errors.push("Confirmation Record reviewer does not match candidate review");
    }
  }
  for (const pending of candidate.exploration.pending_assertion_contracts
    ?? []) {
    if (!isValidAssertionContractId(pending.id)) {
      errors.push(
        `pending assertion contract id ${JSON.stringify(pending.id)} `
        + "is invalid (path traversal refused)");
      continue;
    }
    const expectedFile = pendingAssertionContractFile(
      candidate.id, pending.id);
    if (pending.file !== expectedFile) {
      errors.push(
        `pending assertion contract "${pending.id}" file does not `
        + `match framework-derived path ${expectedFile}`);
    }
    const installed = installedAssertionHashes[pending.id];
    if (!installed) {
      errors.push(
        `pending assertion contract "${pending.id}" is not installed `
        + "in assertions/ (confirm installs it)");
    } else if (installed !== pending.sha256) {
      errors.push(
        `assertion contract "${pending.id}" content differs from the `
        + "confirmed pending contract hash; re-confirm required");
    }
  }
  return errors;
}
