import type {
  Candidate, ConfirmationRecord, EditLogEntry, FailureCategory, Health, Recipe,
} from "@rift/contracts";
import {
  candidateContentHash, canonicalize, diffCandidateEdits,
} from "@rift/contracts";
import { healthAfterFailure, type HealthAction } from "@rift/core";

export const PHASE_EVOLUTION = "Phase 3" as const;

/**
 * RFC §11: failure diagnosis & knowledge evolution.
 *
 * A diagnosis is a hypothesis with evidence, confidence and rationale —
 * never a fact that overwrites run results. UNKNOWN stays visible for
 * human review. Health changes follow §11.3: a single PRODUCT_BUG /
 * ENVIRONMENT / DATA_ISSUE / UNKNOWN failure never degrades recipe health.
 */

export interface RunStepRecord {
  step_key: string;
  status: string;
  durationMs?: number;
  capabilityId?: string;
  recipeId?: string;
  recipeVersion?: string;
  scope?: string;
  error?: { code: string; message: string };
  locator?: { strategy: string; matches: number; globalMatches?: number; container?: string };
  fields?: Record<string, string>;
}
export interface RunAssertionRecord {
  id: string; kind: string; status: string; message: string;
  missingEvidence?: string[];
}
/** Normalized view of a persisted run (evidence/<runId>.json). Extra marker
 *  fields (contractChanged, dataIssue, ...) may be recorded by operators or
 *  fixtures; classification treats them as evidence, not instructions. */
export interface RunRecord {
  runId: string;
  scenarioId?: string;
  status: string;
  createdAt?: string;
  environment?: string;
  adapter?: string;
  fields?: Record<string, string>;
  steps: RunStepRecord[];
  assertions: RunAssertionRecord[];
  evidence?: Array<{ id?: string; kind?: string; uri?: string }>;
  recipeVersions?: Array<{ id: string; version: string }>;
  markers?: Record<string, unknown>;
}
export interface Diagnosis {
  runId: string;
  scenarioId?: string;
  step_key?: string;
  recipeId?: string;
  recipeVersion?: string;
  scope?: string;
  category: FailureCategory;
  confidence: number;
  rationale: string;
  evidence: string[];
  failure_signature: string;
  recommended_action: string;
  health_action: HealthAction;
}
export interface RunDiagnosis {
  runId: string;
  scenarioId?: string;
  status: string;
  diagnoses: Diagnosis[];
  primary: FailureCategory | "PASSED";
}

