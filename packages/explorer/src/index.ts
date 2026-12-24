/**
 * RFC-0002 explore protocol interfaces (Step 1 contracts), the Step 2
 * Policy Engine (./policy.ts), and Step 3 exploration infrastructure:
 * provider adapter (./provider.ts), agent-browser session
 * (./session.ts), trace/bundle (./trace.ts), budget (./budget.ts),
 * the exploration loop driver (./loop.ts), and Step 4 candidate
 * workflow (./candidate.ts: generation, diff, confirm, verify
 * precheck). Candidates stay UNVERIFIED and review-pending until a
 * human confirms and independent verify promotes them.
 *
 * Core discipline: Explore proposes. Gates dispose. Humans confirm.
 * Regression never guesses.
 */
import type { EvidenceKind, LocatorCandidate } from "@rift/contracts";

/**
 * Web Explore MVP action whitelist (RFC-0002 §3.5, Q3 Web-only).
 * Independent of the Recipe StepActionKind contract: `http` (API/perf)
 * and any mobile kinds are deliberately NOT exposed to exploration.
 * Interaction actions mutate page state and pass Policy adjudication;
 * observation/assertion behaviors never mutate and exist so exploration
 * can wait for / check state without inventing write actions.
 */
export type ExploreInteractionKind = "open" | "click" | "fill" | "press";
export type ExploreObservationKind = "observe" | "wait_visible";
export type ExploreAssertionKind = "assert";
export type ExploreActionKind =
  | ExploreInteractionKind | ExploreObservationKind | ExploreAssertionKind;
export type ExploreActionCategory = "interaction" | "observation" | "assertion";
export const EXPLORE_ACTION_CATEGORIES: Record<ExploreActionKind, ExploreActionCategory> = {
  open: "interaction", click: "interaction", fill: "interaction", press: "interaction",
  observe: "observation", wait_visible: "observation",
  assert: "assertion",
};
export function exploreActionCategory(kind: ExploreActionKind): ExploreActionCategory {
  return EXPLORE_ACTION_CATEGORIES[kind];
}
/** Explore-side action shape; converted to a Recipe StepAction only when
 *  a candidate step is materialized (Recipe contract unchanged). */
export interface ExploreStepAction {
  kind: ExploreActionKind;
  /** open: path resolved against the environment baseUrl (allowlisted). */
  path?: string;
  /** press: key name, e.g. "Enter". Page-level only: a press carrying
   *  target locator candidates pauses fail-closed in the session
   *  (no verified target-level key operation / focus query). */
  key?: string;
}

export type SideEffectLevel = "L-READ" | "L-WRITE" | "L-DENY";
/** Policy-side classification; UNKNOWN is fail-closed (RFC-0002 §5.4). */
export type ClassifiedSideEffect = SideEffectLevel | "UNKNOWN";

export interface ExploreContext {
  explorationId: string;
  scenarioId: string;
  environment: string;
  baseUrl: string;
  /** Scenario-level authorization granted by a human before exploration. */
  scenarioAuthorization: "L-READ" | "L-WRITE";
  budget: { tokens: number; steps: number; wallClockMs: number };
}

/** Structured semantic snapshot node — role + accessible name + container
 *  hierarchy. Never coordinates or temporary refs (RFC-0002 §2/§3.5). */
export interface SemanticNode {
  role: string;
  accessibleName?: string;
  container?: string;
  children?: SemanticNode[];
}

export interface EvidenceRef {
  kind: EvidenceKind;
  /** Relative to the trace manifest directory (RFC-0002 §7.1). */
  path: string;
  sha256: string;
}

export interface Observation {
  url: string;
  snapshot: SemanticNode[];
  fields: Record<string, string>;
  screenshotRef?: EvidenceRef;
  observedAt: string;
}

export interface ExploreAction {
  intent: string;
  action: ExploreStepAction;
  target: {
    scope?: { app: string; page?: string; container?: string };
    semantic: { role: string; accessible_name?: string; purpose: string };
    locatorCandidates: LocatorCandidate[];
  };
  /** Credentials only via valueRef (secret reference), never literal. */
  input?: { valueRef?: string; literal?: string };
  /** LLM-supplied hint only. The Policy Engine classifies the actual
   *  level itself and never trusts a self-reported L-READ (§5.4). */
  expectedSideEffect: "L-READ" | "L-WRITE";
}

