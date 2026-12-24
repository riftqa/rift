export type Lifecycle = "UNVERIFIED" | "TESTED" | "STABLE" | "RETIRED";
export type Health = "HEALTHY" | "AGING" | "SUSPECT" | "BROKEN";
export type Platform = "web" | "ios" | "android" | "api" | "performance";
export type FailureCategory =
  | "PRODUCT_BUG" | "SCRIPT_BUG" | "REQUIREMENT_DRIFT" | "KNOWLEDGE_STALE"
  | "ENVIRONMENT" | "DATA_ISSUE" | "FLAKY" | "UNKNOWN";

export interface ScenarioCapabilityRef {
  id: string; inputs?: Record<string, unknown>;
  /** Phase 4 (RFC §16): per-capability platform override, so one scenario can
   *  mix Web steps with API verification steps (cross-platform evidence, §7.2). */
  platform?: Platform;
}
export interface Scenario {
  id: string; name: string; title?: string; description?: string;
  tags?: string[]; preconditions?: string[];
  /** Default platform for capabilities without an explicit override. */
  platform?: Platform;
  /** Phase 4 (RFC §13.2): data-factory fixture ids run before/after the
   *  scenario; teardown always runs, even on failure. */
  setup?: string[]; teardown?: string[];
  capabilities: Array<string | ScenarioCapabilityRef>;
  assertions: string[];
  /** RFC-0002 §3.4: human pre-authorization for L-WRITE exploration
   *  actions. Dry-run displays this list, never generates it;
   *  undeclared writes pause fail-closed during exploration. */
  planned_writes?: Array<{
    step_key?: string; intent?: string;
    action_kind: string;
    target?: {
      accessible_name?: string;
      role?: string;
      scope?: { app: string; page?: string; container?: string };
    };
  }>;
  /** Human-declared input value references the explorer may use for
   *  fill `input.valueRef`. Keys are credential secret references
   *  (`credentials.<name>.secret`), values are interface-context
   *  descriptions; secret values never enter prompts/traces/candidates. */
  input_refs?: Record<string, { description?: string }>;
  /** Human-declared specs for assertion contracts exploration must
   *  reference; pending contracts are generated from these specs and
   *  hash-bound for review at confirm. */
  assertion_specs?: Record<string, {
    kind?: string; description?: string;
    expected?: Record<string, unknown>;
    evidence_required?: string[];
    /** Optional evidence extraction locators keyed by required field.
     *  When omitted, candidate generation uses the test_id convention
     *  (field `foo_bar` -> data-testid `foo-bar`). Real apps without
     *  test ids can declare role_name extraction here (human-declared
     *  scenario intent, never sent to the proposer). */
    extract?: Record<string, LocatorCandidate>;
  }>;
}
export interface CapabilityImplementation { recipeId: string; platform: Platform; adapter: string; }
export interface Capability {
  id: string; name: string; purpose?: string; description?: string;
  /** Phase 2 (RFC §8.2): retrieval tags and scope for L0 indexing/filtering. */
  tags?: string[]; scope?: string;
  preconditions: string[]; postconditions: string[];
  inputs?: Record<string, unknown>; outputs?: Record<string, unknown>;
  assertionContracts?: string[]; implementations?: CapabilityImplementation[]; recipes?: string[];
}
export type LocatorStrategy = "role_name" | "test_id" | "scope_semantic" | "adapter_native";
export interface LocatorCandidate {
  strategy: LocatorStrategy; role?: string; name?: string; value?: string;
  exact?: boolean; description?: string;
  /** RFC §4.3/§10.5: a dynamic display value may anchor a locator only when its
   *  business meaning, scope and stability rule are declared explicitly (G4). */
  business_anchor?: { meaning: string; scope: string; validation: string };
}
export interface StepAssertion { kind: string; contract?: string; expected?: unknown; }
/** Phase 1 (RFC §16) deterministic step actions. The semantic target stays in
 *  `semantic`/`locator_candidates`; `action` only says what to do with it.
 *  Secret values are referenced, never stored (RFC §12.2). */
