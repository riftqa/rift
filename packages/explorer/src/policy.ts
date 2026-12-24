/**
 * RFC-0002 §5.4 Step 2: Exploration Policy Engine implementation.
 * Pure logic — no browser, no LLM. The engine classifies side effects
 * itself from structured target/action/environment signals;
 * `expectedSideEffect`, intent and purpose prose are untrusted LLM
 * output and never decide the level. Business vocabulary is
 * project-declared (exploration.policy); L-READ requires a positive
 * determination, everything else interacting classifies UNKNOWN and
 * pauses fail-closed.
 */
import { createHash, randomUUID } from "node:crypto";
import type {
  ClassifiedSideEffect, ExploreAction, ExplorationPolicyEngine,
  ExploreScope, PolicyDecision, SideEffectLevel, TrustedExplorationContext,
} from "./index.js";

/**
 * Generic mechanism defaults ONLY. Business vocabulary (payment,
 * refund, ordering, account-cancellation labels, ...) is declared by
 * the project in the environment profile (`exploration.policy`, see
 * ExplorationPolicyRules) — framework code carries no business rules.
 * Undeclared business actions classify UNKNOWN and pause fail-closed;
 * they are never guessed L-READ.
 *
 * Matching is whole-word/phrase for Latin terms: "view" does not
 * match inside "review", "back" does not match "feedback"/"backup".
 * CJK terms match as declared phrases. Only target identity (claimed
 * and framework-resolved accessible name, open path) is matched, never
 * free-form intent/purpose prose: denying on prose either lets a
 * model's safety restatement ("never click 真实支付") hard-deny benign
 * actions, or requires trusting/negation-parsing untrusted wording.
 * Targets without a positive read determination stay UNKNOWN and pause.
 */
const GENERIC_DENY_TERMS = [
  "delete", "permanently delete", "permanently remove", "erase all",
  "删除", "永久删除", "清空",
];
const GENERIC_WRITE_TERMS = [
  "submit", "save", "create", "update", "edit", "add", "remove",
  "post", "send", "upload", "publish",
  "提交", "保存", "创建", "新增", "添加", "修改", "编辑", "发送",
  "发布", "上传",
];
/** Roles whose activation is navigation by ARIA semantics. Positive
 *  L-READ determination only — a button is never read by label
 *  heuristics; projects declare read-only buttons via readTerms. */
const NAVIGATION_READ_ROLES = ["link", "tab"];
/** Ambiguous confirmations: cannot reliably classify (RFC §5.4). */
const AMBIGUOUS_SIGNALS = [
  "确认", "确定", "继续", "下一步", "confirm", "continue", "next", "ok",
];

/** Structured target identity only. Free-form model prose (intent,
 *  purpose) is deliberately excluded: it can neither manufacture an
 *  L-READ nor hard-deny a benign target by mentioning a deny term. */
function targetSignalText(action: ExploreAction, ctx: TrustedExplorationContext): string {
  return [
    action.target.semantic.accessible_name ?? "",
    ctx.resolvedTarget?.accessibleName ?? "",
    action.action.path ?? "",
  ].join(" ").toLowerCase();
}
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/** Whole-word/phrase match for Latin terms (boundaries are
 *  non-alphanumeric, so "view" matches "order.view_detail" but not
 *  "review"); CJK terms match as exact declared phrases. */
function termMatches(text: string, term: string): boolean {
  const t = term.trim().toLowerCase();
  if (!t) return false;
  if ([...t].some((ch) => (ch.codePointAt(0) ?? 0) > 0x7f)) {
    return text.includes(t);
  }
  const pattern = escapeRegExp(t).replace(/\s+/g, "\\s+");
  return new RegExp(`(?<![a-z0-9])${pattern}(?![a-z0-9])`).test(text);
}
function hasSignal(text: string, signals: string[]): string | undefined {
  return signals.find((s) => termMatches(text, s));
}
/** Project-declared read-only path for `open`: exact path or prefix
 *  at a `/` boundary. `/` itself matches only the root path — it is
 *  never a wildcard prefix for every path. A query string needs an
 *  exact declared entry carrying it — GET with parameters is not
 *  assumed side-effect-free. */
