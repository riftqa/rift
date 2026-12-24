import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  EvidenceReference, ExecutionPlan, HttpStepSpec, LoadProfile,
  PerformanceThresholds, PlanStep, RunnerContext,
} from "@rift/contracts";
import { createEvidenceReference } from "@rift/evidence";
import type {
  AdapterCapabilities, HealthcheckResult, RunnerAdapter, RunnerResult,
  StepResult,
} from "@rift/runner-protocol";

/** Phase 5 (RFC §16): k6 performance adapter. Thresholds are assertions:
 *  breaching one fails the run (RFC §7). Secret values are never embedded in
 *  the generated script; they are referenced via `__ENV.RIFT_SECRET_<REF>`
 *  and resolved by k6 from the process environment at run time (RFC §12.2). */
export const ADAPTER_ID = "performance.k6" as const;
export const PHASE_RUNNER_PERFORMANCE = "Phase 5" as const;

/* Script generation (deterministic, zero-LLM) */

function envSuffix(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]/g, "_");
}

/** Env var a template/secret reference resolves from inside the k6 script.
 *  `{{secret:name}}` -> RIFT_SECRET_NAME, `{{fields.x}}` -> RIFT_FIELD_X,
 *  `{{inputs.x}}` -> RIFT_INPUT_X. The adapter populates the field/input vars
 *  from the RunnerContext before spawning k6; secret vars must already be in
 *  the process environment (values are never logged or written to disk). */
export function templateEnvName(kind: string, key: string): string {
  if (kind === "secret") return `RIFT_SECRET_${envSuffix(key)}`;
  if (kind === "fields") return `RIFT_FIELD_${envSuffix(key)}`;
  return `RIFT_INPUT_${envSuffix(key)}`;
}

const TEMPLATE_RE = /\{\{\s*(fields|inputs|secret)[:.]([A-Za-z0-9_.-]+)\s*\}\}/g;

/** Render a string as a JS expression: literal parts JSON-quoted, template
 *  references replaced by `__ENV.<NAME>` lookups (never secret values). */
function stringExpr(text: string): string {
  const parts: string[] = [];
  let last = 0;
  for (const match of text.matchAll(TEMPLATE_RE)) {
    const idx = match.index ?? 0;
    if (idx > last) parts.push(JSON.stringify(text.slice(last, idx)));
    parts.push(`__ENV.${templateEnvName(match[1] as string, match[2] as string)}`);
    last = idx + match[0].length;
  }
  if (last < text.length) parts.push(JSON.stringify(text.slice(last)));
  return parts.length > 0 ? parts.join(" + ") : JSON.stringify("");
}

/** Render an arbitrary JSON body value as a JS expression, preserving types
 *  and resolving templates inside strings via __ENV references. Object keys
 *  are sorted so the same plan always yields byte-identical output. */