export type StepActionKind = "open" | "click" | "fill" | "press" | "wait_visible" | "assert" | "http";
/** Phase 4 (RFC §13/§16): one HTTP request as a recipe step. Templates
 *  `{{fields.x}}` / `{{inputs.x}}` / `{{secret:name}}` resolve at run time;
 *  secret values are never stored or logged (§12.2). */
export interface HttpStepSpec {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Path resolved against environment baseUrl (may contain templates). */
  path?: string;
  /** Absolute URL (overrides path/baseUrl); still template-resolved. */
  url?: string;
  headers?: Record<string, string>;
  /** JSON body; string values may contain templates. */
  body?: unknown;
  /** Send `Authorization: Bearer <secret value>` for this secret reference. */
  bearer_secret?: string;
  /** Expected status (default: any 2xx). */
  expect_status?: number;
  /** Evidence field -> JSON path into the response body, e.g. "$.order.id". */
  extract_json?: Record<string, string>;
  /** JSON path -> expected value (template-resolved) asserted on the body. */
  assert_json?: Record<string, unknown>;
  /** Cleanup only: failure does not fail the run; chain continues. */
  optional?: boolean;
  /** Cleanup only: these statuses count as success (idempotent delete). */
  idempotent_statuses?: number[];
}
/** Phase 5 (RFC §16): load profile + thresholds for performance recipes.
 *  Thresholds are assertions: breaching one fails the run (§7). */
export interface PerformanceThresholds {
  p95_ms_max?: number; p99_ms_max?: number; avg_ms_max?: number;
  error_rate_max?: number; min_requests?: number;
}
export interface LoadProfile {
  vus?: number; duration?: string;
  stages?: Array<{ duration: string; target: number }>;
  thresholds?: PerformanceThresholds;
}
export interface StepAction {
  kind: StepActionKind;
  /** Phase 5 mobile: app/package/bundle id for `open` steps. */
  app?: string;
  /** Phase 5 performance: load profile carried by http steps. */
  load?: LoadProfile;
  /** open: absolute URL, or `path` resolved against the environment baseUrl. */
  url?: string; path?: string;
  /** press: key name, e.g. "Enter". */
  key?: string;
  /** fill: literal non-secret value, or a reference resolved at run time. */
  value?: string;
  value_from?: { secret?: string; env?: string; input?: string; field?: string };
  /** After the action, read text of these semantic targets into named evidence
   *  fields (e.g. order_id) for assertion contracts (RFC §7). */
  extract?: Record<string, LocatorCandidate>;
  /** Phase 4: present when kind === "http". */
  http?: HttpStepSpec;
}
export interface SemanticStep {
  step_key: string;
  scope: { app: string; page?: string; container?: string };
  preconditions?: string[];
  semantic: { role: string; accessible_name?: string; visible_text?: string; purpose: string };
  locator_candidates: LocatorCandidate[];
  disambiguation?: { description: string };
  /** Explicit action. Required for executable steps: the compiler never
   *  infers an action from the semantic role (hardening P1-2). */
  action?: StepAction;
  /** Draft / non-executable step: skipped by the compiler and never enters
   *  an execution plan. Either `draft: true` or `executable: false` opts a
   *  step out (e.g. a placeholder that has no action yet); a recipe whose
   *  steps are all draft/non-executable is a compile error. */
  draft?: boolean;
  executable?: boolean;
  assertions: StepAssertion[];
  provenance?: { discovered_by?: string; source_scenario?: string; first_seen?: string; last_verified?: string };
}
export interface Recipe {
  id: string; capabilityId: string; platform: Platform; adapter: string; version: string;
  lifecycle: Lifecycle; health?: Health; steps: SemanticStep[];
  tags?: string[];
  provenance?: {
    source?: string; createdAt?: string; verifiedAt?: string;
    /** Phase 2: set by `rift knowledge promote` (RFC §9.5); promotion is an
     *  explicit operator action, never automatic. */
    promotion?: { promoted_at: string; from_candidate: string; evidence?: string };
  };
  retirement?: { retiredAt: string; reason: string; replacedBy?: string };
}
export interface AssertionContract {
  id: string; kind: string; description?: string; tags?: string[]; expected: unknown;
  evidence: { required: string[] };
  failure_policy: { on_missing_evidence: "fail" | "warn" };
}
export type EvidenceKind = "screenshot" | "trace" | "video" | "log" | "http"
  | "dom_snapshot" | "api_response" | "metric" | "assertion_result" | "report";