function declaredReadPath(
  action: ExploreAction, ctx: TrustedExplorationContext,
): string | undefined {
  const declared = ctx.policyRules?.readPaths ?? [];
  if (declared.length === 0 || !action.action.path) return undefined;
  let url: URL;
  try { url = new URL(action.action.path, ctx.currentUrl); }
  catch { return undefined; }
  return declared.find((entry) => {
    const [path, query] = entry.split("?", 2);
    if (!path) return false;
    let pathOk = url.pathname === path;
    if (!pathOk && path !== "/") {
      pathOk = url.pathname.startsWith(path.endsWith("/") ? path : `${path}/`);
    }
    if (!pathOk) return false;
    return query !== undefined
      ? url.search === `?${query}`
      : url.search === "";
  });
}

/**
 * Engine-side classification from trusted signals only. Order matters:
 * deny > write > positive-read > ambiguous > unknown. L-READ is a
 * positive determination only: observation/assertion kinds,
 * navigation keys, a framework-resolved navigation/project-declared
 * read role, a project-declared read term matching the resolved
 * accessible name, or a project-declared read path for `open`.
 * Everything else interacting is UNKNOWN (fail-closed), never
 * guessed L-READ from label substrings. Free-form model prose
 * (intent/purpose) is never a signal; only claimed/resolved target
 * identity, open path and declared rules classify the action.
 */
export function classifySideEffect(
  action: ExploreAction,
  ctx: TrustedExplorationContext,
): { level: ClassifiedSideEffect; signal: string } {
  const kind = action.action.kind;
  if (kind === "observe" || kind === "wait_visible" || kind === "assert") {
    return { level: "L-READ", signal: `${kind} is observation/assertion` };
  }
  const rules = ctx.policyRules ?? {};
  const text = targetSignalText(action, ctx);
  const deny = hasSignal(text, [...GENERIC_DENY_TERMS, ...(rules.denyTerms ?? [])]);
  if (deny) return { level: "L-DENY", signal: `deny signal "${deny}"` };
  if (kind === "fill") return { level: "L-WRITE", signal: "fill mutates form state" };
  if (kind === "press") {
    const key = (action.action.key ?? "").toLowerCase();
    if (["escape", "tab", "arrowdown", "arrowup", "arrowleft", "arrowright"].includes(key)) {
      return { level: "L-READ", signal: `press ${key} is navigation` };
    }
    return { level: "UNKNOWN", signal: `press ${key || "(no key)"} may submit` };
  }
  const write = hasSignal(text, [...GENERIC_WRITE_TERMS, ...(rules.writeTerms ?? [])]);
  if (write) return { level: "L-WRITE", signal: `write signal "${write}"` };
  if (kind === "open") {
    const readPath = declaredReadPath(action, ctx);
    if (readPath) {
      return { level: "L-READ", signal: `project-declared read path "${readPath}"` };
    }
    return {
      level: "UNKNOWN",
      signal: "open is not assumed read-only (GET may have side effects); "
        + "declare exploration.policy.read_paths to allow",
    };
  }
  // Positive read determination from the framework-resolved target
  // only. The LLM-claimed role/name and its intent/purpose prose are
  // untrusted and can never manufacture an L-READ.
  const resolved = ctx.resolvedTarget;
  if (resolved) {
    const role = resolved.role.toLowerCase();
    const readRoles = [
      ...NAVIGATION_READ_ROLES,
      ...(rules.readRoles ?? []).map((r) => r.toLowerCase()),
    ];
    if (readRoles.includes(role)) {
      return { level: "L-READ", signal: `resolved role "${role}" is navigation/read` };
    }
    const name = (resolved.accessibleName ?? "").toLowerCase();
    const readTerm = name
      ? hasSignal(name, rules.readTerms ?? []) : undefined;
    if (readTerm) {
      return {
        level: "L-READ",
        signal: `project-declared read term "${readTerm}" on resolved target`,
      };
    }
  }
  const ambiguous = hasSignal(text, AMBIGUOUS_SIGNALS);
  return {
    level: "UNKNOWN",
    signal: ambiguous
      ? `ambiguous signal "${ambiguous}" cannot be reliably classified`
      : "no positive read determination and no write/deny signal",
  };
}

/** Most severe of engine classification and framework-trusted level.
 *  DENY wins; a known WRITE beats UNKNOWN; UNKNOWN beats READ. */
function effectiveLevel(
  engine: ClassifiedSideEffect,
  trusted: ClassifiedSideEffect,
  human?: SideEffectLevel,
): ClassifiedSideEffect {
  if (engine === "L-DENY" || trusted === "L-DENY" || human === "L-DENY") return "L-DENY";
  if (engine === "L-WRITE" || trusted === "L-WRITE") return "L-WRITE";
  if (engine === "UNKNOWN" || trusted === "UNKNOWN") {
    // Human classification resolves UNKNOWN (RFC §5.4 release boundary);
    // it can never override a DENY detected above.
    if (human) return human;
    return "UNKNOWN";
  }
  return "L-READ";
}