function valueExpr(value: unknown): string {
  if (typeof value === "string") return stringExpr(value);
  if (value === null || typeof value === "number" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(valueExpr).join(", ")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{ ${entries
      .map(([k, v]) => `${JSON.stringify(k)}: ${valueExpr(v)}`).join(", ")} }`;
  }
  return "null";
}

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

function urlExpr(http: HttpStepSpec, baseUrl: string | undefined): string {
  if (http.url) return stringExpr(http.url);
  const path = http.path ?? "/";
  if (baseUrl) return stringExpr(joinUrl(baseUrl, path));
  // No base URL known at compile time: resolve at run time from the
  // environment instead of inventing a target.
  return `__ENV.RIFT_BASE_URL + ${stringExpr(path.startsWith("/") ? path : `/${path}`)}`;
}

/** Map RIFT thresholds to k6 threshold expressions. `*_max` limits are
 *  inclusive in RIFT evaluation (see evaluateThresholds); k6 expressions use
 *  `<` per k6 convention, so a value exactly at the limit fails in k6 but
 *  passes RIFT evaluation — the adapter's verdict comes from
 *  evaluateThresholds plus k6's exit code (99 = threshold breach). */
export function k6Thresholds(
  thresholds: PerformanceThresholds,
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const duration: string[] = [];
  if (thresholds.p95_ms_max !== undefined) duration.push(`p(95)<${thresholds.p95_ms_max}`);
  if (thresholds.p99_ms_max !== undefined) duration.push(`p(99)<${thresholds.p99_ms_max}`);
  if (thresholds.avg_ms_max !== undefined) duration.push(`avg<${thresholds.avg_ms_max}`);
  if (duration.length > 0) out.http_req_duration = duration;
  if (thresholds.error_rate_max !== undefined) {
    out.http_req_failed = [`rate<${thresholds.error_rate_max}`];
  }
  if (thresholds.min_requests !== undefined) {
    out.http_reqs = [`count>=${thresholds.min_requests}`];
  }
  return out;
}

function planLoad(plan: ExecutionPlan): LoadProfile {
  return plan.performance?.load
    ?? plan.steps.find((s) => s.action.load)?.action.load
    ?? {};
}
function planThresholds(plan: ExecutionPlan): PerformanceThresholds {
  return plan.performance?.thresholds ?? planLoad(plan).thresholds ?? {};
}

function k6Options(plan: ExecutionPlan): Record<string, unknown> {
  const load = planLoad(plan);
  const options: Record<string, unknown> = {};
  if (load.stages && load.stages.length > 0) {
    options.stages = load.stages.map((s) => ({ duration: s.duration, target: s.target }));
  } else {
    if (load.vus !== undefined) options.vus = load.vus;
    if (load.duration !== undefined) options.duration = load.duration;
  }
  const thresholds = k6Thresholds(planThresholds(plan));
  if (Object.keys(thresholds).length > 0) options.thresholds = thresholds;
  // Real k6 summary-export omits p(99) by default (verified k6 v2.4.0,
  // 2026-12-21); declare the trend stats RIFT thresholds/assertions read.
  options.summaryTrendStats = ["avg", "min", "med", "max", "p(90)", "p(95)", "p(99)"];
  return options;
}

function requestLines(
  step: PlanStep, http: HttpStepSpec, index: number, baseUrl: string | undefined,
): string[] {
  const headers: Record<string, string> = { ...(http.headers ?? {}) };
  const hasHeader = (name: string) =>
    Object.keys(headers).some((k) => k.toLowerCase() === name);
  const hasBody = http.body !== undefined && http.method !== "GET";
  if (hasBody && !hasHeader("content-type")) headers["content-type"] = "application/json";
  // bearer_secret wins over any literal Authorization header; the value is
  // referenced from __ENV, never embedded (RFC §12.2).
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === "authorization" && http.bearer_secret) delete headers[key];
  }
  const headerEntries = Object.entries(headers)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}: ${stringExpr(v)}`);
  if (http.bearer_secret) {
    headerEntries.push(
      `"Authorization": "Bearer " + __ENV.RIFT_SECRET_${envSuffix(http.bearer_secret)}`,
    );
  }
  const bodyArg = !hasBody
    ? "null"
    : typeof http.body === "string"
      ? stringExpr(http.body)
      : `JSON.stringify(${valueExpr(http.body)})`;
  const res = `res${index}`;
  const expected = http.expect_status;
  const checkName = expected !== undefined
    ? `${step.step_key} status is ${expected}`
    : `${step.step_key} status is 2xx`;
  const checkExpr = expected !== undefined
    ? `(r) => r.status === ${expected}`
    : "(r) => r.status >= 200 && r.status < 300";
  return [
    `  // step ${step.step_key} (${step.capabilityId} via ${step.recipeId}@${step.recipeVersion})`,
    `  const ${res} = http.request(${JSON.stringify(http.method)}, ${urlExpr(http, baseUrl)}, ${bodyArg}, { headers: { ${headerEntries.join(", ")} } });`,
    `  check(${res}, { ${JSON.stringify(checkName)}: ${checkExpr} });`,
  ];
}

/** Compile an ExecutionPlan into a deterministic k6 script. Same plan +
 *  baseUrl always produces byte-identical output: the provenance header
 *  carries scenario id, recipe versions, compiler version and scenario hash
 *  but deliberately excludes `generated_at`. HTTP steps become requests in
 *  plan order; there is no invented think time (no sleep). */
