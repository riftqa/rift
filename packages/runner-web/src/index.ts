import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  browserSessionName, cssStringEscape, resolveSemanticScope, stripIconGlyphs,
  testIdSelector, type EvidenceReference, type ExecutionPlan,
  type LocatorCandidate, type PlanStep, type RunnerContext,
} from "@rift/contracts";
import { capEvidenceText, createEvidenceReference } from "@rift/evidence";
import {
  assertCapabilities, type AdapterCapabilities, type HealthcheckResult,
  type RunnerAdapter, type RunnerResult, type StepResult,
} from "@rift/runner-protocol";

export const ADAPTER_ID = "web.agent-browser";
export interface WebAdapterOptions {
  /** Binary path; default env RIFT_AGENT_BROWSER_BIN or "agent-browser". */
  binary?: string;
  env?: Record<string, string>;
  commandTimeoutMs?: number;
  /** How long to poll for a unique semantic match before failing. */
  locateTimeoutMs?: number;
  /** Step 5: leave the named browser session open on cleanup so an
   *  exploration session can resume the authenticated page state the
   *  deterministic reuse setup established. Default closes (Phase 1
   *  behavior unchanged); the resuming session owns closing. */
  keepSessionOpen?: boolean;
}
interface CmdResult { code: number; stdout: string; stderr: string; }
interface Located {
  candidate: LocatorCandidate; matches: number; globalMatches?: number; ref?: string;
  /** Scope container the candidate was resolved in; act() must honor it. */
  container?: string;
}

function parseJsonData(stdout: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
    const data = parsed.data;
    return typeof data === "object" && data !== null
      ? data as Record<string, unknown> : parsed;
  } catch { return undefined; }
}
// Selector construction (CSSOM string escaping) is shared with the
// explorer session via @rift/contracts/css-selector.ts: a malicious
// testId/container cannot terminate the attribute string, alter
// selector structure, or break out of the container scope. Re-exported
// for contract tests.
export { cssStringEscape, testIdSelector };

/**
 * Hardening P0-1: an adapter_native value may only be scoped by composing
 * a descendant CSS selector (`[data-testid="<container>"] <value>`), which
 * is sound only when the value itself is a single CSS selector. Non-CSS
 * native locators (text=/role=/xpath/@ref/selector lists, whose later
 * branches would escape the container prefix) cannot honor scope — they
 * must fail explicitly, never silently act on a global first match.
 */