function originOf(url: string): string | undefined {
  try { return new URL(url).origin; } catch { return undefined; }
}

function scopeMatches(
  action: ExploreAction,
  plannedScope: ExploreScope | undefined,
  resolvedContainer: string | undefined,
  comparePage: boolean,
): boolean {
  if (!plannedScope) return true;
  // app is model-visible business context, so compare it when declared.
  // page is compared only in strict guided mode: in unguided
  // resolved-target mode the planned page id is hidden and there is no
  // framework-resolved page identity, so the model's observed page
  // label must not be treated as an authorization mismatch. A declared
  // container must match the framework-resolved container, never the
  // model's claim alone.
  if (plannedScope.app !== undefined
    && action.target.scope?.app !== plannedScope.app) return false;
  if (comparePage && plannedScope.page !== undefined
    && action.target.scope?.page !== undefined
    && action.target.scope.page !== plannedScope.page) return false;
  if (plannedScope.container !== undefined
    && resolvedContainer !== plannedScope.container) return false;
  return true;
}

function plannedMatch(action: ExploreAction, ctx: TrustedExplorationContext): boolean {
  return ctx.plannedActions.some((planned) => {
    if (planned.actionKind !== action.action.kind) return false;
    if (ctx.plannedMatchMode === "resolved-target") {
      // Unguided: planned writes were never shown to the proposer.
      // Authorize only the exact pre-declared targets: the
      // framework-resolved accessible name, role when declared, and
      // container when declared. The session resolves a declared
      // container even when the model omits scope.container, so a
      // same-named target in another container cannot match. Hidden
      // planned page ids are not compared (no framework-resolved page
      // identity); app is checked when stated. An unresolved target
      // never matches.
      const target = planned.target;
      const resolved = ctx.resolvedTarget;
      if (!target || target.accessibleName === undefined || !resolved) {
        return false;
      }
      if (resolved.accessibleName !== target.accessibleName) return false;
      if (target.role !== undefined
        && resolved.role.toLowerCase() !== target.role.toLowerCase()) {
        return false;
      }
      return scopeMatches(action, target.scope, resolved.container, false);
    }
    const intentMatch = planned.intent !== undefined
      ? planned.intent === action.intent
      : planned.stepKey !== undefined && planned.stepKey === action.intent;
    if (!intentMatch) return false;
    // A write authorization must name a concrete target. An intent-only
    // planned action is not a wildcard; otherwise an action at another
    // target could consume the same authorization.
    if (!planned.target) return false;
    // Authoritative identity is the framework-resolved target, never the
    // LLM-claimed semantic description (PR #9 audit): claimed values are
    // only a fallback when the framework has not resolved a node yet,
    // and evaluate() pauses outright when claimed != resolved.
    const name = ctx.resolvedTarget?.accessibleName
      ?? action.target.semantic.accessible_name;
    if (planned.target.accessibleName !== undefined
      && planned.target.accessibleName !== name) return false;
    if (planned.target.role !== undefined) {
      const role = ctx.resolvedTarget?.role ?? action.target.semantic.role;
      if (planned.target.role.toLowerCase() !== role.toLowerCase()) return false;
    }
    return scopeMatches(
      action, planned.target.scope,
      ctx.resolvedTarget?.container ?? action.target.scope?.container, true);
  });
}


/**
 * Claimed-vs-resolved target consistency (PR #9 audit): when the
 * framework has resolved the actual node, the LLM-claimed semantic
 * description must agree with it on every field both sides declare —
 * role, accessible name, container — and role_name locator candidates
 * must name the resolved node. Any disagreement pauses for a human
 * before classification/authorization matching: the executor acts on
 * the resolved node, so authorizing the claimed description would
 * authorize a different element than the one that gets clicked.
 */