export interface ActionResult {
  status: "EXECUTED" | "DENIED" | "PAUSED_FOR_HUMAN" | "FAILED";
  reason?: string;
  /** count-before-act measured matches. */
  matches?: number;
  observation?: Observation;
}

export interface ExplorationTrace {
  explorationId: string;
  events: Array<{
    at: string;
    type: "action" | "policy_decision" | "observation" | "pause" | "deny"
      | "proposal_invalid";
    detail: Record<string, unknown>;
  }>;
}

/**
 * RFC-0002 §3.5: independent extension protocol. The frozen Phase 1
 * RunnerAdapter is unchanged; sessions reuse its underlying browser
 * session. performAction takes no caller-supplied policy — every action
 * is adjudicated internally by the ExplorationPolicyEngine.
 */
export interface ExplorationSession {
  start(context: ExploreContext): Promise<void>;
  observe(): Promise<Observation>;
  performAction(action: ExploreAction): Promise<ActionResult>;
  collectTrace(): Promise<ExplorationTrace>;
  close(): Promise<void>;
}

/** Dry-run planned write (RFC-0002 §3.4): declared by scenario/human
 *  pre-authorization; dry-run displays it, never generates it. Matching
 *  requires action kind equality as well as intent/target. */
/** Structured, level-aware scope (PR #9 hardening): a planned container
 *  only matches the action's container, never a same-named page/app. */
export interface ExploreScope { app?: string; page?: string; container?: string }
export interface PlannedAction {
  stepKey?: string;
  intent?: string;
  actionKind: ExploreActionKind;
  target?: { scope?: ExploreScope; accessibleName?: string; role?: string };
}

/**
 * Project-declared exploration policy rules (environment profile
 * `exploration.policy` in rift.yaml). The framework ships only generic
 * mechanism defaults (destructive/write verbs, navigation roles);
 * business vocabulary — which labels are hard-deny, which are writes,
 * which buttons/paths are positively read-only in THIS application —
 * is declared by the project, never hardcoded in framework code.
 * Absence is fail-closed: an undeclared interaction classifies
 * UNKNOWN and pauses, it is never guessed L-READ.
 */
export interface ExplorationPolicyRules {
  /** Accessible-name terms that hard-deny (in addition to generic
   *  destructive defaults). No authorization overrides these. */
  denyTerms?: string[];
  /** Terms classifying an interaction as L-WRITE (in addition to
   *  generic write verbs). Still requires scenario authorization +
   *  plannedWrites match to execute. */
  writeTerms?: string[];
  /** Terms that positively declare a target read-only. Matched only
   *  against the framework-resolved accessible name (trusted), never
   *  against LLM-supplied intent/purpose text. */
  readTerms?: string[];
  /** Resolved roles positively declared read-only for this project,
   *  beyond the generic navigation roles (link/tab). */
  readRoles?: string[];
  /** URL paths positively declared read-only for `open` (exact path
   *  or path prefix at a `/` boundary; a query string is allowed
   *  only when the declared entry carries that exact query). GET is
   *  not assumed side-effect-free. */
  readPaths?: string[];
}

/** Framework trusted state only — never LLM output (RFC-0002 §5.4). */
export interface TrustedExplorationContext {
  sessionId: string;
  currentUrl: string;
  environment: string;
  allowedOrigins: string[];
  resolvedTarget?: SemanticNode;
  scenarioAuthorization: "L-READ" | "L-WRITE";
  plannedActions: PlannedAction[];
  /** How plannedActions authorize L-WRITE actions. "strict"
   *  (default, guided): kind + intent/stepKey + target name/scope
   *  must all match the declaration the proposer was shown.
   *  "resolved-target" (unguided): the declaration is hidden from
   *  the proposer, so matching uses the framework-resolved target
   *  accessible name, role (when declared), and container (when
   *  declared; the session resolves the declared container even if
   *  the model omits scope.container). Declared app is checked when
   *  the action states it; hidden planned page ids are not compared
   *  because there is no framework-resolved page identity (strict
   *  guided mode still compares declared pages). The model cannot be
   *  required to guess hidden intent strings or absent scope values,
   *  and authorization still covers exactly the pre-declared write
   *  targets, nothing else. */
  plannedMatchMode?: "strict" | "resolved-target";
  /** Project-declared policy rules from the environment profile.
   *  Trusted configuration, never LLM output. */
  policyRules?: ExplorationPolicyRules;
  actualSideEffectLevel: ClassifiedSideEffect;
  /** RFC §5.4 UNKNOWN release: a human's classification of one specific
   *  UNKNOWN action. `actionBinding` (see humanClassificationBinding in
   *  policy.ts) ties the judgment to that exact action+target+page; a
   *  classification issued for action A never releases action B, and an
   *  unbound/mismatched classification is treated as absent. Recorded in
   *  trace by the session; can never override a detected L-DENY or
   *  modify policy rules. */
  humanClassification?: {
    level: SideEffectLevel; by: string; at: string;
    actionBinding: string;
  };
}

