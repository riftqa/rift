import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import type {
  DataFixture, EvidenceReference, ExecutionPlan, HttpStepSpec, PlanStep,
  RunnerContext,
} from "@rift/contracts";
import { capEvidenceText, createEvidenceReference } from "@rift/evidence";
import type {
  AdapterCapabilities, HealthcheckResult, RunnerAdapter, RunnerResult,
  StepResult,
} from "@rift/runner-protocol";

export const PHASE_RUNNER_API = "Phase 4" as const;

/* Templates + JSON path */

export interface TemplateScope {
  fields?: Record<string, string>;
  inputs?: Record<string, unknown>;
  secretRefs?: Record<string, string>;
  env?: Record<string, string | undefined>;
}

function resolveSecret(name: string, scope: TemplateScope): string {
  const envName = scope.secretRefs?.[name]
    ?? `RIFT_SECRET_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
  const value = (scope.env ?? process.env)[envName];
  if (value === undefined || value === "") {
    throw new Error(`secret reference "${name}" is not set (expected env ${envName}); values are never stored in knowledge (RFC §12.2)`);
  }
  return value;
}

export function redactSensitiveValue(
  value: unknown,
  secretRefs: Record<string, string> = {},
  env: NodeJS.ProcessEnv = process.env,
): unknown {
  const secrets = Object.values(secretRefs)
    .map((envName) => env[envName])
    .filter((secret): secret is string => Boolean(secret));
  const redact = (text: string): string =>
    secrets.reduce((out, secret) => out.split(secret).join("[redacted]"), text);
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map((item) => redactSensitiveValue(item, secretRefs, env));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value)
      .map(([key, item]) => [key, redactSensitiveValue(item, secretRefs, env)]));
  }
  return value;
}

/** Resolve {{fields.x}} / {{inputs.x}} / {{secret:name}} in a string. */
export function resolveTemplate(text: string, scope: TemplateScope): string {
  return text.replace(/\{\{\s*(fields|inputs|secret)[:.]([A-Za-z0-9_.-]+)\s*\}\}/g,
    (_m, kind: string, key: string) => {
      if (kind === "secret") return resolveSecret(key, scope);
      const source = kind === "fields" ? scope.fields : scope.inputs;
      const value = source?.[key];
      if (value === undefined || value === "") {
        throw new Error(`template {{${kind}.${key}}} has no value in run context`);
      }
      return String(value);
    });
}
export function resolveTemplatesDeep(value: unknown, scope: TemplateScope): unknown {
  if (typeof value === "string") return resolveTemplate(value, scope);
  if (Array.isArray(value)) return value.map((v) => resolveTemplatesDeep(v, scope));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => [k, resolveTemplatesDeep(v, scope)]));
  }
  return value;
}

/** Minimal JSON path: "$.order.id", "$.items[0].sku", "$" (whole body),
 *  and one equality filter "$.items[?title=Some Title].slug" selecting the
 *  first array element whose field equals the literal (real list APIs
 *  rarely return the item you created first). The path is split on "."
 *  and the filter literal ends at "]", so literal values cannot contain
 *  "." or "]" yet. */
export function jsonPathGet(body: unknown, path: string): unknown {
  if (path === "$") return body;
  if (!path.startsWith("$.")) {
    throw new Error(`unsupported JSON path "${path}" (use $.a.b, $.a[0].b or $.a[?key=value].b)`);
  }
  let current: unknown = body;
  for (const segment of path.slice(2).split(".")) {
    const match = /^([A-Za-z0-9_-]+)((?:\[(?:\d+|\?[A-Za-z0-9_-]+=[^\]]+)\])*)$/.exec(segment);
    if (!match) throw new Error(`unsupported JSON path segment "${segment}" in "${path}"`);
    const key = match[1] as string;
    if (typeof current !== "object" || current === null
      || !(key in (current as Record<string, unknown>))) return undefined;
    current = (current as Record<string, unknown>)[key];
    for (const bracket of (match[2] ?? "").matchAll(/\[(\d+|\?([A-Za-z0-9_-]+)=([^\]]+))\]/g)) {
      if (!Array.isArray(current)) return undefined;
      if (bracket[2] !== undefined) {
        current = current.find((item) => typeof item === "object" && item !== null
          && String((item as Record<string, unknown>)[bracket[2] as string]) === bracket[3]);
        if (current === undefined) return undefined;
      } else {
        current = current[Number(bracket[1])];
      }
    }
  }
  return current;
}

/* HTTP execution core (adapter + data factory share this) */

export interface HttpExecution {
  method: string; url: string; status: number;
  responseHeaders: Record<string, string>;
  body: unknown; bodyText: string;
  fields: Record<string, string>;
}
const SENSITIVE_HEADERS = new Set([
  "authorization", "cookie", "set-cookie", "x-api-key", "proxy-authorization",
]);
export function filterHeaders(
  headers: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(Object.entries(headers)
    .filter(([k]) => !SENSITIVE_HEADERS.has(k.toLowerCase())));
}

export interface ExecuteHttpOptions extends TemplateScope {
  baseUrl?: string;
  fetchFn?: typeof fetch;
}
/** Execute one HttpStepSpec. Throws with a secret-free message on
 *  unexpected status / failed assert_json / missing extraction. */
export async function executeHttpStep(
  spec: HttpStepSpec, opts: ExecuteHttpOptions,
): Promise<HttpExecution> {
  const secretTemplate = /\{\{\s*secret[:.]/i;
  if ((spec.url && secretTemplate.test(spec.url))
    || (spec.path && secretTemplate.test(spec.path))
  ) {
    throw new Error("secret references are forbidden in HTTP URLs");
  }
  const rawUrl = spec.url
    ? resolveTemplate(spec.url, opts)
    : new URL(resolveTemplate(spec.path ?? "/", opts),
      opts.baseUrl ?? "http://127.0.0.1").toString();
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(spec.headers ?? {})) {
    headers[k] = resolveTemplate(v, opts);
  }
  if (spec.bearer_secret) {
    headers.authorization = `Bearer ${resolveSecret(spec.bearer_secret, opts)}`;
  }
  const hasBody = spec.body !== undefined && spec.method !== "GET";
  if (hasBody && !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
    headers["content-type"] = "application/json";
  }
  const fetchFn = opts.fetchFn ?? fetch;
  let response: Response;
  try {
    response = await fetchFn(rawUrl, {
      method: spec.method, headers,
      redirect: "manual",
      ...(hasBody ? { body: JSON.stringify(resolveTemplatesDeep(spec.body, opts)) } : {}),
    });
  } catch (e) {
    throw new Error(`HTTP ${spec.method} ${new URL(rawUrl).pathname} failed to reach server: ${(e as Error).message}`);
  }
  const bodyText = await response.text();
  let body: unknown = bodyText;
  try { body = JSON.parse(bodyText); } catch { /* plain text body stays text */ }
  const expected = spec.expect_status;
  const statusOk = expected !== undefined
    ? response.status === expected
    : response.status >= 200 && response.status < 300;
  if (!statusOk) {
    const secretValues = Object.values(opts.secretRefs ?? {})
      .map((n) => (opts.env ?? process.env)[n]).filter(Boolean) as string[];
    throw Object.assign(new Error(
      `HTTP ${spec.method} ${new URL(rawUrl).pathname}: expected status ${expected ?? "2xx"}, got ${response.status}`),
    { httpStatus: response.status,
      httpErrorBody: capEvidenceText(bodyText, secretValues) });
  }
  const fields: Record<string, string> = {};
  for (const [field, path] of Object.entries(spec.extract_json ?? {})) {
    const value = jsonPathGet(body, path);
    if (value === undefined || value === null || value === "") {
      throw new Error(`HTTP ${spec.method} ${new URL(rawUrl).pathname}: extraction ${field} <- ${path} found no value (evidence must be real, RFC §7.4)`);
    }
    fields[field] = String(value);
  }
  for (const [path, wantRaw] of Object.entries(spec.assert_json ?? {})) {
    const want = resolveTemplatesDeep(wantRaw, opts);
    const got = jsonPathGet(body, path);
    if (String(got) !== String(want)) {
      throw new Error(`HTTP ${spec.method} ${new URL(rawUrl).pathname}: assert ${path} expected "${String(want)}", got "${String(got ?? "")}"`);
    }
  }
  const responseHeaders: Record<string, string> = {};
  response.headers.forEach((v, k) => { responseHeaders[k] = v; });
  return {
    method: spec.method, url: rawUrl, status: response.status,
    responseHeaders: filterHeaders(responseHeaders), body, bodyText, fields,
  };
}

/* Runner Adapter (RFC §6.2) */

export class HttpApiAdapter implements RunnerAdapter {
  private evidence: EvidenceReference[] = [];
  private cancelled = new Set<string>();

  async initialize(_context: RunnerContext): Promise<void> { /* stateless */ }
  async healthcheck(): Promise<HealthcheckResult> {
    return { ok: typeof fetch === "function", message: "node fetch available" };
  }
  async getCapabilities(): Promise<AdapterCapabilities> {
    return {
      semantic_locator: false, screenshot: false, trace: false,
      network_capture: true, video_recording: false,
      parallel_execution: true, http: true,
    };
  }
  async collectEvidence(_runId: string): Promise<EvidenceReference[]> {
    return this.evidence;
  }
  async cancel(runId: string): Promise<void> { this.cancelled.add(runId); }
  async cleanup(_context: RunnerContext): Promise<void> { /* stateless */ }

  async execute(plan: ExecutionPlan, context: RunnerContext): Promise<RunnerResult> {
    const startedAt = new Date().toISOString();
    const fields: Record<string, string> = { ...(context.fields ?? {}) };
    const steps: StepResult[] = [];
    let failed = false;
    for (const step of plan.steps) {
      if (failed || this.cancelled.has(context.runId)) {
        steps.push({
          step_key: step.step_key, status: "SKIPPED", durationMs: 0, evidence: [],
        });
        continue;
      }
      const t0 = Date.now();
      try {
        const result = await this.executeStep(step, plan, context, fields);
        Object.assign(fields, result.fields ?? {});
        steps.push({ ...result, durationMs: Date.now() - t0 });
      } catch (e) {
        failed = true;
        const err = e as Error & { httpStatus?: number; httpErrorBody?: string };
        const errFields = {
          ...(err.httpStatus ? { http_error_status: String(err.httpStatus) } : {}),
          ...(err.httpErrorBody ? { http_error_body: err.httpErrorBody } : {}),
        };
        Object.assign(fields, errFields);
        steps.push({
          step_key: step.step_key, status: "FAILED",
          durationMs: Date.now() - t0, evidence: [],
          error: { code: "HTTP_STEP_FAILED", message: err.message },
          ...(Object.keys(errFields).length ? { fields: errFields } : {}),
        });
      }
    }
    return {
      runId: context.runId,
      status: this.cancelled.has(context.runId) ? "CANCELLED"
        : failed ? "FAILED" : "PASSED",
      startedAt, finishedAt: new Date().toISOString(),
      steps, evidence: this.evidence, fields,
    };
  }

  private async executeStep(
    step: PlanStep, plan: ExecutionPlan, context: RunnerContext,
    fields: Record<string, string>,
  ): Promise<StepResult> {
    const spec = step.action.http;
    if (step.action.kind !== "http" || !spec) {
      throw new Error(`step ${step.step_key}: api adapter requires action.kind "http" with action.http spec`);
    }
    const exec = await executeHttpStep(spec, {
      baseUrl: context.baseUrl ?? plan.baseUrl,
      fields, inputs: context.inputs, secretRefs: context.secretRefs,
    });
    const evidence: EvidenceReference[] = [];
    if (context.artifactsDir) {
      mkdirSync(context.artifactsDir, { recursive: true });
      const safe = step.step_key.replace(/[^A-Za-z0-9_.-]/g, "-");
      const path = join(context.artifactsDir, `${step.index}-${safe}.http.json`);
      writeFileSync(path, `${JSON.stringify({
        method: exec.method,
        url: redactSensitiveValue(exec.url, context.secretRefs),
        status: exec.status,
        responseHeaders: redactSensitiveValue(exec.responseHeaders, context.secretRefs),
        body: redactSensitiveValue(exec.body, context.secretRefs),
        extractedFields: redactSensitiveValue(exec.fields, context.secretRefs),
      }, null, 2)}\n`);
      const ref = createEvidenceReference({
        runId: context.runId, kind: "api_response", path,
        scenarioId: plan.scenarioId, recipeId: step.recipeId,
        ...(context.projectRoot ? { projectRoot: context.projectRoot } : {}),
        metadata: { method: exec.method, status: exec.status, step_key: step.step_key },
      });
      evidence.push(ref);
      this.evidence.push(ref);
    }
    return {
      step_key: step.step_key, status: "PASSED", durationMs: 0, evidence,
      locator: { strategy: "adapter_native", matches: 1 },
      fields: exec.fields, url: exec.url,
    };
  }
}

/* Data factory (RFC §13.2) */

export interface FixtureRunResult {
  fixtureId: string; fields: Record<string, string>;
  createStatus: number; cleanupStatus?: number;
}
/** Create fixture data via API. Success requires the backend's real
 *  identifiers: every required_field must be extracted non-empty. */
export async function createFixtureData(
  fixture: DataFixture, opts: ExecuteHttpOptions,
): Promise<FixtureRunResult> {
  const spec: HttpStepSpec = {
    ...fixture.create,
    extract_json: {
      ...(fixture.create.extract_json ?? {}),
      ...Object.fromEntries(fixture.required_fields
        .filter((f) => !(f in (fixture.create.extract_json ?? {})))
        .map((f) => [f, `$.${f}`])),
    },
  };
  const exec = await executeHttpStep(spec, opts);
  for (const field of fixture.required_fields) {
    if (!exec.fields[field]) {
      throw new Error(`data factory "${fixture.id}": create response carried no real "${field}" identifier (RFC §13.2)`);
    }
  }
  return { fixtureId: fixture.id, fields: exec.fields, createStatus: exec.status };
}
export async function cleanupFixtureData(
  fixture: DataFixture, opts: ExecuteHttpOptions,
): Promise<number | undefined> {
  if (!fixture.cleanup) return undefined;
  const steps = Array.isArray(fixture.cleanup) ? fixture.cleanup : [fixture.cleanup];
  let fields = { ...(opts.fields ?? {}) };
  let status: number | undefined;
  for (const [index, step] of steps.entries()) {
    try {
      const exec = await executeHttpStep(step, { ...opts, fields });
      fields = { ...fields, ...exec.fields };
      status = exec.status;
    } catch (e) {
      const err = e as Error & { httpStatus?: number };
      if (err.httpStatus && step.idempotent_statuses?.includes(err.httpStatus)) {
        status = err.httpStatus; continue;
      }
      if (step.optional) continue;
      throw new Error(
        `data factory "${fixture.id}" cleanup step ${index + 1}/${steps.length} `
        + `(${step.method} ${step.path ?? step.url ?? ""}) failed: ${(e as Error).message}`);
    }
  }
  return status;
}

/* OpenAPI support (RFC §16 Phase 4) */

export interface OpenApiOperation {
  parameters?: Array<{ name: string; in: string; required?: boolean }>;
  requestBody?: { required?: boolean; content?: Record<string, unknown> };
  responses?: Record<string, {
    content?: Record<string, { schema?: Record<string, unknown> }>;
  }>;
}
export interface OpenApiSpec {
  openapi?: string;
  paths?: Record<string, Record<string, OpenApiOperation>>;
  components?: { schemas?: Record<string, Record<string, unknown>> };
}
export interface EndpointCheck { ok: boolean; problems: string[]; }

export function matchOpenApiPath(
  spec: OpenApiSpec, method: string, path: string,
): { template: string; operation: OpenApiOperation } | undefined {
  const clean = path.split("?")[0] as string;
  const normalized = clean.replace(/\{\{[^}]+\}\}/g, "x");
  for (const [template, operations] of Object.entries(spec.paths ?? {})) {
    const pattern = new RegExp(`^${template
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\\\{[^}]+\\\}/g, "[^/]+")}$`);
    if (pattern.test(normalized)) {
      const operation = operations[method.toLowerCase()];
      if (operation) return { template, operation };
    }
  }
  return undefined;
}

/** Validate one recipe/fixture HTTP step against the OpenAPI spec. */
export function checkEndpointAgainstSpec(
  spec: OpenApiSpec, http: HttpStepSpec, label: string,
): EndpointCheck {
  const problems: string[] = [];
  const path = http.path
    ?? (http.url ? new URL(http.url.replace(/\{\{[^}]+\}\}/g, "x")).pathname : "/");
  const match = matchOpenApiPath(spec, http.method, path);
  if (!match) {
    problems.push(`${label}: endpoint ${http.method} ${path} is not declared in OpenAPI spec`);
    return { ok: false, problems };
  }
  for (const param of match.operation.parameters ?? []) {
    if (!param.required) continue;
    if (param.in === "path") continue;
    if (param.in === "query" && !path.includes(`${param.name}=`)) {
      problems.push(`${label}: required query parameter "${param.name}" missing for ${http.method} ${match.template}`);
    }
    if (param.in === "header"
      && !Object.keys(http.headers ?? {}).some(
        (h) => h.toLowerCase() === param.name.toLowerCase())
      && !(param.name.toLowerCase() === "authorization" && http.bearer_secret)) {
      problems.push(`${label}: required header "${param.name}" missing for ${http.method} ${match.template}`);
    }
  }
  if (match.operation.requestBody?.required && http.body === undefined) {
    problems.push(`${label}: request body is required for ${http.method} ${match.template}`);
  }
  return { ok: problems.length === 0, problems };
}

function resolveSchemaRef(
  spec: OpenApiSpec, schema: Record<string, unknown>,
): Record<string, unknown> {
  const ref = schema.$ref;
  if (typeof ref === "string" && ref.startsWith("#/components/schemas/")) {
    return spec.components?.schemas?.[ref.split("/").pop() as string] ?? {};
  }
  return schema;
}
function typeMatches(value: unknown, type: string): boolean {
  switch (type) {
    case "string": return typeof value === "string";
    case "number": case "integer": return typeof value === "number";
    case "boolean": return typeof value === "boolean";
    case "array": return Array.isArray(value);
    case "object": return typeof value === "object" && value !== null;
    default: return true;
  }
}
/** Lightweight response validation: required fields + declared types. */
export function validateResponseAgainstSpec(
  spec: OpenApiSpec, method: string, path: string, status: number, body: unknown,
): EndpointCheck {
  const match = matchOpenApiPath(spec, method, path);
  if (!match) {
    return { ok: false, problems: [`endpoint ${method} ${path} is not declared in OpenAPI spec`] };
  }
  const responses = match.operation.responses ?? {};
  const declared = responses[String(status)] ?? responses.default;
  const schemaRaw = declared?.content?.["application/json"]?.schema;
  if (!schemaRaw) return { ok: true, problems: [] };
  const schema = resolveSchemaRef(spec, schemaRaw);
  const problems: string[] = [];
  const record = (typeof body === "object" && body !== null)
    ? body as Record<string, unknown> : {};
  for (const field of (schema.required as string[] | undefined) ?? []) {
    if (record[field] === undefined || record[field] === null || record[field] === "") {
      problems.push(`response ${method} ${match.template} ${status}: required field "${field}" missing`);
    }
  }
  const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
  for (const [field, propRaw] of Object.entries(properties)) {
    const prop = resolveSchemaRef(spec, propRaw);
    const type = prop.type;
    if (typeof type === "string" && record[field] !== undefined
      && !typeMatches(record[field], type)) {
      problems.push(`response ${method} ${match.template} ${status}: field "${field}" expected type ${type}, got ${typeof record[field]}`);
    }
  }
  return { ok: problems.length === 0, problems };
}

/* Mock record / replay (RFC §13.3) */

export interface MockEntry {
  requestHash: string;
  request: { method: string; path: string; query: string; body: unknown };
  response: { status: number; headers: Record<string, string>; body: unknown };
  recordedAt: string;
}
export interface MockStore {
  version: string; target?: string; entries: MockEntry[];
}
export function mockRequestHash(
  method: string, path: string, query: string, body: unknown,
): string {
  const canonical = JSON.stringify({
    method: method.toUpperCase(), path, query, body: body ?? null,
  });
  return createHash("sha256").update(canonical).digest("hex");
}
export function loadMockStore(path: string): MockStore {
  if (!existsSync(path)) return { version: "0.1", entries: [] };
  return JSON.parse(readFileSync(path, "utf8")) as MockStore;
}
export function saveMockStore(path: string, store: MockStore): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(store, null, 2)}\n`);
}
/** Stale when a recorded hash no longer matches its request contract. */
export function checkMockStore(store: MockStore): EndpointCheck {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const entry of store.entries) {
    const recomputed = mockRequestHash(
      entry.request.method, entry.request.path,
      entry.request.query, entry.request.body);
    if (recomputed !== entry.requestHash) {
      problems.push(`mock entry ${entry.request.method} ${entry.request.path} is STALE: recorded hash does not match its request contract; re-record (RFC §13.3)`);
    }
    if (seen.has(entry.requestHash)) {
      problems.push(`mock entry ${entry.request.method} ${entry.request.path} is duplicated`);
    }
    seen.add(entry.requestHash);
  }
  return { ok: problems.length === 0, problems };
}