export function claimedTargetMismatch(
  action: ExploreAction,
  ctx: TrustedExplorationContext,
): string | undefined {
  const resolved = ctx.resolvedTarget;
  if (!resolved) return undefined;
  const claimed = action.target.semantic;
  if (claimed.role && resolved.role && claimed.role !== resolved.role) {
    return `role claimed=${claimed.role} resolved=${resolved.role}`;
  }
  if (claimed.accessible_name && resolved.accessibleName
    && claimed.accessible_name !== resolved.accessibleName) {
    return `accessible_name claimed=${claimed.accessible_name} resolved=${resolved.accessibleName}`;
  }
  const claimedContainer = action.target.scope?.container;
  if (claimedContainer && resolved.container
    && claimedContainer !== resolved.container) {
    return `container claimed=${claimedContainer} resolved=${resolved.container}`;
  }
  for (const candidate of action.target.locatorCandidates) {
    if (candidate.strategy !== "role_name") continue;
    if (candidate.name && resolved.accessibleName
      && candidate.name !== resolved.accessibleName) {
      return `locator role_name name=${candidate.name} resolved=${resolved.accessibleName}`;
    }
    if (candidate.role && resolved.role && candidate.role !== resolved.role) {
      return `locator role_name role=${candidate.role} resolved=${resolved.role}`;
    }
  }
  return undefined;
}

/** Stable serialization: object key order never affects the hash. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

/**
 * Normalized URL for binding: scheme/host canonicalized by URL,
 * default port dropped, query parameters sorted, fragment dropped
 * (fragments never reach the server and do not change page identity
 * for policy purposes). Unparseable values bind verbatim.
 */
function normalizeUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = "";
    url.searchParams.sort();
    return url.toString();
  } catch { return raw; }
}
function normalizeOrigins(origins: string[]): string[] {
  return [...new Set(origins.map((o) => originOf(o) ?? o))].sort();
}

/**
 * Action binding for a human UNKNOWN classification (PR #9 audit):
 * stable hash over the exact action, its claimed+resolved target, the
 * normalized page URL, environment and session — excluding the
 * classification itself. The session computes this when the human
 * judges a paused action; evaluate() only honors a classification
 * whose binding matches the action being adjudicated, so one judgment
 * can never be replayed onto a different UNKNOWN action/target/page.
 * No secret plaintext: input contributes only valueRef + literal digest.
 */
export function humanClassificationBinding(
  action: ExploreAction,
  ctx: TrustedExplorationContext,
): string {
  const binding = {
    kind: action.action.kind,
    path: action.action.path ?? null,
    key: action.action.key ?? null,
    input: {
      valueRef: action.input?.valueRef ?? null,
      literalDigest: action.input?.literal !== undefined
        ? createHash("sha256").update(action.input.literal).digest("hex")
        : null,
    },
    intent: action.intent,
    target: {
      role: action.target.semantic.role,
      accessibleName: action.target.semantic.accessible_name ?? null,
      purpose: action.target.semantic.purpose,
      scope: {
        app: action.target.scope?.app ?? null,
        page: action.target.scope?.page ?? null,
        container: action.target.scope?.container ?? null,
      },
      locatorCandidates: action.target.locatorCandidates,
      resolvedTarget: ctx.resolvedTarget
        ? {
            role: ctx.resolvedTarget.role,
            accessibleName: ctx.resolvedTarget.accessibleName ?? null,
            container: ctx.resolvedTarget.container ?? null,
          }
        : null,
    },
    currentUrl: normalizeUrl(ctx.currentUrl),
    policyRules: ctx.policyRules ?? null,
    environment: ctx.environment,
    sessionId: ctx.sessionId,
  };
  return createHash("sha256").update(stableStringify(binding)).digest("hex");
}

/**
 * Full-action + trusted-context authorization binding (PR #9 final
 * review): action parameters, locator candidates / resolved target,
 * structured target, and the issuance-time trusted context —
 * normalized currentUrl, allowedOrigins, actualSideEffectLevel,
 * scenarioAuthorization, plannedActions, humanClassification,
 * environment, session. Consumption re-hashes the presented context;
 * any key security-context change mismatches and the executor must
 * re-evaluate instead of consuming the old authorization. Secrets
 * never enter the binding in plaintext — only the valueRef name, and
 * a digest if a non-secret literal is present.
 */