export function isCssSelector(value: string): boolean {
  const v = value.trim();
  if (!v || v.includes(",")) return false;
  if (/^(text|role|label|placeholder|testid|id|ref)=/i.test(v)) return false;
  if (v.startsWith("@") || v.startsWith("/") || v.startsWith("(")) return false;
  // Tag / universal / id / class / attribute / combinator-led selectors.
  return /^(\*|[a-zA-Z][\w-]*|[.#[]|>)/.test(v)
    && !/^[a-zA-Z][\w-]*\s*=/.test(v);
}
export function scopedNativeSelector(
  value: string, container?: string,
): string {
  if (!container) return value;
  if (!isCssSelector(value)) {
    throw Object.assign(new Error(
      `adapter_native locator "${value}" cannot honor scope.container `
      + `"${container}": only a single CSS selector can be scoped as a `
      + "descendant of the container; refusing to act on a global match "
      + "(use a test_id/role_name candidate or a CSS adapter_native value)"),
    { code: "UNSUPPORTED_SCOPED_LOCATOR" });
  }
  return `[data-testid="${cssStringEscape(container)}"] ${value.trim()}`;
}

/**
 * Web adapter over the agent-browser CLI (RFC §6.6, Phase 1). No SDK
 * dependency: the CLI is invoked as a subprocess per command, in a named
 * session per run. Semantic locators are uniqueness-checked BEFORE acting
 * (§4.4): agent-browser `find` clicks the first match silently, so RIFT
 * counts matches via snapshot/count first and fails on ambiguity — it never
 * clicks the first of several. Execution acts on the resolved scoped
 * target only (P0-1): role_name via the ref from a container-scoped
 * snapshot (runtime ref only, never stored knowledge), test_id via the
 * container-scoped CSS selector, adapter_native via a container-descendant
 * CSS selector or an explicit UNSUPPORTED_SCOPED_LOCATOR error. The
 * global `find testid/role` first-match commands are never used for a
 * scoped step.
 */
export class AgentBrowserWebAdapter implements RunnerAdapter {
  private readonly binary: string;
  private readonly extraEnv: Record<string, string>;
  private readonly commandTimeoutMs: number;
  private readonly locateTimeoutMs: number;
  private readonly keepSessionOpen: boolean;
  private session = "rift";
  private evidence: EvidenceReference[] = [];
  private secrets: string[] = [];
  private cancelled = false;

  constructor(options: WebAdapterOptions = {}) {
    this.binary = options.binary
      ?? process.env.RIFT_AGENT_BROWSER_BIN ?? "agent-browser";
    this.extraEnv = options.env ?? {};
    this.commandTimeoutMs = options.commandTimeoutMs ?? 30_000;
    this.locateTimeoutMs = options.locateTimeoutMs
      ?? Number(process.env.RIFT_LOCATE_TIMEOUT_MS ?? 5_000);
    this.keepSessionOpen = options.keepSessionOpen ?? false;
  }

  private scrub(text: string): string {
    let out = text;
    for (const secret of this.secrets) {
      if (secret) out = out.replaceAll(secret, "<redacted>");
    }
    return out.trim().slice(0, 500);
  }

  private run(args: string[], withSession = true): Promise<CmdResult> {
    const full = withSession ? ["--session", this.session, ...args] : args;
    return new Promise((resolve) => {
      execFile(this.binary, full, {
        timeout: this.commandTimeoutMs,
        env: { ...process.env, ...this.extraEnv },
        maxBuffer: 4 * 1024 * 1024,
      }, (error, stdout, stderr) => {
        const code = error
          ? (typeof (error as { code?: unknown }).code === "number"
            ? (error as { code: number }).code : 1)
          : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      });
    });
  }

  async initialize(context: RunnerContext): Promise<void> {
    this.session = browserSessionName(`rift-${context.runId}`);
    this.cancelled = false;
    if (context.artifactsDir) mkdirSync(context.artifactsDir, { recursive: true });
    const health = await this.healthcheck();
    if (!health.ok) throw new Error(health.message ?? "agent-browser unavailable");
  }

  async healthcheck(): Promise<HealthcheckResult> {
    const r = await this.run(["--version"], false);
    if (r.code !== 0) {
      return {
        ok: false,
        message: `agent-browser binary "${this.binary}" not runnable: ${this.scrub(r.stderr || r.stdout) || "spawn failed"} (set RIFT_AGENT_BROWSER_BIN)`,
      };
    }
    return { ok: true, message: r.stdout.trim() };
  }

  async getCapabilities(): Promise<AdapterCapabilities> {
    return {
      semantic_locator: true, screenshot: true, trace: false,
      network_capture: true, video_recording: false, parallel_execution: false,
    };
  }

  /** Capture the last failing browser request (HTTP >= 400) as evidence
   * fields. Best effort and fail-closed: only real request/response data
   * from agent-browser's network capture is recorded; bodies are capped
   * and secret-redacted before they enter the evidence index. */
  private async captureNetworkError(
    fields: Record<string, string>,
  ): Promise<void> {
    const listed = await this.run(["network", "requests", "--json"]);
    if (listed.code !== 0) return;
    const data = parseJsonData(listed.stdout);
    const requests = Array.isArray(data?.requests) ? data.requests : [];
    const failures = requests.filter((item): item is Record<string, unknown> =>
      typeof item === "object" && item !== null
      && typeof (item as Record<string, unknown>).status === "number"
      && ((item as Record<string, unknown>).status as number) >= 400);
    const apiFailures = failures.filter((item) => {
      const type = String(item.resourceType ?? "").toLowerCase();
      return type === "fetch" || type === "xhr";
    });
    const pool = apiFailures.length > 0
      ? apiFailures
      : failures.filter((item) => !String(item.url ?? "").endsWith("/favicon.ico"));
    const hit = pool[pool.length - 1];
    if (!hit) return;
    fields.http_error_status = String(hit.status);
    const requestId = String(hit.requestId ?? "");
    if (!requestId) return;
    const detail = await this.run(["network", "request", requestId, "--json"]);
    if (detail.code !== 0) return;
    const d = parseJsonData(detail.stdout);
    const rawBody = d?.responseBody;
    const body = typeof rawBody === "string"
      ? rawBody
      : rawBody !== undefined ? JSON.stringify(rawBody) : undefined;
    if (body !== undefined && body !== "") {
      fields.http_error_body = capEvidenceText(body, this.secrets);
    }
  }

  private async snapshotRefs(container?: string): Promise<{
    refs: Array<{ ref: string; role: string; name: string }>; text: string;
  }> {
    const args = ["snapshot", "--json"];
    if (container) args.push("-s", testIdSelector(container));
    const r = await this.run(args);
    if (r.code !== 0) {
      throw new Error(`snapshot failed: ${this.scrub(r.stderr || r.stdout)}`);
    }
    const data = parseJsonData(r.stdout);
    const refsObj = (data?.refs ?? {}) as Record<string, { role?: string; name?: string }>;
    const refs = Object.entries(refsObj).map(([ref, v]) => ({
      ref, role: String(v.role ?? ""),
      name: stripIconGlyphs(String(v.name ?? "")),
    }));
    return { refs, text: String(data?.snapshot ?? r.stdout) };
  }

  private async countSelector(selector: string): Promise<number> {
    const r = await this.run(["get", "count", selector, "--json"]);
    if (r.code !== 0) return 0;
    const data = parseJsonData(r.stdout);
    return typeof data?.count === "number" ? data.count : 0;
  }

  /** Count matches for one candidate in scope; returns refs when known. */
  private async probe(
    candidate: LocatorCandidate, container?: string,
  ): Promise<{ matches: number; ref?: string }> {
    if (candidate.strategy === "role_name") {
      const role = candidate.role ?? "";
      // Candidates observed on a CDN-icon page may carry private-use
      // glyphs; snapshotRefs strips them, so compare the stripped form.
      const name = stripIconGlyphs(candidate.name ?? "");
      const { refs } = await this.snapshotRefs(container);
      const exact = candidate.exact !== false;
      const hits = refs.filter((r) => r.role.toLowerCase() === role.toLowerCase()
        && (exact ? r.name === name
          : r.name.toLowerCase().includes(name.toLowerCase())));
      return { matches: hits.length, ...(hits[0] ? { ref: hits[0].ref } : {}) };
    }
    if (candidate.strategy === "scope_semantic") {
      // List-item semantic scope: anchor text (description) + target
      // role/name resolved over the snapshot tree; act() clicks the
      // resolved ref. See @rift/contracts semantic-scope.ts.
      const { text } = await this.snapshotRefs(container);
      const r = resolveSemanticScope(text, candidate);
      return { matches: r.matches, ...(r.ref ? { ref: r.ref } : {}) };
    }
    if (candidate.strategy === "test_id" && candidate.value) {
      return { matches: await this.countSelector(testIdSelector(candidate.value, container)) };
    }
    if (candidate.strategy === "adapter_native" && candidate.value) {
      // Scoped count: compose the container descendant selector, or throw
      // UNSUPPORTED_SCOPED_LOCATOR for non-CSS values (never count global).
      return {
        matches: await this.countSelector(
          scopedNativeSelector(candidate.value, container)),
      };
    }
    return { matches: 0 };
  }

  /**
   * Resolve a step's locator candidates to exactly one element (G1, §4.4).
   * Candidates are tried in order; a later candidate may disambiguate an
   * earlier ambiguous one. If none is unique, the step fails — ambiguous
   * matches are never resolved by picking the first.
   */
  private async locate(
    candidates: LocatorCandidate[], container: string | undefined, stepKey: string,
  ): Promise<Located> {
    const deadline = Date.now() + this.locateTimeoutMs;
    let ambiguous: { candidate: LocatorCandidate; matches: number } | undefined;
    let unsupported: Error | undefined;
    for (;;) {
      ambiguous = undefined;
      unsupported = undefined;
      for (const candidate of candidates) {
        try {
          // G3 negative-case evidence (§10.4): duplicates outside scope.
          // Probe global BEFORE scoped so the scoped snapshot's refs stay
          // valid for the subsequent act.
          const globalMatches = container
            ? (await this.probe(candidate, undefined)).matches : undefined;
          const { matches, ref } = await this.probe(candidate, container);
          if (matches === 1) {
            return {
              candidate, matches, ...(ref ? { ref } : {}),
              ...(globalMatches !== undefined ? { globalMatches } : {}),
              ...(container ? { container } : {}),
            };
          }
          if (matches > 1 && !ambiguous) ambiguous = { candidate, matches };
        } catch (e) {
          // A candidate that cannot honor scope (non-CSS adapter_native)
          // must not mask a later candidate that can; remember it and
          // surface it if nothing resolves uniquely.
          if ((e as { code?: string }).code === "UNSUPPORTED_SCOPED_LOCATOR") {
            unsupported = e as Error;
            continue;
          }
          throw e;
        }
      }
      if (Date.now() >= deadline) break;
      await new Promise((res) => setTimeout(res, 200));
    }
    if (unsupported && !ambiguous) {
      throw Object.assign(
        new Error(`step "${stepKey}": ${unsupported.message}`),
        { code: "UNSUPPORTED_SCOPED_LOCATOR" });
    }
    if (ambiguous) {
      const c = ambiguous.candidate;
      const desc = c.strategy === "role_name"
        ? `role=${c.role} name="${c.name}"`
        : c.strategy === "scope_semantic"
          ? `scope_semantic description="${c.description ?? ""}" role=${c.role ?? ""}`
            + `${c.name ? ` name="${c.name}"` : ""}`
          : `${c.strategy}="${c.value ?? ""}"`;
      throw Object.assign(new Error(
        `ambiguous locator for step "${stepKey}": ${desc} matched ${ambiguous.matches} elements`
        + `${container ? ` in container "${container}"` : " (no scope container)"}`
        + "; refusing to pick the first (RFC §4.4/G1) — add scope.container, "
        + "a unique test_id candidate, or a narrower scope_semantic anchor/name"),
      { code: "AMBIGUOUS_LOCATOR" });
    }
    throw Object.assign(new Error(
      `no element matched step "${stepKey}" locators`
      + `${container ? ` in container "${container}"` : ""} within ${this.locateTimeoutMs}ms`),
    { code: "LOCATOR_NOT_FOUND" });
  }

  private resolveValue(
    step: PlanStep, ctx: RunnerContext, fields: Record<string, string> = {},
  ): string {
    const action = step.action;
    if (action.value !== undefined) {
      return action.value.replace(
        /\{\{\s*(fields|inputs)[:.]([A-Za-z0-9_.-]+)\s*\}\}/g,
        (_m, kind: string, key: string) => {
          const v = kind === "fields"
            ? (fields[key] ?? ctx.fields?.[key]) : ctx.inputs?.[key];
          if (v === undefined || v === "") {
            throw new Error(`step "${step.step_key}": template {{${kind}.${key}}} has no value in run context`);
          }
          return String(v);
        });
    }
    const from = action.value_from;
    if (!from) throw new Error(`step "${step.step_key}": fill action needs value or value_from`);
    if (from.secret) {
      const envName = ctx.secretRefs?.[from.secret];
      if (!envName) {
        throw new Error(`step "${step.step_key}": secret reference "${from.secret}" is not mapped to an environment variable`);
      }
      const value = process.env[envName] ?? this.extraEnv[envName];
      if (value === undefined) {
        throw new Error(`step "${step.step_key}": environment variable ${envName} for secret "${from.secret}" is not set`);
      }
      this.secrets.push(value);
      return value;
    }
    if (from.env) {
      const value = process.env[from.env] ?? this.extraEnv[from.env];
      if (value === undefined) throw new Error(`step "${step.step_key}": env ${from.env} is not set`);
      return value;
    }
    if (from.field) {
      const value = fields[from.field] ?? ctx.fields?.[from.field];
      if (value === undefined || value === "") {
        throw new Error(`step "${step.step_key}": field "${from.field}" was not provided by fixture/extract`);
      }
      return value;
    }
    if (from.input) {
      const value = ctx.inputs?.[from.input];
      if (value === undefined) throw new Error(`step "${step.step_key}": input "${from.input}" was not provided`);
      return String(value);
    }
    throw new Error(`step "${step.step_key}": value_from needs secret, env, input or field`);
  }

  private async act(step: PlanStep, located: Located, value?: string): Promise<void> {
    const kind = step.action.kind;
    const c = located.candidate;
    let args: string[];
    if (located.ref) {
      // Ref from the (container-scoped, when scoped) snapshot: the exact
      // element probe resolved.
      args = kind === "fill"
        ? ["fill", `@${located.ref}`, value ?? ""]
        : ["click", `@${located.ref}`];
    } else if (c.strategy === "test_id" && c.value) {
      // P0-1: act on the scoped CSS selector probe counted, never the
      // global `find testid <value>` first match (scope was lost there).
      const selector = testIdSelector(c.value, located.container);
      args = kind === "fill"
        ? ["fill", selector, value ?? ""] : ["click", selector];
    } else if (c.strategy === "role_name") {
      if (located.container) {
        // probe() returns a scoped-snapshot ref for role_name; without it
        // there is no scoped target, and `find role` would be global.
        throw Object.assign(new Error(
          `step "${step.step_key}": role_name locator resolved in container `
          + `"${located.container}" without a snapshot ref; refusing to fall `
          + "back to a global find"),
        { code: "UNSUPPORTED_SCOPED_LOCATOR" });
      }
      args = kind === "fill"
        ? ["find", "role", c.role ?? "", "fill", value ?? "", "--name", c.name ?? ""]
        : ["find", "role", c.role ?? "", "click", "--name", c.name ?? ""];
      if (c.exact !== false) args.push("--exact");
    } else if (c.strategy === "adapter_native" && c.value) {
      // Scoped descendant CSS selector, or explicit error for non-CSS.
      const selector = scopedNativeSelector(c.value, located.container);
      args = kind === "fill" ? ["fill", selector, value ?? ""] : ["click", selector];
    } else {
      throw new Error(`step "${step.step_key}": unsupported locator strategy "${c.strategy}"`);
    }
    const r = await this.run(args);
    if (r.code !== 0) {
      throw new Error(`step "${step.step_key}" ${kind} failed: ${this.scrub(r.stderr || r.stdout)}`);
    }
  }

  private async extractFields(
    step: PlanStep,
  ): Promise<Record<string, string>> {
    const fields: Record<string, string> = {};
    for (const [field, candidate] of Object.entries(step.action.extract ?? {})) {
      const deadline = Date.now() + this.locateTimeoutMs;
      for (;;) {
        let text: string | undefined;
        try {
          const located = await this.locate([candidate], undefined, step.step_key);
          if (candidate.strategy === "test_id" && candidate.value) {
            const r = await this.run(
              ["get", "text", testIdSelector(candidate.value), "--json"]);
            const data = parseJsonData(r.stdout);
            text = typeof data?.text === "string" ? data.text.trim() : undefined;
          } else if (candidate.strategy === "role_name") {
            if (located.ref) {
              // Use the resolved runtime ref: exact name matching in
              // snapshotRefs ignores icon-font private-use glyphs, whereas
              // agent-browser `find --exact` compares the raw name.
              const r = await this.run(
                ["get", "text", `@${located.ref}`, "--json"]);
              const data = parseJsonData(r.stdout);
              text = typeof data?.text === "string" ? data.text.trim() : undefined;
            } else {
              const args = ["find", "role", candidate.role ?? "", "text",
                "--name", candidate.name ?? ""];
              if (candidate.exact !== false) args.push("--exact");
              const r = await this.run(args);
              text = r.code === 0 ? r.stdout.trim().replace(/^✓\s*/, "") : undefined;
            }
          } else if (candidate.strategy === "scope_semantic" && located.ref) {
            const r = await this.run(
              ["get", "text", `@${located.ref}`, "--json"]);
            const data = parseJsonData(r.stdout);
            text = typeof data?.text === "string" ? data.text.trim() : undefined;
          }
        } catch { text = undefined; }
        if (text) { fields[field] = text; break; }
        if (Date.now() >= deadline) break;
        await new Promise((res) => setTimeout(res, 200));
      }
    }
    return fields;
  }

  private async currentUrl(): Promise<string | undefined> {
    const r = await this.run(["get", "url", "--json"]);
    const data = parseJsonData(r.stdout);
    return typeof data?.url === "string" ? data.url : undefined;
  }

  async execute(plan: ExecutionPlan, context: RunnerContext): Promise<RunnerResult> {
    assertCapabilities(plan.requiredCapabilities, await this.getCapabilities());
    const startedAt = new Date().toISOString();
    const steps: StepResult[] = [];
    const fields: Record<string, string> = {};
    let failure: { code: string; message: string } | undefined;
    for (const step of plan.steps) {
      if (failure || this.cancelled) {
        steps.push({ step_key: step.step_key, status: "SKIPPED", durationMs: 0, evidence: [] });
        continue;
      }
      const t0 = Date.now();
      try {
        let locator: StepResult["locator"];
        if (step.action.kind === "open") {
          const base = context.baseUrl ?? plan.baseUrl ?? "";
          const url = step.action.url
            ?? (step.action.path ? new URL(step.action.path, base.endsWith("/") ? base : `${base}/`).toString() : base);
          if (!url) throw new Error(`step "${step.step_key}": open needs url/path or environment baseUrl`);
          const r = await this.run(["open", url]);
          if (r.code !== 0) throw new Error(`open ${url} failed: ${this.scrub(r.stderr || r.stdout)}`);
        } else if (step.action.kind === "press" && step.action.key) {
          const r = await this.run(["press", step.action.key]);
          if (r.code !== 0) throw new Error(`press ${step.action.key} failed: ${this.scrub(r.stderr || r.stdout)}`);
        } else {
          const located = await this.locate(
            step.locator_candidates, step.scope.container, step.step_key);
          locator = {
            strategy: located.candidate.strategy, matches: located.matches,
            ...(located.globalMatches !== undefined
              ? { globalMatches: located.globalMatches } : {}),
            ...(step.scope.container ? { container: step.scope.container } : {}),
          };
          if (step.action.kind === "click" || step.action.kind === "press") {
            await this.act(step, located);
          } else if (step.action.kind === "fill") {
            await this.act(step, located, this.resolveValue(step, context, fields));
          }
          // wait_visible / assert: unique presence in snapshot is the check.
        }
        const extracted = await this.extractFields(step);
        Object.assign(fields, extracted);
        steps.push({
          step_key: step.step_key, status: "PASSED",
          durationMs: Date.now() - t0, evidence: [],
          ...(locator ? { locator } : {}),
          ...(Object.keys(extracted).length ? { fields: extracted } : {}),
        });
      } catch (e) {
        const err = e as Error & { code?: string };
        failure = { code: err.code ?? "STEP_FAILED", message: this.scrub(err.message) };
        steps.push({
          step_key: step.step_key, status: "FAILED",
          durationMs: Date.now() - t0, evidence: [], error: failure,
        });
      }
    }
    const url = await this.currentUrl().catch(() => undefined);
    try {
      const { text } = await this.snapshotRefs();
      const lines = text.split("\n").map((l) => l.trim())
        .filter((l) => /error|must be|already|invalid|failed|required/i.test(l));
      if (lines.length) {
        fields.page_error_text = capEvidenceText(lines.join(" | "), this.secrets);
      }
    } catch { /* best effort evidence */ }
    await this.captureNetworkError(fields).catch(() => undefined);
    await this.captureEvidence(plan, context).catch((e: Error) => {
      if (!failure) failure = { code: "EVIDENCE_FAILED", message: this.scrub(e.message) };
    });
    return {
      runId: context.runId,
      status: this.cancelled ? "CANCELLED" : failure ? "FAILED" : "PASSED",
      startedAt, finishedAt: new Date().toISOString(), steps,
      evidence: this.evidence,
      ...(failure ? { error: failure } : {}),
      fields, ...(url ? { url } : {}),
    };
  }

  private async captureEvidence(
    plan: ExecutionPlan, context: RunnerContext,
  ): Promise<void> {
    const dir = context.artifactsDir;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    const shot = join(dir, "final.png");
    const r = await this.run(["screenshot", shot, "--json"]);
    if (r.code !== 0) {
      throw new Error(`screenshot failed: ${this.scrub(r.stderr || r.stdout)}`);
    }
    this.evidence.push(createEvidenceReference({
      runId: context.runId, kind: "screenshot", path: shot,
      scenarioId: plan.scenarioId,
      ...(context.projectRoot ? { projectRoot: context.projectRoot } : {}),
    }));
    const { text } = await this.snapshotRefs();
    const snapPath = join(dir, "final.snapshot.txt");
    writeFileSync(snapPath, text);
    this.evidence.push(createEvidenceReference({
      runId: context.runId, kind: "dom_snapshot", path: snapPath,
      scenarioId: plan.scenarioId,
      ...(context.projectRoot ? { projectRoot: context.projectRoot } : {}),
    }));
  }

  async collectEvidence(runId: string): Promise<EvidenceReference[]> {
    return this.evidence.filter((e) => e.runId === runId);
  }

  async cancel(_runId: string): Promise<void> {
    this.cancelled = true;
    await this.run(["close"]).catch(() => undefined);
  }

  async cleanup(_context: RunnerContext): Promise<void> {
    if (this.keepSessionOpen) return;
    await this.run(["close"]).catch(() => undefined);
  }
}