export interface MockServerOptions {
  mode: "record" | "replay";
  storePath: string;
  targetBaseUrl?: string;
  port?: number;
}
export interface RunningMockServer {
  server: Server; url: string; port: number;
  close(): Promise<void>;
}
async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}
function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
/**
 * Deterministic mock server. Record: proxy to target, persist fixtures.
 * Replay: serve only recorded responses; an unrecorded/changed request
 * contract is an explicit MOCK_STALE error, never a silent pass (§13.3).
 */
export async function startMockServer(
  opts: MockServerOptions,
): Promise<RunningMockServer> {
  if (opts.mode === "record" && !opts.targetBaseUrl) {
    throw new Error("mock record mode requires targetBaseUrl");
  }
  const store = loadMockStore(opts.storePath);
  if (opts.mode === "replay") {
    const check = checkMockStore(store);
    if (!check.ok) throw new Error(check.problems.join("; "));
  }
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const rawBody = await readBody(req);
      let body: unknown = rawBody;
      try { body = rawBody ? JSON.parse(rawBody) : null; } catch { /* text */ }
      const method = (req.method ?? "GET").toUpperCase();
      const hash = mockRequestHash(method, url.pathname, url.search.slice(1), body);
      if (opts.mode === "replay") {
        const entry = store.entries.find((e) => e.requestHash === hash);
        if (!entry) {
          sendJson(res, 502, {
            error: "MOCK_STALE",
            message: `no recorded mock for ${method} ${url.pathname}; request contract changed or was never recorded — re-record instead of silently passing (RFC §13.3)`,
            requestHash: hash,
          });
          return;
        }
        res.writeHead(entry.response.status, {
          "content-type": "application/json", ...entry.response.headers,
        });
        res.end(JSON.stringify(entry.response.body));
        return;
      }
      const target = new URL(url.pathname + url.search, opts.targetBaseUrl);
      const upstream = await fetch(target, {
        method,
        headers: { "content-type": "application/json" },
        ...(method === "GET" || method === "DELETE" ? {} : { body: rawBody }),
      });
      const text = await upstream.text();
      let responseBody: unknown = text;
      try { responseBody = JSON.parse(text); } catch { /* text */ }
      const entry: MockEntry = {
        requestHash: hash,
        request: { method, path: url.pathname, query: url.search.slice(1), body },
        response: { status: upstream.status, headers: {}, body: responseBody },
        recordedAt: new Date().toISOString(),
      };
      const existing = store.entries.findIndex((e) => e.requestHash === hash);
      if (existing >= 0) store.entries[existing] = entry;
      else store.entries.push(entry);
      store.target = opts.targetBaseUrl;
      saveMockStore(opts.storePath, store);
      res.writeHead(upstream.status, { "content-type": "application/json" });
      res.end(text);
    } catch (e) {
      sendJson(res, 500, { error: "MOCK_ERROR", message: (e as Error).message });
    }
  });
  await new Promise<void>((resolveListen) => {
    server.listen(opts.port ?? 0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    server, port, url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
    }),
  };
}