function bindingHash(action: ExploreAction, ctx: TrustedExplorationContext): string {
  const binding = {
    kind: action.action.kind,
    path: action.action.path ?? null,
    key: action.action.key ?? null,
    input: {
      valueRef: action.input?.valueRef ?? null,
      literalDigest: action.input?.literal !== undefined
        ? createHash("sha256").update(action.input.literal).digest("hex")
        : null,
    },
    intent: action.intent,
    target: {
      role: action.target.semantic.role,
      accessibleName: action.target.semantic.accessible_name
        ?? ctx.resolvedTarget?.accessibleName ?? null,
      purpose: action.target.semantic.purpose,
      scope: {
        app: action.target.scope?.app ?? null,
        page: action.target.scope?.page ?? null,
        container: action.target.scope?.container
          ?? ctx.resolvedTarget?.container ?? null,
      },
      // Unique resolved-target identity: candidate list (rank order
      // preserved) plus the framework-resolved node, when present.
      locatorCandidates: action.target.locatorCandidates,
      resolvedTarget: ctx.resolvedTarget
        ? {
            role: ctx.resolvedTarget.role,
            accessibleName: ctx.resolvedTarget.accessibleName ?? null,
            container: ctx.resolvedTarget.container ?? null,
          }
        : null,
    },
    context: {
      currentUrl: normalizeUrl(ctx.currentUrl),
      allowedOrigins: normalizeOrigins(ctx.allowedOrigins),
      actualSideEffectLevel: ctx.actualSideEffectLevel,
      scenarioAuthorization: ctx.scenarioAuthorization,
      plannedActions: ctx.plannedActions,
      plannedMatchMode: ctx.plannedMatchMode ?? "strict",
      policyRules: ctx.policyRules ?? null,
      humanClassification: ctx.humanClassification ?? null,
    },
    environment: ctx.environment,
    sessionId: ctx.sessionId,
  };
  return createHash("sha256").update(stableStringify(binding)).digest("hex");
}

interface AuthorizationRecord {
  binding: string; consumed: boolean;
  sessionId: string; expiresAt: number;
}
export interface PolicyEngineOptions {
  /** Authorization TTL; default 5 minutes. */
  authorizationTtlMs?: number;
  /** Hard cap on stored records (incl. consumed tombstones). */
  maxAuthorizations?: number;
  /** Clock injection for tests. */
  now?: () => number;
}

export class DefaultExplorationPolicyEngine implements ExplorationPolicyEngine {
  private readonly authorizations = new Map<string, AuthorizationRecord>();
  private readonly ttlMs: number;
  private readonly maxAuthorizations: number;
  private readonly now: () => number;
  constructor(options: PolicyEngineOptions = {}) {
    this.ttlMs = options.authorizationTtlMs ?? 5 * 60_000;
    this.maxAuthorizations = options.maxAuthorizations ?? 1000;
    this.now = options.now ?? Date.now;
  }
  /** Drop expired records so the map stays bounded in long runs. */
  private purgeExpired(): void {
    const now = this.now();
    for (const [id, record] of this.authorizations) {
      if (record.expiresAt <= now) this.authorizations.delete(id);
    }
  }
  closeSession(sessionId: string): void {
    for (const [id, record] of this.authorizations) {
      if (record.sessionId === sessionId) this.authorizations.delete(id);
    }
  }

  async evaluate(
    action: ExploreAction,
    ctx: TrustedExplorationContext,
  ): Promise<PolicyDecision> {
    // Environment / origin re-validation (RFC §5.4): cross-origin or
    // out-of-allowlist state pauses for a human, never silently proceeds.
    this.purgeExpired();
    // open requires a valid path (PR #9 final review): missing/empty/
    // whitespace is denied outright — a missing path must never skip
    // URL scheme/origin validation by falling through.
    if (action.action.kind === "open"
      && (action.action.path === undefined || action.action.path.trim() === "")) {
      return {
        decision: "DENY",
        reason: "open action requires a non-empty path",
      };
    }
    const currentOrigin = originOf(ctx.currentUrl);
    if (!currentOrigin || currentOrigin === "null" || !/^https?:\/\//i.test(ctx.currentUrl)
      || ctx.allowedOrigins.length === 0
      || !ctx.allowedOrigins.includes(currentOrigin)) {
      return {
        decision: "PAUSE_FOR_HUMAN",
        reason: `current origin ${currentOrigin ?? ctx.currentUrl} is not in the environment allowlist [${ctx.allowedOrigins.join(", ")}]`,
      };
    }
    if (action.action.kind === "open") {
      // Resolve every open path (relative, absolute, protocol-relative)
      // to a full URL against the trusted current URL, then check scheme
      // and origin. javascript:/data:/etc. are hard-denied; cross-origin
      // pauses. Redirects re-enter evaluate() with the new currentUrl,
      // so post-redirect origins are re-validated the same way.
      let resolved: URL | undefined;
      try { resolved = new URL(action.action.path as string, ctx.currentUrl); }
      catch { resolved = undefined; }
      if (!resolved) {
        return {
          decision: "DENY",
          reason: `open path ${JSON.stringify(action.action.path)} is not a resolvable URL`,
        };
      }
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
        return {
          decision: "DENY",
          reason: `open scheme ${resolved.protocol} is not allowed (http/https only)`,
        };
      }
      if (!ctx.allowedOrigins.includes(resolved.origin)) {
        return {
          decision: "PAUSE_FOR_HUMAN",
          reason: `open target origin ${resolved.origin} is outside the allowlist (cross-origin exploration is intercepted)`,
        };
      }
    }