export interface EvidenceReference {
  id: string; runId: string; kind: EvidenceKind; uri: string; sha256: string;
  createdAt: string; scenarioId?: string; recipeId?: string; metadata?: Record<string, unknown>;
}
export interface LifecyclePolicy { passesToTested: number; passesToStable: number; agingDays: number; }

/** RFC §5: Execution Plan / DAG — a derived artifact, never the trusted source. */
export interface PlanStep {
  index: number; step_key: string; capabilityId: string;
  recipeId: string; recipeVersion: string;
  /** Phase 4: which adapter executes this step (mixed-platform plans). */
  platform: Platform; adapter: string;
  scope: SemanticStep["scope"]; semantic: SemanticStep["semantic"];
  locator_candidates: LocatorCandidate[];
  disambiguation?: { description: string };
  action: StepAction; assertions: StepAssertion[];
  dependsOn: number[];
}
export interface PlanProvenance {
  scenario_hash: string;
  recipe_versions: Array<{ id: string; version: string }>;
  compiler_version: string; adapter_version: string;
  environment_profile_hash: string; generated_at: string;
}
export interface ExecutionPlan {
  scenarioId: string; platform: Platform;
  environment?: string; baseUrl?: string;
  capabilities: string[]; assertions: string[];
  steps: PlanStep[];
  requiredCapabilities: string[];
  /** Phase 5: aggregated load profile/thresholds when platform=performance. */
  performance?: { load: LoadProfile; thresholds: PerformanceThresholds };
  provenance: PlanProvenance;
}
export interface RunnerContext {
  runId: string; environment: string; baseUrl?: string;
  /** Secret reference name -> environment variable name holding the value.
   *  Values are resolved by the adapter at run time and never logged (§12.2). */
  secretRefs?: Record<string, string>;
  inputs?: Record<string, unknown>;
  /** Phase 4: evidence fields carried into this run (setup fixtures and
   *  earlier platform segments feed later ones, e.g. web order_id -> API). */
  fields?: Record<string, string>;
  projectRoot?: string; artifactsDir?: string;
  /** Phase 5: target platform + device selection from the environment
   *  profile (ios/android; id/serial/udid/app as the platform requires). */
  platform?: Platform;
  device?: { platform?: "ios" | "android"; id?: string; serial?: string; udid?: string; app?: string };
  /** Phase 5 remote-runner basics: endpoint declared in the environment
   *  profile. Health is pingable; remote execution is Phase 6 (§16). */
  runnerEndpoint?: string;
}
/** RFC §9.5/§10: a candidate is unverified knowledge awaiting independent
 *  verification. Verify promotes UNVERIFIED -> TESTED only, never STABLE. */