const ENV_CODES = [
  "ADAPTER_UNAVAILABLE", "BINARY_NOT_FOUND", "ENVIRONMENT", "NETWORK_ERROR",
  "CONNECTION_ERROR", "BROWSER_LAUNCH_FAILED", "DEVICE_UNAVAILABLE",
];
const ENV_PATTERNS = [
  /econnrefused|enotfound|etimedout|connection (refused|reset|timed out)/i,
  /binary .*not runnable|executable .*does(n't| not) exist|spawn .*enoent/i,
  /browser.*(launch|closed|crashed)|target page.*closed/i,
  /net::err_|dns|certificate/i,
];
const DATA_CODES = ["DATA_ISSUE", "PRECONDITION_DATA_MISSING", "FIXTURE_FAILED", "SEED_FAILED"];
const DATA_PATTERNS = [
  /precondition.*(data|fixture|seed).*(missing|absent|not found)/i,
  /test data .* (missing|not seeded|absent)/i,
  /fixture .* failed/i,
  /must be unique|already exists|duplicate (title|slug|name|key)/i,
];

export function failureSignature(input: {
  step_key?: string; code?: string; message?: string; assertionId?: string;
}): string {
  const base = input.code ?? (input.assertionId ? `ASSERTION:${input.assertionId}` : "FAILURE");
  const normalized = (input.message ?? "")
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, "<uuid>")
    .replace(/\b\d{4}-\d{2}-\d{2}[t ][0-9:.z+-]+\b/g, "<time>")
    .replace(/\bord-[a-z0-9-]+\b/g, "<order-id>")
    .replace(/\d+/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return `${input.step_key ?? "-"}|${base}|${normalized}`;
}

function marker(run: RunRecord, key: string): boolean {
  return run.markers?.[key] === true;
}

export interface ClassifyInput {
  run: RunRecord;
  history?: RunRecord[];
  recipeVersionByStep?: Record<string, { recipeId: string; version: string }>;
}

function historyOutcomes(history: RunRecord[], scenarioId?: string): boolean[] {
  return history
    .filter((r) => !scenarioId || r.scenarioId === scenarioId)
    .map((r) => r.status === "PASSED");
}

export function diagnoseRun(input: ClassifyInput): RunDiagnosis {
  const { run } = input;
  const diagnoses: Diagnosis[] = [];
  if (run.status === "PASSED"
    && run.steps.every((s) => s.status === "PASSED" || s.status === "SKIPPED")
    && run.assertions.every((a) => a.status === "PASSED")) {
    return { runId: run.runId, scenarioId: run.scenarioId, status: run.status, diagnoses, primary: "PASSED" };
  }
  const outcomes = historyOutcomes(input.history ?? [], run.scenarioId);
  // Intermittent means a pass AFTER a failure (alternation). A single
  // initial pass followed by consecutive failures is a deterministic
  // break (real Conduit corpus: publish 1 pass then 9 identical
  // duplicate-title failures was misclassified FLAKY).
  const firstFail = outcomes.indexOf(false);
  const intermittent = firstFail >= 0
    && outcomes.slice(firstFail + 1).includes(true);
  const versionOf = (step: RunStepRecord) => ({
    recipeId: step.recipeId ?? input.recipeVersionByStep?.[step.step_key]?.recipeId,
    recipeVersion: step.recipeVersion
      ?? input.recipeVersionByStep?.[step.step_key]?.version
      ?? run.recipeVersions?.find((r) => r.id === step.recipeId)?.version,
  });
  const push = (d: Omit<Diagnosis, "runId" | "scenarioId" | "health_action">) => {
    diagnoses.push({
      ...d, runId: run.runId, scenarioId: run.scenarioId,
      health_action: healthAfterFailure(d.category, "HEALTHY").action,
    });
  };

  for (const step of run.steps.filter((s) => s.status === "FAILED" || s.status === "ERROR")) {
    const code = step.error?.code ?? "STEP_FAILED";
    const message = [step.error?.message ?? "",
      step.fields?.http_error_body ?? "", step.fields?.page_error_text ?? "",
      run.fields?.http_error_body ?? "", run.fields?.page_error_text ?? ""]
      .filter(Boolean).join(" | ");
    const sig = failureSignature({ step_key: step.step_key, code, message });
    const common = {
      step_key: step.step_key, scope: step.scope, failure_signature: sig,
      ...versionOf(step),
    };
    if (marker(run, "requirementDrift") || code === "REQUIREMENT_DRIFT"
      || /assertion contract .* (changed|updated)|requirement .* changed/i.test(message)) {
      push({
        ...common, category: "REQUIREMENT_DRIFT", confidence: 0.85,
        rationale: "recorded evidence says the requirement/assertion contract changed; knowledge must follow the requirement, not the other way round",
        evidence: [`step ${step.step_key} error ${code}: ${message}`],
        recommended_action: "knowledge update flow: review the changed requirement, update capability/assertion, then repair candidate + verify",
      });
    } else if (ENV_CODES.includes(code) || ENV_PATTERNS.some((p) => p.test(message))) {
      push({
        ...common, category: "ENVIRONMENT", confidence: 0.9,
        rationale: "adapter/environment failure before business behavior could be observed; this says nothing about recipe correctness",
        evidence: [`step ${step.step_key} error ${code}: ${message}`],
        recommended_action: "fix environment/adapter availability and rerun; do not degrade recipe health",
      });
    } else if (DATA_CODES.includes(code) || marker(run, "dataIssue")
      || DATA_PATTERNS.some((p) => p.test(message))) {
      push({
        ...common, category: "DATA_ISSUE", confidence: 0.85,
        rationale: "precondition test data was missing/unseeded, so the scenario never reached the behavior under test",
        evidence: [`step ${step.step_key} error ${code}: ${message}`],
        recommended_action: "repair data factory/fixture seeding and rerun; do not degrade recipe health",
      });
    } else if (code === "AMBIGUOUS_LOCATOR") {
      push({
        ...common, category: "SCRIPT_BUG", confidence: 0.9,
        rationale: "locator matched multiple elements in scope; the recipe lacks sufficient scope/disambiguation (adapter refused to pick the first)",
        evidence: [`step ${step.step_key} error ${code}: ${message}`],
        recommended_action: "repair candidate: add scope.container / disambiguation or a unique test_id, then verify G1+G3+G5",
      });
    } else if (code === "LOCATOR_NOT_FOUND") {
      push({
        ...common, category: "KNOWLEDGE_STALE", confidence: 0.75,
        rationale: "semantic target no longer found; page/app likely changed since the recipe was verified",
        evidence: [`step ${step.step_key} error ${code}: ${message}`],
        recommended_action: "repair candidate with updated semantic locator, then verify (G5 fail-to-pass)",
      });
    } else if (intermittent && (code === "TIMEOUT" || /timed? ?out|intermittent/i.test(message))) {
      push({
        ...common, category: "FLAKY", confidence: 0.7,
        rationale: "same scenario has both passing and failing runs in history and this failure is timing-shaped",
        evidence: [
          `history outcomes: ${outcomes.map((o) => (o ? "PASS" : "FAIL")).join(",")}`,
          `step ${step.step_key} error ${code}: ${message}`,
        ],
        recommended_action: "stability queue: reproduce, check waits/settle conditions; do not mark recipe BROKEN on intermittent evidence",
      });
    } else {
      push({
        ...common, category: "UNKNOWN", confidence: 0.3,
        rationale: "evidence is insufficient to distinguish product, script, data or environment causes",
        evidence: [`step ${step.step_key} error ${code}: ${message || "(no message)"}`],
        recommended_action: "human review with evidence index; do not auto-repair or degrade health",
      });
    }
  }

  const stepsPassed = run.steps.every(
    (s) => s.status === "PASSED" || s.status === "SKIPPED");
  if (diagnoses.length === 0) {
    const lastStep = [...run.steps].reverse()
      .find((s) => s.status === "PASSED");
    const attribution = lastStep ? versionOf(lastStep) : {};
    for (const a of run.assertions.filter((x) => x.status === "FAILED")) {
      const sig = failureSignature({ assertionId: a.id, message: a.message });
      const missing = a.missingEvidence ?? [];
      if (marker(run, "requirementDrift")
        || /contract .* (changed|updated)/i.test(a.message)) {
        push({
          ...attribution,
          category: "REQUIREMENT_DRIFT", confidence: 0.85, failure_signature: sig,
          rationale: "assertion contract changed; the recorded expectation no longer matches the requirement",
          evidence: [`assertion ${a.id} (${a.kind}): ${a.message}`],
          recommended_action: "knowledge update flow: confirm new requirement, update assertion contract, re-verify",
        });
      } else if (marker(run, "dataIssue")
        || DATA_PATTERNS.some((p) => p.test(
          [a.message, run.fields?.http_error_body ?? "",
           run.fields?.page_error_text ?? ""].join(" | ")))) {
        push({
          ...attribution,
          category: "DATA_ISSUE", confidence: 0.8, failure_signature: sig,
          rationale: "assertion failed because precondition data was absent, not because behavior was wrong",
          evidence: [`assertion ${a.id} (${a.kind}): ${a.message}`],
          recommended_action: "fix data preparation and rerun; do not degrade recipe health",
        });
      } else if (stepsPassed && missing.length === 0
        && ["business_state", "api_state", "data_state", "text_equals", "text_contains"].includes(a.kind)) {
        push({
          ...attribution,
          category: "PRODUCT_BUG", confidence: 0.85, failure_signature: sig,
          rationale: "all steps executed and required evidence was collected, but the evidenced business state does not match the contract — the product behavior is wrong, not the recipe",
          evidence: [
            `assertion ${a.id} (${a.kind}): ${a.message}`,
            `fields: ${JSON.stringify(run.fields ?? {})}`,
          ],
          recommended_action: "file product bug with evidence index; do not degrade recipe health, do not repair the recipe to match wrong behavior",
        });
      } else if (intermittent) {
        push({
          ...attribution,
          category: "FLAKY", confidence: 0.6, failure_signature: sig,
          rationale: "assertion failure with mixed pass/fail history for the same scenario",
          evidence: [
            `history outcomes: ${outcomes.map((o) => (o ? "PASS" : "FAIL")).join(",")}`,
            `assertion ${a.id} (${a.kind}): ${a.message}`,
          ],
          recommended_action: "stability queue: reproduce before changing knowledge",
        });
      } else {
        push({
          ...attribution,
          category: "UNKNOWN", confidence: 0.3, failure_signature: sig,
          rationale: missing.length > 0
            ? `required evidence missing (${missing.join(", ")}); cannot distinguish product bug from extraction/data failure`
            : "assertion failed without enough evidence to attribute a cause",
          evidence: [`assertion ${a.id} (${a.kind}): ${a.message}`],
          recommended_action: "human review with evidence index; improve evidence extraction if needed",
        });
      }
    }
  }
  if (diagnoses.length === 0) {
    push({
      category: "UNKNOWN", confidence: 0.2,
      failure_signature: failureSignature({ code: "RUN_FAILED", message: run.status }),
      rationale: "run failed but recorded no failed step or assertion",
      evidence: [`run status ${run.status}`],
      recommended_action: "human review; check evidence collection completeness",
    });
  }
  return {
    runId: run.runId, scenarioId: run.scenarioId, status: run.status,
    diagnoses, primary: (diagnoses[0] as Diagnosis).category,
  };
}

export const BROKEN_THRESHOLD = 3;
export function healthAfterDiagnoses(input: {
  current: Health;
  diagnoses: Array<Pick<Diagnosis, "category">>;
  brokenThreshold?: number;
}): { health: Health; action: HealthAction; rationale: string } {
  const latest = input.diagnoses[input.diagnoses.length - 1];
  if (!latest) {
    return { health: input.current, action: "none", rationale: "no diagnosis" };
  }
  const base = healthAfterFailure(latest.category, input.current);
  if (latest.category !== "SCRIPT_BUG" && latest.category !== "KNOWLEDGE_STALE") {
    return {
      ...base,
      rationale: `${latest.category} does not degrade recipe health (RFC §11.3)`,
    };
  }
  const confirmed = input.diagnoses.filter(
    (d) => d.category === "SCRIPT_BUG" || d.category === "KNOWLEDGE_STALE").length;
  const threshold = input.brokenThreshold ?? BROKEN_THRESHOLD;
  if (confirmed >= threshold) {
    return {
      health: "BROKEN", action: "suspect",
      rationale: `${confirmed} confirmed script/stale diagnoses >= threshold ${threshold}; sufficient evidence for BROKEN (RFC §11.3)`,
    };
  }
  return {
    health: base.health, action: base.action,
    rationale: `${confirmed} confirmed script/stale diagnosis(es) < threshold ${threshold}; SUSPECT, not BROKEN`,
  };
}

export interface FailureCluster {
  key: string;
  step_key?: string;
  scope?: string;
  failure_signature: string;
  adapter?: string;
  environment?: string;
  recipeVersion?: string;
  category: FailureCategory;
  count: number;
  runIds: string[];
  scenarioIds: string[];
}
export function clusterDiagnoses(
  items: Array<{ diagnosis: Diagnosis; adapter?: string; environment?: string }>,
): FailureCluster[] {
  const map = new Map<string, FailureCluster>();
  const categoryTally = new Map<string, Map<FailureCategory, number>>();
  for (const { diagnosis: d, adapter, environment } of items) {
    const key = [
      d.step_key ?? "-", d.scope ?? "-", d.failure_signature,
      adapter ?? "-", environment ?? "-", d.recipeVersion ?? "-",
    ].join("::");
    const existing = map.get(key);
    if (existing) {
      existing.count++;
      // Cluster category is the majority diagnosis category, not the
      // first seen: identical signatures can be UNKNOWN on first
      // occurrence and classified later (real Conduit corpus).
      const tally = categoryTally.get(key) as Map<FailureCategory, number>;
      tally.set(d.category, (tally.get(d.category) ?? 0) + 1);
      existing.category = [...tally.entries()]
        .sort((a, b) => b[1] - a[1])[0]?.[0] ?? existing.category;
      if (!existing.runIds.includes(d.runId)) existing.runIds.push(d.runId);
      if (d.scenarioId && !existing.scenarioIds.includes(d.scenarioId)) {
        existing.scenarioIds.push(d.scenarioId);
      }
    } else {
      categoryTally.set(key, new Map([[d.category, 1]]));
      map.set(key, {
        key, step_key: d.step_key, scope: d.scope,
        failure_signature: d.failure_signature, adapter, environment,
        recipeVersion: d.recipeVersion, category: d.category,
        count: 1, runIds: [d.runId],
        scenarioIds: d.scenarioId ? [d.scenarioId] : [],
      });
    }
  }
  return [...map.values()].sort((a, b) =>
    b.count - a.count || (a.key < b.key ? -1 : 1));
}

export function evaluateG3(input: {
  steps: RunStepRecord[];
  declaredDisambiguation?: boolean;
}): { required: boolean; passed: boolean; detail: string } {
  const risky = input.steps.filter((s) =>
    (s.locator?.globalMatches ?? 0) > 1
    || s.error?.code === "AMBIGUOUS_LOCATOR");
  if (risky.length === 0) {
    return {
      required: false, passed: true,
      detail: input.declaredDisambiguation
        ? "scope/disambiguation declared but no duplicate semantic matches observed; G3 not triggered"
        : "no duplicate semantic matches observed; G3 not triggered",
    };
  }
  const ambiguous = risky.some((s) => s.error?.code === "AMBIGUOUS_LOCATOR");
  if (ambiguous) {
    return {
      required: true, passed: false,
      detail: "duplicate matches exist and locator was ambiguous; disambiguation not proven",
    };
  }
  const proven = risky.filter((s) =>
    s.status === "PASSED" && s.locator?.matches === 1
    && (s.locator?.globalMatches ?? 0) > 1);
  if (risky.length > 0 && proven.length === risky.length) {
    return {
      required: true, passed: true,
      detail: risky.map((s) =>
        `${s.step_key}: scoped matches=1 of globalMatches=${s.locator?.globalMatches} in container=${s.locator?.container ?? "-"}`).join("; "),
    };
  }
  return {
    required: true, passed: false,
    detail: "ambiguity risk declared/observed but no scoped-unique negative case was evidenced",
  };
}

export function evaluateG5(input: {
  oldRunPassed: boolean;
  candidateRunPassed: boolean;
  adjacent: Array<{ scenarioId: string; passed: boolean }>;
}): { passed: boolean; detail: string } {
  const adjacentFailed = input.adjacent.filter((a) => !a.passed);
  if (input.oldRunPassed) {
    return {
      passed: false,
      detail: "old version did NOT reproduce the failure; repair cannot be claimed verified (RFC §10.6)",
    };
  }
  if (!input.candidateRunPassed) {
    return { passed: false, detail: "candidate did not pass the failing scenario" };
  }
  if (adjacentFailed.length > 0) {
    return {
      passed: false,
      detail: `adjacent regression failed: ${adjacentFailed.map((a) => a.scenarioId).join(", ")}`,
    };
  }
  return {
    passed: true,
    detail: `old version reproduced failure, candidate passed, ${input.adjacent.length} adjacent scenario(s) passed`,
  };
}

function bumpPatch(version: string): string {
  const parts = version.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return `${parts[0]}.${parts[1]}.${(parts[2] as number) + 1}`;
  }
  return `${version}.1`;
}