export type PolicyDecision =
  | { decision: "ALLOW"; authorizationId: string }
  | { decision: "DENY"; reason: string }
  | { decision: "PAUSE_FOR_HUMAN"; reason: string };

/**
 * RFC-0002 §5.4: final adjudication authority, independent of the LLM.
 * authorizationId binds action+target+environment+session and is
 * single-use. UNKNOWN always pauses; humans may classify UNKNOWN but
 * cannot modify policy rules or override L-DENY.
 */
export interface AuthorizationConsumption {
  ok: boolean;
  reason?: string;
}
/**
 * Formal adjudication + consumption contract (PR #9 hardening). A future
 * ExplorationSession uses only this interface:
 *   evaluate -> ALLOW -> consumeAuthorization -> execute
 * Consumption is single-use and bound to the full approved action;
 * closeSession drops every outstanding authorization for the session.
 */
export interface ExplorationPolicyEngine {
  evaluate(
    action: ExploreAction,
    context: TrustedExplorationContext,
  ): Promise<PolicyDecision>;
  consumeAuthorization(
    authorizationId: string,
    action: ExploreAction,
    context: TrustedExplorationContext,
  ): AuthorizationConsumption;
  closeSession(sessionId: string): void;
}

/**
 * RFC-0002 Q1 Provider Contract: explorer never depends on a concrete
 * model SDK. BYOK key arrives via secret reference only.
 */
export interface ProviderAttemptInfo {
  /** 1-based HTTP attempt number within one complete() call. */
  attempt: number;
  failed: boolean;
  usage?: ProviderUsage;
}
export interface ProviderRequest {
  system: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  /** JSON Schema for structured output, when required. */
  responseSchema?: Record<string, unknown>;
  maxTokens: number;
  timeoutMs: number;
  /** Called once per HTTP attempt, including internal retries, so
   *  budget accounting counts every attempt (PR #10). Providers that
   *  do not report attempts are accounted once by the caller.
   *  Returning false after a failed attempt forbids any further
   *  internal retry (budget exhausted): the provider must stop even
   *  if the error is retryable, and must surface the stop reason
   *  (ProviderError.retryStopReason = "budget_exhausted") so callers
   *  do not misclassify it as a generic failure (PR #10). */
  onAttempt?: (info: ProviderAttemptInfo) => boolean | void;
}
export interface ProviderUsage {
  inputTokens: number;
  outputTokens: number;
  /** True when inputTokens is a LOCAL estimate for a failed response
   *  that reported no usage (PR #10): it exists so failures cannot
   *  bypass the token budget, and is budget accounting only — never
   *  provider-reported or billing data. outputTokens stays 0 in that
   *  case; output is never invented for a failed request. Absent
   *  means provider-reported usage. */
  estimated?: boolean;
}
export type ProviderErrorKind =
  | "AUTH" | "RATE_LIMIT" | "TIMEOUT" | "INVALID_RESPONSE" | "UNAVAILABLE";
export interface ProviderResponse {
  content: string;
  structured?: unknown;
  usage: ProviderUsage;
  provider: string;
  model: string;
  finishReason: "stop" | "max_tokens" | "error";
}
export interface LlmProvider {
  readonly providerId: string;
  readonly modelId: string;
  complete(request: ProviderRequest): Promise<ProviderResponse>;
}

export * from "./redact.js";
export * from "./policy.js";
export * from "./provider.js";
export * from "./budget.js";
export * from "./trace.js";
export * from "./session.js";
export * from "./loop.js";
export * from "./candidate.js";