export interface Candidate {
  id: string; kind?: "new" | "repair"; scenario: string;
  assertions?: string[]; recipe: Recipe; tags?: string[];
  /** Recorded exploration cost, only when an explorer actually measured it;
   *  metrics report n/a instead of inventing a number (RFC §8.4). */
  explorationTokens?: number; tokens?: number;
  verification?: {
    verifier: string; verified_at: string; run_id: string;
    evidence_index: string; gates: Record<string, boolean>;
  };
  /** Every independent-verification attempt, pass or fail, so Verification
   *  Success Rate has an honest denominator (Phase 2 metrics). */
  verification_attempts?: Array<{
    verified_at: string; run_id?: string; passed: boolean;
    evidence_index?: string; gates: Record<string, boolean>;
  }>;
  /** Set by `rift knowledge promote`; the candidate file is kept for history. */
  promoted?: { promoted_at: string; recipe_id: string; recipe_file: string };
  /** Phase 3 (RFC §11.4): repair candidates declare what they repair; G5
   *  fail-to-pass runs against this old version. Never overwrites STABLE. */
  repair_of?: {
    recipe_id: string; recipe_version: string; run_id: string;
    category: FailureCategory; failure_signature: string; step_key?: string;
  };
  /** Phase 3: human/policy review marker; repair is never auto-approved.
   *  RFC-0002 §7: explore candidates add audit fields; status transitions
   *  only via `rift explore --confirm`, bound to confirmed_content_sha256. */
  review?: {
    required: boolean; status: "pending" | "approved" | "rejected";
    suggestions?: string[]; diagnosis_rationale?: string;
    /** RFC-0002 §7.2: explore candidate rejected => non-empty reason
     *  required (schema-enforced); distinct from diagnosis_rationale. */
    rejection_reason?: string;
    reviewed_by?: string; reviewed_at?: string;
    /** Canonical content hash (RFC-0002 §7.2): excludes confirmation
     *  metadata, includes all business fields. */
    confirmed_content_sha256?: string;
    human_edits?: number;
    edit_log?: Array<{
      at: string; by: string; field: string; before?: unknown; after?: unknown;
    }>;
  };
  /** RFC-0002 §7.1: exploration provenance. Presence marks an
   *  explore-sourced candidate; kind stays new|repair. */
  exploration?: ExplorationProvenance;
}

/** RFC-0002 §3.6/§7.1: one reuse-policy decision, rejected included. */
/** Per-dimension reuse check outcome. `unchecked` means the contracts
 *  carry no declaration to verify against — never read it as verified
 *  compatibility (PR #9 hardening). */
export type ReuseCheckStatus = "verified" | "unchecked" | "incompatible";
export interface ReuseDecision {
  capability: string; recipe_version?: string;
  lifecycle?: Lifecycle; health?: Health;
  decision: "reused" | "rejected"; reason: string;
  checks?: Record<string, ReuseCheckStatus>;
}
/** RFC-0002 §7.1: trace reference, not storage. Relative paths only;
 *  knowledge must not depend on one machine's absolute paths. */
export interface TraceReference {
  storage: "local" | "ci-artifact" | "remote";
  manifest: string; manifest_sha256: string;
}
export interface ExplorationProvenance {
  exploration_id: string; explored_at: string;
  provider: string; model: string; environment: string;
  side_effect_level: "L-READ" | "L-WRITE";
  budget?: { tokens?: number; steps?: number; wall_clock_ms?: number };
  used?: { tokens?: number; steps?: number; wall_clock_ms?: number };
  reused_capabilities?: string[];
  reuse_decisions?: ReuseDecision[];
  explored_gaps?: string[];
  /** Gaps exploration explicitly completed (PR #11 hardening).
   *  explored_gaps minus completed_gaps must appear in
   *  unresolved_gaps; confirm/verify enforce this so an unfinished
   *  gap cannot be deleted into a confirmable candidate. */
  completed_gaps?: string[];
  /** RFC-0002 §3.3/§4.4: gaps exploration could not complete.
   *  Presence blocks confirm and verify until resolved. */
  unresolved_gaps?: string[];
  /** RFC-0002 §4.4: pending assertion contracts generated by
   *  exploration; installed into assertions/ only at confirm,
   *  bound by canonical-content sha256. */
  pending_assertion_contracts?: Array<{
    id: string; file: string; sha256: string;
  }>;
  trace?: TraceReference;
  evidence?: Array<{ kind: EvidenceKind; path: string; sha256: string }>;
}
/** RFC-0002 §7.2: independent confirmation artifact. Content hash proves
 *  integrity; this record proves confirmation happened via --confirm. */