export function buildRepairCandidate(input: {
  diagnosis: Diagnosis;
  recipe: Recipe;
  scenarioId: string;
  knowledgeRecipes?: Recipe[];
  candidateId?: string;
}): Candidate {
  const { diagnosis: d, recipe } = input;
  const repaired: Recipe = JSON.parse(JSON.stringify(recipe)) as Recipe;
  repaired.version = bumpPatch(recipe.version);
  repaired.lifecycle = "UNVERIFIED";
  repaired.health = "SUSPECT";
  const suggestions: string[] = [];
  const step = repaired.steps.find((s) => s.step_key === d.step_key);
  if (step && d.category === "SCRIPT_BUG") {
    // Only reuse a scoped variant of the same step from compatible
    // existing knowledge (same capability/platform/adapter). Never
    // invent label/name anchors here.
    const variantSteps = (input.knowledgeRecipes ?? [])
      .filter((r) => r.capabilityId === recipe.capabilityId
        && r.platform === recipe.platform && r.adapter === recipe.adapter)
      .flatMap((r) => r.steps)
      .filter((s) => s.step_key === step.step_key);
    const containerVariant = variantSteps.find((s) =>
      s.scope.container && s.scope.container !== step.scope.container);
    const semanticVariant = variantSteps.find((s) =>
      s.locator_candidates.some((c) => c.strategy === "scope_semantic")
      && JSON.stringify(s.locator_candidates) !== JSON.stringify(step.locator_candidates));
    if (containerVariant) {
      step.scope = { ...step.scope, container: containerVariant.scope.container };
      if (containerVariant.disambiguation) {
        step.disambiguation = structuredClone(containerVariant.disambiguation);
      }
      suggestions.push(
        `step ${step.step_key}: scope.container="${containerVariant.scope.container}" reused from existing scoped knowledge`);
    } else if (semanticVariant) {
      // scope_semantic variants carry their anchor/description in the
      // knowledge step; reuse them (plus semantic text, which G4 checks)
      // instead of leaving a duplicate role_name locator untouched.
      step.semantic = structuredClone(semanticVariant.semantic);
      step.locator_candidates = structuredClone(semanticVariant.locator_candidates);
      if (semanticVariant.disambiguation) {
        step.disambiguation = structuredClone(semanticVariant.disambiguation);
      }
      suggestions.push(
        `step ${step.step_key}: scope_semantic locator candidates reused from an existing scoped knowledge variant`);
    } else {
      step.disambiguation = {
        description: `TODO human review: duplicate matches for "${step.semantic.accessible_name ?? step.step_key}"; declare scope.container or a unique test_id before verify`,
      };
      suggestions.push(
        `step ${step.step_key}: no scoped variant in knowledge; disambiguation TODO recorded, no locator invented`);
    }
  } else if (step && d.category === "KNOWLEDGE_STALE") {
    suggestions.push(
      `step ${step.step_key}: semantic target not found; human must confirm new role/name/test_id from current UI before verify`);
    step.disambiguation = {
      description: `TODO human review: confirm current semantic target for "${step.semantic.accessible_name ?? step.step_key}"`,
    };
  } else {
    suggestions.push(
      `no automatic locator change for category ${d.category}; candidate records diagnosis for human/policy review`);
  }
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "").slice(0, 48);
  return {
    id: input.candidateId ?? `repair-${slug(recipe.id)}-${slug(d.runId)}`,
    kind: "repair",
    scenario: input.scenarioId,
    recipe: repaired,
    repair_of: {
      recipe_id: recipe.id,
      recipe_version: recipe.version,
      run_id: d.runId,
      category: d.category,
      failure_signature: d.failure_signature,
      ...(d.step_key ? { step_key: d.step_key } : {}),
    },
    review: {
      required: true,
      status: "pending",
      suggestions,
      diagnosis_rationale: d.rationale,
    },
  };
}