export function generateK6Script(
  plan: ExecutionPlan, opts?: { baseUrl?: string },
): string {
  const baseUrl = opts?.baseUrl ?? plan.baseUrl;
  for (const step of plan.steps) {
    const http = step.action.http;
    const secretTemplate = /\{\{\s*secret[:.]/i;
    if ((http?.url && secretTemplate.test(http.url))
      || (http?.path && secretTemplate.test(http.path))) {
      throw new Error(`step ${step.step_key}: secret references are forbidden in HTTP URLs`);
    }
  }
  const recipes = plan.provenance.recipe_versions
    .map((r) => `${r.id}@${r.version}`).join(", ");
  const lines: string[] = [
    "// Generated by RIFT (performance.k6) — deterministic compile output; do not edit.",
    `// scenario: ${plan.scenarioId}`,
    `// scenario_hash: ${plan.provenance.scenario_hash}`,
    `// compiler_version: ${plan.provenance.compiler_version}`,
    `// recipe_versions: ${recipes}`,
    "// Secrets/fields/inputs resolve at run time via __ENV.RIFT_SECRET_* /",
    "// RIFT_FIELD_* / RIFT_INPUT_*; values are never embedded (RFC §12.2).",
    'import http from "k6/http";',
    'import { check } from "k6";',
    "",
    `export const options = ${JSON.stringify(k6Options(plan), null, 2)};`,
    "",
    "export default function () {",
  ];
  let index = 0;
  for (const step of plan.steps) {
    const http = step.action.http;
    if (!http) continue;
    lines.push(...requestLines(step, http, index, baseUrl));
    index += 1;
  }
  if (index === 0) lines.push("  // (plan carries no http steps)");
  lines.push("}", "");
  return lines.join("\n");
}

/* Summary parsing + threshold evaluation */

export interface K6Metrics {
  p95Ms?: number; p99Ms?: number; avgMs?: number;
  errorRate?: number; requests?: number; checksRate?: number;
}

function metricValues(summary: unknown, name: string): Record<string, unknown> {
  if (typeof summary !== "object" || summary === null) return {};
  const metrics = (summary as Record<string, unknown>).metrics;
  if (typeof metrics !== "object" || metrics === null) return {};
  const metric = (metrics as Record<string, unknown>)[name];
  if (typeof metric !== "object" || metric === null) return {};
  const record = metric as Record<string, unknown>;
  // Real k6 --summary-export nests numbers under `values`; tolerate a flat
  // shape too (the fake fixture emits both).
  const values = record.values;
  return typeof values === "object" && values !== null
    ? { ...record, ...(values as Record<string, unknown>) }
    : record;
}

function num(values: Record<string, unknown>, key: string): number | undefined {
  const value = values[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Parse a k6 `--summary-export` JSON document. Tolerant of missing metrics:
 *  absent numbers stay undefined so threshold evaluation can fail honestly
 *  instead of treating "no data" as zero. */
export function parseK6Summary(summary: unknown): K6Metrics {
  const duration = metricValues(summary, "http_req_duration");
  const failed = metricValues(summary, "http_req_failed");
  const reqs = metricValues(summary, "http_reqs");
  const checks = metricValues(summary, "checks");
  const metrics: K6Metrics = {};
  const p95 = num(duration, "p(95)"); if (p95 !== undefined) metrics.p95Ms = p95;
  const p99 = num(duration, "p(99)"); if (p99 !== undefined) metrics.p99Ms = p99;
  const avg = num(duration, "avg"); if (avg !== undefined) metrics.avgMs = avg;
  // k6 v2 summary-export reports rate metrics as `value` (passes/fails
  // alongside), not `rate` (verified against real k6 v2.4.0, 2026-12-21:
  // http_req_failed {fails, passes, value: 0}). Accept both shapes.
  const errorRate = num(failed, "rate") ?? num(failed, "value");
  if (errorRate !== undefined) metrics.errorRate = errorRate;
  const requests = num(reqs, "count");
  if (requests !== undefined) metrics.requests = requests;
  const checksRate = num(checks, "rate") ?? num(checks, "value");
  if (checksRate !== undefined) metrics.checksRate = checksRate;
  return metrics;
}

export interface ThresholdEvaluation {
  name: string; limit: number; actual: number | undefined; passed: boolean;
}

/** Evaluate thresholds against parsed metrics. `*_max` limits are inclusive
 *  (actual <= limit passes); `min_requests` requires actual >= limit. A
 *  missing metric is a failed entry with `actual: undefined` — never a pass. */
export function evaluateThresholds(
  metrics: K6Metrics, thresholds: PerformanceThresholds,
): ThresholdEvaluation[] {
  const out: ThresholdEvaluation[] = [];
  const max = (name: string, limit: number | undefined, actual: number | undefined) => {
    if (limit !== undefined) {
      out.push({ name, limit, actual, passed: actual !== undefined && actual <= limit });
    }
  };
  max("p95_ms_max", thresholds.p95_ms_max, metrics.p95Ms);
  max("p99_ms_max", thresholds.p99_ms_max, metrics.p99Ms);
  max("avg_ms_max", thresholds.avg_ms_max, metrics.avgMs);
  max("error_rate_max", thresholds.error_rate_max, metrics.errorRate);
  if (thresholds.min_requests !== undefined) {
    out.push({
      name: "min_requests", limit: thresholds.min_requests,
      actual: metrics.requests,
      passed: metrics.requests !== undefined
        && metrics.requests >= thresholds.min_requests,
    });
  }
  return out;
}

/* Runner adapter (RFC §6.2) */

export interface K6PerformanceAdapterOptions {
  /** k6 binary path/name; defaults to env RIFT_K6_BIN, then "k6". */
  binary?: string;
  /** Extra environment for the k6 child process (merged over process.env).
   *  Secret values passed here are forwarded to k6 only, never logged. */
  env?: Record<string, string | undefined>;
  commandTimeoutMs?: number;
}

interface CommandResult {
  code: number | null; stdout: string; stderr: string;
  spawnError?: NodeJS.ErrnoException; timedOut: boolean; cancelled: boolean;
}

export class K6PerformanceAdapter implements RunnerAdapter {
  private readonly binary: string;
  private readonly env?: Record<string, string | undefined>;
  private readonly commandTimeoutMs?: number;
  private evidence: EvidenceReference[] = [];
  private readonly children = new Map<string, ChildProcess>();
  private readonly cancelled = new Set<string>();

  constructor(options: K6PerformanceAdapterOptions = {}) {
    this.env = options.env;
    this.commandTimeoutMs = options.commandTimeoutMs;
    this.binary = options.binary
      ?? options.env?.RIFT_K6_BIN
      ?? process.env.RIFT_K6_BIN
      ?? "k6";
  }

  async initialize(_context: RunnerContext): Promise<void> { /* stateless */ }
  async cleanup(_context: RunnerContext): Promise<void> { /* evidence is kept */ }
  async collectEvidence(_runId: string): Promise<EvidenceReference[]> {
    return this.evidence;
  }

  async getCapabilities(): Promise<AdapterCapabilities> {
    return {
      load_test: true, semantic_locator: false, screenshot: false,
      trace: false, network_capture: false, video_recording: false,
      parallel_execution: true,
    };
  }

  async healthcheck(): Promise<HealthcheckResult> {
    for (const args of [["version"], ["--version"]]) {
      const result = await this.runCommand(args, {
        timeoutMs: this.commandTimeoutMs ?? 10_000,
      });
      if (result.code === 0) {
        const version = result.stdout.trim().split("\n")[0]?.trim();
        return { ok: true, message: version || `k6 available (${this.binary})` };
      }
      if (result.spawnError?.code !== "ENOENT" && args[0] === "--version") break;
    }
    return {
      ok: false,
      message: `k6 binary not available ("${this.binary}"): install k6 `
        + "(https://grafana.com/docs/k6/latest/set-up/install-k6/) or set "
        + "RIFT_K6_BIN. Script generation (generateK6Script) works without k6; "
        + "only execution needs the binary.",
    };
  }

  async cancel(runId: string): Promise<void> {
    this.cancelled.add(runId);
    this.children.get(runId)?.kill("SIGTERM");
  }

  private childEnv(context: RunnerContext): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env, ...(this.env ?? {}) };
    const baseUrl = context.baseUrl;
    if (baseUrl && env.RIFT_BASE_URL === undefined) env.RIFT_BASE_URL = baseUrl;
    for (const [key, value] of Object.entries(context.fields ?? {})) {
      env[templateEnvName("fields", key)] = value;
    }
    for (const [key, value] of Object.entries(context.inputs ?? {})) {
      env[templateEnvName("inputs", key)] = String(value);
    }
    // Map declared secret refs onto the RIFT_SECRET_<REF> names the script
    // reads. Values move env-to-env only; they are never logged (§12.2).
    for (const [name, envName] of Object.entries(context.secretRefs ?? {})) {
      const value = env[envName];
      if (value !== undefined) env[templateEnvName("secret", name)] = value;
    }
    return env;
  }

  private runCommand(
    args: string[],
    opts: { env?: NodeJS.ProcessEnv; timeoutMs?: number; runId?: string },
  ): Promise<CommandResult> {
    return new Promise((resolve) => {
      const child = spawn(this.binary, args, {
        env: opts.env ?? { ...process.env, ...(this.env ?? {}) },
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (opts.runId) this.children.set(opts.runId, child);
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      let spawnError: NodeJS.ErrnoException | undefined;
      const timer = opts.timeoutMs
        ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
          setTimeout(() => child.kill("SIGKILL"), 2_000).unref();
        }, opts.timeoutMs)
        : undefined;
      child.stdout?.on("data", (d: Buffer) => { stdout += d.toString(); });
      child.stderr?.on("data", (d: Buffer) => { stderr += d.toString(); });
      child.on("error", (e: NodeJS.ErrnoException) => { spawnError = e; });
      child.on("close", (code) => {
        if (timer) clearTimeout(timer);
        if (opts.runId) this.children.delete(opts.runId);
        resolve({
          code, stdout, stderr, timedOut,
          ...(spawnError ? { spawnError } : {}),
          cancelled: opts.runId ? this.cancelled.has(opts.runId) : false,
        });
      });
    });
  }

  async execute(plan: ExecutionPlan, context: RunnerContext): Promise<RunnerResult> {
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    const artifactsDir = context.artifactsDir
      ?? join(context.projectRoot ?? process.cwd(), ".rift", "runs", context.runId);
    mkdirSync(artifactsDir, { recursive: true });
    const safeScenario = plan.scenarioId.replace(/[^A-Za-z0-9_.-]/g, "-");
    const scriptPath = join(artifactsDir, `${safeScenario}.k6.js`);
    const summaryPath = join(artifactsDir, "k6-summary.json");
    const script = generateK6Script(plan, {
      baseUrl: context.baseUrl ?? plan.baseUrl,
    });
    writeFileSync(scriptPath, script);
    const evidence: EvidenceReference[] = [
      createEvidenceReference({
        runId: context.runId, kind: "report", path: scriptPath,
        scenarioId: plan.scenarioId,
        ...(context.projectRoot ? { projectRoot: context.projectRoot } : {}),
        metadata: { adapter: ADAPTER_ID, artifact: "k6-script" },
      }),
    ];
    this.evidence = evidence;

    const finish = (
      status: RunnerResult["status"], steps: StepResult[],
      extra?: Partial<RunnerResult>,
    ): RunnerResult => ({
      runId: context.runId, status, startedAt,
      finishedAt: new Date().toISOString(), steps, evidence, ...extra,
    });
    const skipped = (): StepResult[] => plan.steps.map((step) => ({
      step_key: step.step_key, status: "SKIPPED" as const,
      durationMs: 0, evidence: [],
    }));

    if (this.cancelled.has(context.runId)) {
      return finish("CANCELLED", skipped(), {
        error: { code: "CANCELLED", message: "run cancelled before k6 started" },
        fields: {},
      });
    }

    const result = await this.runCommand(
      ["run", "--summary-export", summaryPath, scriptPath],
      {
        env: this.childEnv(context), runId: context.runId,
        ...(this.commandTimeoutMs ? { timeoutMs: this.commandTimeoutMs } : {}),
      },
    );
    const durationMs = Date.now() - t0;

    if (result.spawnError?.code === "ENOENT") {
      return finish("ERROR", skipped(), {
        error: {
          code: "K6_UNAVAILABLE",
          message: `k6 binary not available ("${this.binary}"): install k6 `
            + "or set RIFT_K6_BIN. The generated script was still written as "
            + "evidence; no load was executed.",
        },
        fields: {},
      });
    }
    if (result.cancelled) {
      return finish("CANCELLED", skipped(), {
        error: { code: "CANCELLED", message: "k6 process killed by cancel()" },
        fields: {},
      });
    }
    if (result.timedOut) {
      return finish("ERROR", plan.steps.map((step) => ({
        step_key: step.step_key, status: "ERROR" as const, durationMs,
        evidence: [],
        error: {
          code: "K6_TIMEOUT",
          message: `k6 run exceeded commandTimeoutMs=${this.commandTimeoutMs}`,
        },
      })), {
        error: {
          code: "K6_TIMEOUT",
          message: `k6 run exceeded commandTimeoutMs=${this.commandTimeoutMs}`,
        },
        fields: {},
      });
    }

    let metrics: K6Metrics = {};
    let summaryParsed = false;
    if (existsSync(summaryPath)) {
      try {
        metrics = parseK6Summary(JSON.parse(readFileSync(summaryPath, "utf8")));
        summaryParsed = true;
        evidence.push(createEvidenceReference({
          runId: context.runId, kind: "metric", path: summaryPath,
          scenarioId: plan.scenarioId,
          ...(context.projectRoot ? { projectRoot: context.projectRoot } : {}),
          metadata: {
            adapter: ADAPTER_ID, artifact: "k6-summary",
            metrics: { ...metrics },
            thresholds: evaluateThresholds(metrics, planThresholds(plan)),
          },
        }));
      } catch {
        summaryParsed = false;
      }
    }

    const fields: Record<string, string> = {};
    if (metrics.p95Ms !== undefined) fields.perf_p95_ms = String(metrics.p95Ms);
    if (metrics.p99Ms !== undefined) fields.perf_p99_ms = String(metrics.p99Ms);
    if (metrics.avgMs !== undefined) fields.perf_avg_ms = String(metrics.avgMs);
    if (metrics.errorRate !== undefined) {
      fields.perf_error_rate = String(metrics.errorRate);
    }
    if (metrics.requests !== undefined) {
      fields.perf_requests = String(metrics.requests);
    }

    if (!summaryParsed) {
      // No summary = no evidence the load ran; never report a pass. Raw k6
      // output is not echoed (it could contain request details).
      const message = `k6 run produced no parseable summary `
        + `(exit code ${result.code ?? "unknown"}); see k6 stderr locally`;
      return finish("ERROR", plan.steps.map((step) => ({
        step_key: step.step_key, status: "ERROR" as const, durationMs,
        evidence: [], error: { code: "K6_RUN_FAILED", message },
      })), { error: { code: "K6_RUN_FAILED", message }, fields });
    }

    const evaluations = evaluateThresholds(metrics, planThresholds(plan));
    const breached = evaluations.filter((e) => !e.passed);
    // k6 exits 99 when a threshold is breached; honour that even if RIFT's
    // inclusive evaluation passes (e.g. a value exactly at the limit).
    const thresholdFailed = breached.length > 0 || result.code === 99;
    const isLoadStep = (step: PlanStep) =>
      step.action.http !== undefined || step.action.load !== undefined;

    if (thresholdFailed) {
      const detail = breached.length > 0
        ? breached.map((e) => e.actual === undefined
          ? `${e.name}: metric missing (limit ${e.limit})`
          : `${e.name}: actual ${e.actual} vs limit ${e.limit}`).join("; ")
        : "k6 reported a threshold breach (exit code 99)";
      const message = `performance threshold breached: ${detail}`;
      return finish("FAILED", plan.steps.map((step) => isLoadStep(step)
        ? {
          step_key: step.step_key, status: "FAILED" as const, durationMs,
          evidence, fields,
          error: { code: "PERF_THRESHOLD", message },
        }
        : {
          step_key: step.step_key, status: "PASSED" as const, durationMs: 0,
          evidence: [],
        }), {
        error: { code: "PERF_THRESHOLD", message }, fields,
      });
    }

    if (result.code !== 0) {
      const message = `k6 run exited with code ${result.code ?? "unknown"} `
        + "although thresholds passed";
      return finish("FAILED", plan.steps.map((step) => isLoadStep(step)
        ? {
          step_key: step.step_key, status: "FAILED" as const, durationMs,
          evidence, fields,
          error: { code: "K6_RUN_FAILED", message },
        }
        : {
          step_key: step.step_key, status: "PASSED" as const, durationMs: 0,
          evidence: [],
        }), {
        error: { code: "K6_RUN_FAILED", message }, fields,
      });
    }

    return finish("PASSED", plan.steps.map((step) => ({
      step_key: step.step_key, status: "PASSED" as const,
      durationMs: isLoadStep(step) ? durationMs : 0,
      evidence: isLoadStep(step) ? evidence : [],
      ...(isLoadStep(step) ? { fields } : {}),
    })), { fields });
  }
}
