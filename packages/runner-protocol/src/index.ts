import type {
  EvidenceReference, ExecutionPlan, RunnerContext,
} from "@rift/contracts";

export interface AdapterCapabilities {
  semantic_locator: boolean; screenshot: boolean; trace: boolean;
  network_capture: boolean; video_recording: boolean; parallel_execution: boolean;
  [key: string]: boolean;
}
export interface HealthcheckResult { ok: boolean; message?: string; }
export interface RunnerError { code: string; message: string; }
export interface StepResult {
  step_key: string; status: "PASSED" | "FAILED" | "SKIPPED" | "ERROR";
  durationMs: number; error?: RunnerError; evidence: EvidenceReference[];
  /** Locator actually used and its match count in scope (G1 evidence, §10.2). */
  locator?: { strategy: string; matches: number; globalMatches?: number; container?: string };
  /** Evidence fields extracted by this step (e.g. order_id), §7. */
  fields?: Record<string, string>;
  url?: string;
}
export interface RunnerResult {
  runId: string; status: "PASSED" | "FAILED" | "CANCELLED" | "ERROR";
  startedAt: string; finishedAt: string; steps: StepResult[];
  evidence: EvidenceReference[]; error?: RunnerError;
  /** All extracted evidence fields + final URL, for the Assertion Engine. */
  fields?: Record<string, string>; url?: string;
}
/** RFC §6.2 standard adapter lifecycle. */
export interface RunnerAdapter {
  initialize(context: RunnerContext): Promise<void>;
  healthcheck(): Promise<HealthcheckResult>;
  getCapabilities(): Promise<AdapterCapabilities>;
  execute(plan: ExecutionPlan, context: RunnerContext): Promise<RunnerResult>;
  collectEvidence(runId: string): Promise<EvidenceReference[]>;
  cancel(runId: string): Promise<void>;
  cleanup(context: RunnerContext): Promise<void>;
}
/** RFC §6.3: fail before execution if the plan needs unsupported capabilities. */
export function missingCapabilities(
  required: string[], declared: AdapterCapabilities,
): string[] {
  return required.filter((cap) => declared[cap] !== true);
}
export function assertCapabilities(required: string[], declared: AdapterCapabilities): void {
  const missing = missingCapabilities(required, declared);
  if (missing.length > 0) {
    throw new Error(`Adapter missing required capabilities: ${missing.join(", ")}`);
  }
}

/** Phase 6 (RFC §16) remote runner: only a compiled ExecutionPlan crosses
 *  the wire — never recipes, prompts, or arbitrary commands. The plan is
 *  re-validated server-side against the §12.1 action allowlist before any
 *  execution. The bearer token is a secret value the caller resolved from
 *  the environment's `tokenSecret` reference (§12.2); it travels only in
 *  the Authorization header and is never logged or echoed in errors. */
export interface RemoteExecuteRequest {
  plan: ExecutionPlan; environment: string; runId: string;
  assertionIds: string[]; fields?: Record<string, string>;
}
export interface RemoteAssertionResult {
  id: string; kind: string; status: string; message: string;
  missingEvidence?: string[];
}
export interface RemoteExecuteResponse {
  runId: string; passed: boolean; result: RunnerResult;
  assertions: RemoteAssertionResult[]; evidenceIndex: string;
}

const REMOTE_PLATFORMS = new Set(["web", "ios", "android", "api", "performance"]);
const REMOTE_ACTION_KINDS = new Set(
  ["open", "click", "fill", "press", "wait_visible", "assert", "http"]);
const REMOTE_LOCATOR_STRATEGIES = new Set(
  ["role_name", "test_id", "scope_semantic", "adapter_native"]);
/** RFC §12.1: no arbitrary system command execution, under any key name. */
const FORBIDDEN_ACTION_KEYS = new Set(["shell", "command", "exec", "script"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findForbiddenKeys(
  value: unknown, path: string, problems: string[], seen: WeakSet<object>,
): void {
  if (typeof value !== "object" || value === null || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((item, i) => {
      findForbiddenKeys(item, `${path}[${i}]`, problems, seen);
    });
    return;
  }
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_ACTION_KEYS.has(key.toLowerCase())) {
      problems.push(`${path}.${key}: arbitrary shell execution is forbidden (RFC §12.1)`);
    }
    findForbiddenKeys(nested, `${path}.${key}`, problems, seen);
  }
}