/** Phase 3 (RFC §11.4) repair review workflow. Mirrors explore's
 *  review discipline: an immutable draft snapshot is written at candidate
 *  generation; human review may edit recipe content, then `rift repair
 *  --confirm` computes the edit log + canonical content hash and marks the
 *  candidate approved. `--reject` records a reason without erasing history.
 *  Binding metadata (scenario/diagnosis/recipe identity) must not be
 *  rewritten by review; verification metadata is not part of the hash. */
export interface RepairDraftSnapshot {
  candidate_id: string;
  generated_at: string;
  /** candidateContentHash of the candidate exactly as generated. */
  content_sha256: string;
  candidate: Candidate;
}

function isRepairCandidate(candidate: Candidate): boolean {
  return candidate.kind === "repair" || Boolean(candidate.repair_of);
}

function repairBinding(candidate: Candidate): Record<string, unknown> {
  return {
    kind: candidate.kind,
    scenario: candidate.scenario,
    repair_of: candidate.repair_of,
    recipe: {
      id: candidate.recipe.id,
      capabilityId: candidate.recipe.capabilityId,
      platform: candidate.recipe.platform,
      adapter: candidate.recipe.adapter,
      version: candidate.recipe.version,
    },
  };
}

export function createRepairDraftSnapshot(
  candidate: Candidate, generatedAt: string,
): RepairDraftSnapshot {
  if (!isRepairCandidate(candidate)) {
    throw new Error("cannot create repair draft snapshot for a non-repair candidate");
  }
  return {
    candidate_id: candidate.id,
    generated_at: generatedAt,
    content_sha256: candidateContentHash(candidate),
    candidate: structuredClone(candidate),
  };
}