export interface ConfirmationRecord {
  candidate_id: string; confirmed_content_sha256: string;
  reviewed_by: string; reviewed_at: string; tool_version: string;
}
/** RFC-0002 §6.3: structured failure knowledge. Dedup key =
 *  scenario + gap + reason; resolved, never deleted. */
export type NegativeKnowledgeReason =
  | "AMBIGUOUS_LOCATOR" | "NO_STABLE_ANCHOR" | "BUDGET_EXHAUSTED"
  | "SAFETY_BLOCKED" | "NO_STRONG_ASSERTION" | "ENV_UNAVAILABLE";
export interface NegativeKnowledge {
  id: string; scenario: string; gap: string; reason: NegativeKnowledgeReason;
  tried?: string[]; tokens_used?: number;
  first_seen_at: string; last_seen_at: string; occurrence_count: number;
  /** Required per RFC-0002 §6.3: every failure record carries its trace
   *  reference; trace body retention is independent of the record. */
  trace: TraceReference;
  status: "open" | "resolved"; resolved_by?: string; resolved_at?: string;
}
export function negativeKnowledgeDedupKey(
  n: Pick<NegativeKnowledge, "scenario" | "gap" | "reason">,
): string {
  return `${n.scenario}+${n.gap}+${n.reason}`;
}

/** Phase 4 (RFC §13.2): a versioned data-factory fixture. Creation succeeds
 *  only when the backend returns real identifiers (required_fields extracted
 *  from the create response); cleanup always runs after the scenario. */
export interface DataFixture {
  id: string; version: string; description?: string;
  kind: "data_factory";
  create: HttpStepSpec;
  /** One cleanup step, or an ordered chain: fields extracted by a step
   *  feed the next (e.g. look up a slug, then DELETE it). A failing step
   *  stops the chain and fails the run — cleanup is never silently skipped. */
  cleanup?: HttpStepSpec | HttpStepSpec[];
  /** Fields that must be extracted from the create response (real IDs). */
  required_fields: string[];
  /** Data isolation marker recorded with the run evidence (§13.2). */
  isolation?: string;
  scenarios?: string[];
}

export * from "./canonical-hash.js";
export * from "./candidate-review.js";
export * from "./css-selector.js";
export * from "./semantic-scope.js";
export * from "./session-name.js";

/** RFC-0002 §5.2: exploration is default-off. Only an explicit
 *  `exploration.allowed: true` in the environment profile allows it;
 *  a missing block/field or any non-true value means false. Runtime
 *  contract — not delegated to JSON Schema `default` annotations. */
export function isExplorationAllowed(
  env: { exploration?: { allowed?: unknown } } | undefined | null,
): boolean {
  return env?.exploration?.allowed === true;
}

/** RFC-0002 §7.2 generation-time contract: a newly generated explore
 *  candidate must start review-pending. Schema alone cannot know
 *  "newly generated" (a legitimately confirmed candidate is approved),
 *  so generation code must run this check before writing the file.
 *  Returns error strings; empty means valid. */
export function validateNewExploreCandidate(c: Candidate): string[] {
  const errors: string[] = [];
  if (!c.exploration) errors.push("exploration provenance is required");
  if (!c.review) {
    errors.push("review is required for explore candidates");
    return errors;
  }
  if (c.review.required !== true) errors.push("review.required must be true");
  if (c.review.status !== "pending") {
    errors.push("new explore candidate must start review.status=pending");
  }
  if (c.review.status === "pending") {
    if (c.review.confirmed_content_sha256 !== undefined
      || c.review.reviewed_by !== undefined
      || c.review.reviewed_at !== undefined
      || c.review.rejection_reason !== undefined
      || c.review.human_edits !== undefined
      || c.review.edit_log !== undefined) {
      errors.push("pending explore candidate must not carry confirmation or rejection metadata");
    }
  }
  if (c.review.confirmed_content_sha256 !== undefined) {
    errors.push("new explore candidate must not carry confirmed_content_sha256");
  }
  return errors;
}