/** RFC §12.1/§16: compiled-plan allowlist check for remote execution. Only
 *  plans the compiler could have produced pass: known platforms, known
 *  action kinds, known locator strategies, and no shell/command/exec/script
 *  key at step level or anywhere nested inside the action. Collects every
 *  problem instead of failing on the first, so a rejected plan is debuggable
 *  from the response alone. */
export function validateRemotePlan(
  plan: unknown,
  opts?: { allowedHttpOrigins?: string[] },
): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  if (!isRecord(plan)) return { ok: false, problems: ["plan must be an object"] };
  if (typeof plan.scenarioId !== "string") {
    problems.push("plan.scenarioId must be a string");
  }
  if (plan.baseUrl !== undefined) {
    if (typeof plan.baseUrl !== "string") {
      problems.push("plan.baseUrl must be a string");
    } else if (opts?.allowedHttpOrigins?.length) {
      try {
        const origin = new URL(plan.baseUrl).origin;
        if (!opts.allowedHttpOrigins.includes(origin)) {
          problems.push(`plan.baseUrl origin "${origin}" is not allowed`);
        }
      } catch {
        problems.push("plan.baseUrl must be a valid absolute URL");
      }
    }
  }
  if (!Array.isArray(plan.steps) || plan.steps.length === 0) {
    problems.push("plan.steps must be a non-empty array");
    return { ok: false, problems };
  }
  plan.steps.forEach((step, i) => {
    const at = `plan.steps[${i}]`;
    if (!isRecord(step)) {
      problems.push(`${at} must be an object`);
      return;
    }
    if (typeof step.step_key !== "string") {
      problems.push(`${at}.step_key must be a string`);
    }
    if (typeof step.platform !== "string" || !REMOTE_PLATFORMS.has(step.platform)) {
      problems.push(
        `${at}.platform must be one of ${[...REMOTE_PLATFORMS].join("/")}`
        + ` (got ${JSON.stringify(step.platform)})`);
    }
    for (const key of Object.keys(step)) {
      if (FORBIDDEN_ACTION_KEYS.has(key.toLowerCase())) {
        problems.push(`${at}.${key}: arbitrary shell execution is forbidden (RFC §12.1)`);
      }
    }
    if (!isRecord(step.action)) {
      problems.push(`${at}.action must be an object`);
    } else {
      if (typeof step.action.kind !== "string"
        || !REMOTE_ACTION_KINDS.has(step.action.kind)) {
        problems.push(
          `${at}.action.kind must be one of ${[...REMOTE_ACTION_KINDS].join("/")}`
          + ` (got ${JSON.stringify(step.action.kind)})`);
      }
      if (isRecord(step.action.http)) {
        const http = step.action.http;
        const absoluteUrl = typeof http.url === "string" ? http.url : undefined;
        const path = typeof http.path === "string" ? http.path : undefined;
        if (path && (
          path.startsWith("//")
          || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(path)
        )) {
          problems.push(
            `${at}.action.http.path must be relative to the configured base URL`);
        }
        if (absoluteUrl) {
          if (absoluteUrl.includes("{{")) {
            problems.push(`${at}.action.http.url cannot contain templates for remote allowlist validation`);
          } else if (opts?.allowedHttpOrigins?.length) {
            try {
              const origin = new URL(absoluteUrl).origin;
              if (!opts.allowedHttpOrigins.includes(origin)) {
                problems.push(`${at}.action.http.url origin "${origin}" is not allowed`);
              }
            } catch {
              problems.push(`${at}.action.http.url must be a valid absolute URL`);
            }
          }
        }
      }
      findForbiddenKeys(step.action, `${at}.action`, problems, new WeakSet());
    }
    if (step.locator_candidates !== undefined) {
      if (!Array.isArray(step.locator_candidates)) {
        problems.push(`${at}.locator_candidates must be an array`);
      } else {
        step.locator_candidates.forEach((candidate, j) => {
          const strategy = isRecord(candidate) ? candidate.strategy : undefined;
          if (typeof strategy !== "string"
            || !REMOTE_LOCATOR_STRATEGIES.has(strategy)) {
            problems.push(
              `${at}.locator_candidates[${j}].strategy must be one of `
              + `${[...REMOTE_LOCATOR_STRATEGIES].join("/")}`
              + ` (got ${JSON.stringify(strategy)})`);
          }
        });
      }
    }
  });
  return { ok: problems.length === 0, problems };
}