export function confirmRepairCandidate(
  candidate: Candidate,
  snapshot: RepairDraftSnapshot,
  options: { by: string; at: string },
): { candidate: Candidate; editLog: EditLogEntry[] } {
  if (!isRepairCandidate(candidate)) {
    throw new Error("not a repair candidate");
  }
  if (!isRepairCandidate(snapshot.candidate)) {
    throw new Error("draft snapshot is not a repair candidate");
  }
  if (snapshot.candidate_id !== candidate.id) {
    throw new Error(
      `draft snapshot is for "${snapshot.candidate_id}", not "${candidate.id}"`);
  }
  if (candidateContentHash(snapshot.candidate) !== snapshot.content_sha256) {
    throw new Error(
      "draft snapshot content does not match its recorded hash; "
      + "the immutable snapshot was tampered with");
  }
  if (!options.by.trim()) throw new Error("reviewer name is required");
  const before = repairBinding(snapshot.candidate);
  const after = repairBinding(candidate);
  const changed = Object.keys(after).filter((key) =>
    canonicalize(after[key]) !== canonicalize(before[key]));
  if (changed.length > 0) {
    throw new Error(
      "repair binding metadata differs from the draft snapshot "
      + `(${changed.join(", ")}); review may edit recipe content, not `
      + "rewrite the scenario, diagnosis binding or recipe identity");
  }
  if (candidate.review?.status === "rejected") {
    throw new Error("repair candidate is rejected; generate a new candidate instead of confirming");
  }
  const editLog = diffCandidateEdits(
    snapshot.candidate, candidate, options.by, options.at);
  const hash = candidateContentHash(candidate);
  const confirmed = structuredClone(candidate);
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
  if (candidateContentHash(confirmed) !== hash) {
    throw new Error("internal error: content hash changed by review metadata");
  }
  return { candidate: confirmed, editLog };
}