    const mismatch = claimedTargetMismatch(action, ctx);
    if (mismatch) {
      return {
        decision: "PAUSE_FOR_HUMAN",
        reason: `claimed target inconsistent with framework-resolved target (${mismatch}); authorization matching uses the resolved node, re-observe/re-plan required`,
      };
    }
    // A human classification only counts for the exact action it was
    // issued for; mismatched/unbound judgments are treated as absent.
    const human = ctx.humanClassification
      && ctx.humanClassification.actionBinding
        === humanClassificationBinding(action, ctx)
      ? ctx.humanClassification.level
      : undefined;
    const classified = classifySideEffect(action, ctx);
    let level = effectiveLevel(
      classified.level, ctx.actualSideEffectLevel, human);
    // A target that exactly matches a human pre-declared planned
    // write is a trusted L-WRITE signal (guided and unguided) —
    // classification must not depend on the model's wording (e.g.
    // 确认退款 is ambiguous without a 提交 in the purpose). This only
    // raises UNKNOWN to L-WRITE (still gated by scenario
    // authorization + planned match below); L-DENY above still wins.
    if (level === "UNKNOWN" && plannedMatch(action, ctx)) {
      level = "L-WRITE";
    }
    // A pre-declared planned write never rides the L-READ allow path:
    // if this action matches the plannedWrites declaration it is a
    // write for authorization purposes however it classified (e.g. a
    // navigation role or a project read term also matches), so
    // scenario write authorization is always checked.
    if (level === "L-READ" && plannedMatch(action, ctx)) {
      level = "L-WRITE";
    }

    if (level === "L-DENY") {
      return {
        decision: "DENY",
        reason: `L-DENY hard deny (${classified.signal}); no authorization channel, --allow-writes cannot override`,
      };
    }
    if (level === "UNKNOWN") {
      return {
        decision: "PAUSE_FOR_HUMAN",
        reason: `side-effect classification UNKNOWN (${classified.signal}); fail-closed pause, never guessed L-READ`,
      };
    }
    if (level === "L-WRITE") {
      if (ctx.scenarioAuthorization !== "L-WRITE") {
        return {
          decision: "PAUSE_FOR_HUMAN",
          reason: "L-WRITE action without scenario-level write authorization",
        };
      }
      if (!plannedMatch(action, ctx)) {
        return {
          decision: "PAUSE_FOR_HUMAN",
          reason: "L-WRITE action is outside the plannedWrites authorization list",
        };
      }
    }
    const authorizationId = randomUUID();
    this.authorizations.set(authorizationId, {
      binding: bindingHash(action, ctx), consumed: false,
      sessionId: ctx.sessionId, expiresAt: this.now() + this.ttlMs,
    });
    while (this.authorizations.size > this.maxAuthorizations) {
      const oldest = this.authorizations.keys().next().value as string;
      this.authorizations.delete(oldest);
    }
    return { decision: "ALLOW", authorizationId };
  }

  /**
   * Executor-side single-use consumption (RFC §5.4): the authorization
   * binds the full action plus issuance-time trusted context; reuse,
   * or any change to action/target/context/environment/session, is
   * rejected (and burns the token) — re-evaluate for a fresh grant.
   */
  consumeAuthorization(
    authorizationId: string,
    action: ExploreAction,
    ctx: TrustedExplorationContext,
  ): { ok: boolean; reason?: string } {
    this.purgeExpired();
    const record = this.authorizations.get(authorizationId);
    if (!record) return { ok: false, reason: "unknown or expired authorizationId" };
    if (record.consumed) {
      return { ok: false, reason: "authorizationId already consumed (single-use)" };
    }
    record.consumed = true;
    if (record.binding !== bindingHash(action, ctx)) {
      return {
        ok: false,
        reason: "authorizationId binding mismatch (action/target/trusted-context/environment/session differs from issuance; re-evaluate required)",
      };
    }
    return { ok: true };
  }
}