const MAX_ERROR_EXCERPT = 500;

function joinEndpoint(endpoint: string, path: string): string {
  return `${endpoint.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

/** §12.2: a server echoing the token back must not leak it into errors. */
function redact(text: string, token?: string): string {
  return token ? text.split(token).join("[redacted]") : text;
}

function authHeaders(token?: string): Record<string, string> {
  return token ? { authorization: `Bearer ${token}` } : {};
}

/** POST a compiled plan to a remote runner (RFC §16 Phase 6). Throws on
 *  non-2xx (status + truncated, token-redacted body excerpt), on timeout
 *  (AbortSignal.timeout, default 120s), and on a malformed response. */
export async function executeRemotePlan(
  endpoint: string, request: RemoteExecuteRequest,
  opts?: { token?: string; timeoutMs?: number; executePath?: string },
): Promise<RemoteExecuteResponse> {
  const url = joinEndpoint(endpoint, opts?.executePath ?? "/execute");
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json", accept: "application/json",
      ...authHeaders(opts?.token),
    },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(opts?.timeoutMs ?? 120_000),
  });
  const text = await response.text();
  if (!response.ok) {
    const excerpt = redact(text, opts?.token).slice(0, MAX_ERROR_EXCERPT);
    throw new Error(
      `remote runner execute failed: HTTP ${response.status}`
      + (excerpt ? `: ${excerpt}` : ""));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(
      `remote runner execute failed: HTTP ${response.status} with non-JSON body: `
      + redact(text, opts?.token).slice(0, MAX_ERROR_EXCERPT));
  }
  const problems: string[] = [];
  if (!isRecord(parsed)) {
    problems.push("response must be an object");
  } else {
    if (typeof parsed.runId !== "string") problems.push("response.runId must be a string");
    if (typeof parsed.passed !== "boolean") problems.push("response.passed must be a boolean");
    if (!isRecord(parsed.result)) problems.push("response.result must be an object");
    if (!Array.isArray(parsed.assertions)) problems.push("response.assertions must be an array");
    if (typeof parsed.evidenceIndex !== "string") {
      problems.push("response.evidenceIndex must be a string");
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `remote runner execute failed: malformed response (${problems.join("; ")})`);
  }
  return parsed as RemoteExecuteResponse;
}

/** Ping a remote runner's health path (default /health, 5s like the Phase 5
 *  CLI ping). Never throws: unreachable/timeout is `{ ok: false, message }`. */
export async function remoteHealth(
  endpoint: string,
  opts?: { healthPath?: string; token?: string; timeoutMs?: number },
): Promise<{ ok: boolean; status?: number; message?: string }> {
  const url = joinEndpoint(endpoint, opts?.healthPath ?? "/health");
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { accept: "application/json", ...authHeaders(opts?.token) },
      signal: AbortSignal.timeout(opts?.timeoutMs ?? 5_000),
    });
    const text = await response.text().catch(() => "");
    if (response.ok) return { ok: true, status: response.status };
    const excerpt = redact(text, opts?.token).slice(0, MAX_ERROR_EXCERPT);
    return {
      ok: false, status: response.status,
      message: `HTTP ${response.status}${excerpt ? `: ${excerpt}` : ""}`,
    };
  } catch (e) {
    return {
      ok: false,
      message: redact(e instanceof Error ? e.message : String(e), opts?.token),
    };
  }
}