export function rejectRepairCandidate(
  candidate: Candidate,
  options: { by: string; at: string; reason: string },
): Candidate {
  if (!isRepairCandidate(candidate)) {
    throw new Error("not a repair candidate");
  }
  if (!options.reason.trim()) {
    throw new Error("rejection reason is required");
  }
  if (candidate.review?.status === "approved") {
    throw new Error(
      "repair candidate is already approved; rejection is not silently revoked — "
      + "generate a new candidate instead");
  }
  const next = structuredClone(candidate);
  const {
    confirmed_content_sha256: _hash, human_edits: _edits, edit_log: _log,
    rejection_reason: _reason, ...prior
  } = next.review ?? { required: true, status: "pending" as const };
  next.review = {
    ...prior,
    required: true,
    status: "rejected",
    rejection_reason: options.reason.trim(),
    reviewed_by: options.by.trim() || "unknown",
    reviewed_at: options.at,
  };
  return next;
}

/** Verify precheck for repair candidates (RFC §11.4): approval must be
 *  recorded by `rift repair --confirm` with a content hash matching the
 *  reviewed candidate and a matching Confirmation Record (hand-edited
 *  review.status does not constitute confirmation); edit_log must audit
 *  human edits. Returns error strings; empty means verify may proceed. */
export function checkRepairVerifyPrecheck(
  candidate: Candidate, confirmation?: ConfirmationRecord,
): string[] {
  if (!isRepairCandidate(candidate)) return [];
  const errors: string[] = [];
  if (!candidate.repair_of) {
    errors.push("repair candidate is missing repair_of diagnosis metadata");
    return errors;
  }
  for (const field of [
    "recipe_id", "recipe_version", "run_id", "category", "failure_signature",
  ] as const) {
    if (!candidate.repair_of[field]) {
      errors.push(`repair_of.${field} is missing`);
    }
  }
  const review = candidate.review;
  if (!review) {
    errors.push(
      `repair candidate has no review record; run rift repair --confirm ${candidate.id} after human review`);
    return errors;
  }
  if (review.required !== true) {
    errors.push("repair candidate review.required must be true");
  }
  if (review.status === "rejected") {
    errors.push(
      `repair candidate is rejected (${review.rejection_reason ?? "no reason recorded"}); verify blocked`);
    return errors;
  }
  if (review.status !== "approved") {
    errors.push(
      "repair candidate is not approved (review.status="
      + `${review.status ?? "missing"}); run rift repair --confirm `
      + `${candidate.id} after human review`);
    return errors;
  }
  for (const field of ["reviewed_by", "reviewed_at", "confirmed_content_sha256"] as const) {
    if (!review[field]) {
      errors.push(`repair candidate review.${field} is required for approval`);
    }
  }
  if (review.human_edits === undefined || !Array.isArray(review.edit_log)) {
    errors.push(
      `repair candidate review must record human_edits and edit_log; run rift repair --confirm ${candidate.id}`);
  } else if (review.human_edits !== review.edit_log.length) {
    errors.push("repair candidate review.human_edits does not match edit_log length");
  }
  const actualHash = candidateContentHash(candidate);
  if (review.confirmed_content_sha256
    && review.confirmed_content_sha256 !== actualHash) {
    errors.push(
      "repair candidate content changed after approval "
      + `(confirmed ${review.confirmed_content_sha256}, current ${actualHash}); `
      + `re-run rift repair --confirm ${candidate.id} after review`);
  }
  if (!confirmation) {
    errors.push(
      "no Confirmation Record found for repair candidate; hand-edited "
      + `review.status does not constitute confirmation — run rift repair --confirm ${candidate.id}`);
  } else {
    if (confirmation.candidate_id !== candidate.id) {
      errors.push(
        `Confirmation Record is for "${confirmation.candidate_id}", not "${candidate.id}"`);
    }
    if (confirmation.confirmed_content_sha256 !== actualHash) {
      errors.push(
        "Confirmation Record hash does not match current candidate content; "
        + `re-run rift repair --confirm ${candidate.id} after review`);
    }
    if (review.reviewed_by && confirmation.reviewed_by !== review.reviewed_by) {
      errors.push("Confirmation Record reviewer does not match candidate review");
    }
  }
  return errors;
}
