/**
 * RFC-0002 §3.5 / Step 3: ExplorationSession over the agent-browser
 * CLI. The frozen Phase 1 RunnerAdapter is untouched; this session
 * reuses the same CLI session mechanics (named session, snapshot
 * count-before-act) behind the independent explore protocol.
 *
 * Discipline: every action is adjudicated by the Policy Engine
 * (evaluate -> ALLOW -> consumeAuthorization -> execute); snapshot
 * refs are runtime handles for the resolved element only and never
 * enter Observation semantics, trace details, or draft knowledge.
 */
import { execFile } from "node:child_process";
import {
  browserSessionName, cssStringEscape, parseSnapshotTree,
  resolveSemanticScope, stripIconGlyphs, testIdSelector,
  type LocatorCandidate,
} from "@rift/contracts";
import {
  EXPLORE_ACTION_CATEGORIES,
  type ActionResult, type ExploreAction, type ExploreContext,
  type ExplorationPolicyEngine, type ExplorationPolicyRules,
  type ExplorationSession,
  type ExplorationTrace, type Observation, type PlannedAction,
  type SemanticNode, type TrustedExplorationContext,
} from "./index.js";
import {
  DefaultExplorationPolicyEngine, classifySideEffect,
} from "./policy.js";
import { redactUrl, redactUrlsInText } from "./redact.js";
import type { TraceRecorder } from "./trace.js";

export interface BrowserCommandResult {
  code: number; stdout: string; stderr: string;
}
export type BrowserCommandRunner = (
  args: string[],
) => Promise<BrowserCommandResult>;

export interface AgentBrowserSessionOptions {
  binary?: string;
  env?: Record<string, string>;
  commandTimeoutMs?: number;
  policy?: ExplorationPolicyEngine;
  /** Origins exploration may touch; default: baseUrl origin only. */
  allowedOrigins?: string[];
  plannedActions?: PlannedAction[];
  /** Forwarded to the policy context; see TrustedExplorationContext. */
  plannedMatchMode?: "strict" | "resolved-target";
  /** Project-declared policy rules (environment profile
   *  exploration.policy); forwarded to the policy context. */
  policyRules?: ExplorationPolicyRules;
  /** Secret reference -> env var name (default RIFT_SECRET_<REF>). */
  secretRefs?: Record<string, string>;
  /** Scenario-declared input valueRef allowlist; fill valueRefs not
   *  listed are refused fail-closed (never resolve arbitrary env). */
  allowedInputRefs?: string[];
  traceRecorder?: TraceRecorder;
  /** Human UNKNOWN classification for a paused action, when available. */
  humanClassification?: (
    action: ExploreAction,
    context: TrustedExplorationContext,
  ) => TrustedExplorationContext["humanClassification"];
  /** Step 5: deterministic setup (reused recipes) already drove this
   *  named browser session to the gap's starting page. start() then
   *  resumes it without re-opening baseUrl — a reload would destroy
   *  the authenticated SPA state the reuse setup established. The
   *  current URL/origin is still verified before any observation. */
  resumeExistingSession?: boolean;
  /** Injectable command runner (tests use the fake agent-browser). */
  runCommand?: BrowserCommandRunner;
  now?: () => Date;
}

interface SnapshotNode extends SemanticNode {
  ref: string;
  testId?: string;
}

function decodeSnapshotQuoted(raw: string): string {
  try { return JSON.parse(`"${raw}"`) as string; } catch { return raw; }
}

/**
 * Static visible text is not in agent-browser's JSON refs map (only
 * referenced/interactive ancestors are), but it is present in the
 * snapshot text tree. Surface those lines as read-only observation
 * nodes so the proposer can see business state such as
 * "退款状态：退款处理中"; keep them out of locator nodes so they are
 * never treated as actuation targets.
 */
function parseStaticTextNodes(text: string): SnapshotNode[] {
  const nodes: SnapshotNode[] = [];
  for (const line of text.split("\n")) {
    if (/\[ref=/.test(line)) continue;
    const match = /^\s*-\s+([A-Za-z][\w-]*)\s+"((?:\\.|[^"\\])*)"(.*)$/.exec(line);
    if (!match) continue;
    const rawRole = (match[1] ?? "").toLowerCase();
    if (rawRole !== "statictext" && rawRole !== "text") continue;
    const name = stripIconGlyphs(decodeSnapshotQuoted(match[2] ?? ""));
    if (!name.trim()) continue;
    const hint = /data-testid:([^\s"']+)/.exec(match[3] ?? "")?.[1];
    nodes.push({
      ref: "",
      role: "text",
      accessibleName: name,
      ...(hint ? { testId: hint } : {}),
    });
  }
  return nodes;
}

function parseJsonData(stdout: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
    const data = parsed.data;
    return typeof data === "object" && data !== null
      ? data as Record<string, unknown> : parsed;
  } catch { return undefined; }
}

/** Convert the agent-browser indentation tree into the ref-free
 *  Observation hierarchy. Wrapper nodes (list/listitem/section) are kept
 *  when they carry children so the proposer can see which controls belong
 *  to the same item; visual-only list markers are dropped. Refs/testids
 *  never enter Observation (RFC §2/§3.5). */
function observationTreeFromSnapshot(
  snapshotText: string, fallback: SemanticNode[],
): SemanticNode[] {
  const mapNodes = (nodes: ReturnType<typeof parseSnapshotTree>): SemanticNode[] => {
    const out: SemanticNode[] = [];
    for (const node of nodes) {
      if (node.role === "listmarker") continue;
      const children = mapNodes(node.children);
      if (!node.name && children.length === 0) continue;
      out.push({
        role: node.role === "statictext" ? "text" : node.role,
        ...(node.name ? { accessibleName: node.name } : {}),
        ...(children.length > 0 ? { children } : {}),
      });
    }
    return out;
  };
  const tree = mapNodes(parseSnapshotTree(snapshotText));
  return tree.length > 0 ? tree : fallback;
}

function countSemanticNodes(nodes: SemanticNode[]): number {
  return nodes.reduce((count, node) =>
    count + 1 + countSemanticNodes(node.children ?? []), 0);
}

// CSS selector construction is shared with runner-web via
// @rift/contracts (css-selector.ts) so exploration and deterministic
// regression build byte-identical selectors. Re-exported here for the
// existing explorer surface/tests.
export { cssStringEscape, testIdSelector };

/** Action detail safe for trace: no literal input, no refs. */
function sanitizedAction(action: ExploreAction): Record<string, unknown> {
  return {
    intent: action.intent,
    kind: action.action.kind,
    ...(action.action.path ? { path: redactUrl(action.action.path) } : {}),
    ...(action.action.key ? { key: action.action.key } : {}),
    target: {
      scope: action.target.scope ?? null,
      semantic: action.target.semantic,
      locatorCandidates: action.target.locatorCandidates,
    },
    input: action.input
      ? {
          ...(action.input.valueRef ? { valueRef: action.input.valueRef } : {}),
          ...(action.input.literal !== undefined ? { literal: "<redacted>" } : {}),
        }
      : null,
    expectedSideEffect: action.expectedSideEffect,
  };
}

export class AgentBrowserExplorationSession implements ExplorationSession {
  private readonly options: AgentBrowserSessionOptions;
  private readonly policy: ExplorationPolicyEngine;
  private readonly now: () => Date;
  private context: ExploreContext | undefined;
  private sessionName = "rift-explore";
  private currentUrl = "";
  private observationCount = 0;
  private readonly events: ExplorationTrace["events"] = [];
  private secrets: string[] = [];

  constructor(options: AgentBrowserSessionOptions = {}) {
    this.options = options;
    this.policy = options.policy ?? new DefaultExplorationPolicyEngine();
    this.now = options.now ?? (() => new Date());
  }

  private run(args: string[]): Promise<BrowserCommandResult> {
    if (this.options.runCommand) {
      return this.options.runCommand(["--session", this.sessionName, ...args]);
    }
    const binary = this.options.binary
      ?? process.env.RIFT_AGENT_BROWSER_BIN ?? "agent-browser";
    return new Promise((resolve) => {
      execFile(binary, ["--session", this.sessionName, ...args], {
        timeout: this.options.commandTimeoutMs ?? 30_000,
        env: { ...process.env, ...(this.options.env ?? {}) },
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

  private scrub(text: string): string {
    let out = redactUrlsInText(text);
    for (const secret of this.secrets) {
      if (secret) out = out.replaceAll(secret, "<redacted>");
    }
    return out.trim().slice(0, 500);
  }

  private record(
    type: ExplorationTrace["events"][number]["type"],
    detail: Record<string, unknown>,
  ): void {
    this.events.push({ at: this.now().toISOString(), type, detail });
    this.options.traceRecorder?.record(type, detail);
  }

  /** Origin allowlist check on the framework-read current URL. */
  private originAllowed(url: string): boolean {
    let origin: string | undefined;
    try { origin = new URL(url).origin; } catch { origin = undefined; }
    return origin !== undefined && this.allowedOrigins().includes(origin);
  }

  private allowedOrigins(): string[] {
    if (this.options.allowedOrigins?.length) return this.options.allowedOrigins;
    const base = this.context?.baseUrl ?? "";
    try { return [new URL(base).origin]; } catch { return []; }
  }

  async start(context: ExploreContext): Promise<void> {
    this.context = context;
    this.sessionName = browserSessionName(
      `rift-explore-${context.explorationId}`);
    const origins = this.allowedOrigins();
    let baseOrigin: string | undefined;
    try { baseOrigin = new URL(context.baseUrl).origin; } catch { baseOrigin = undefined; }
    if (!baseOrigin || !origins.includes(baseOrigin)) {
      throw new Error(
        `exploration baseUrl origin ${baseOrigin ?? redactUrl(context.baseUrl)} `
        + "is not in the environment allowlist");
    }
    if (!this.options.resumeExistingSession) {
      const r = await this.run(["open", context.baseUrl]);
      if (r.code !== 0) {
        throw new Error(`open ${redactUrl(context.baseUrl)} failed: ${this.scrub(r.stderr || r.stdout)}`);
      }
    }
    this.currentUrl = await this.readUrl();
    if (!this.originAllowed(this.currentUrl)) {
      throw new Error(
        `exploration landed on unauthorized origin ${redactUrl(this.currentUrl)}; `
        + "refusing to observe or collect page content");
    }
    this.record("observation", {
      phase: this.options.resumeExistingSession ? "resume" : "start",
      url: redactUrl(this.currentUrl), environment: context.environment,
    });
  }

  private async readUrl(): Promise<string> {
    const r = await this.run(["get", "url", "--json"]);
    if (r.code !== 0) {
      throw new Error("browser current URL could not be verified");
    }
    const data = parseJsonData(r.stdout);
    if (typeof data?.url !== "string") {
      throw new Error("browser current URL response is invalid");
    }
    let url: URL;
    try { url = new URL(data.url); } catch {
      throw new Error("browser current URL response is invalid");
    }
    if ((url.protocol !== "http:" && url.protocol !== "https:")
      || url.origin === "null") {
      throw new Error("browser current URL response is invalid");
    }
    return data.url;
  }

  /**
   * Semantic snapshot: role + accessible name (+ container when the
   * snapshot was container-scoped). Refs stay in the returned internal
   * nodes for actuation and are stripped before Observation/trace.
   */
  private async snapshot(container?: string): Promise<{
    nodes: SnapshotNode[]; text: string;
  }> {
    const args = ["snapshot", "--json"];
    if (container) args.push("-s", testIdSelector(container));
    const r = await this.run(args);
    if (r.code !== 0) {
      throw new Error(`snapshot failed: ${this.scrub(r.stderr || r.stdout)}`);
    }
    const data = parseJsonData(r.stdout);
    const refsObj = (data?.refs ?? {}) as Record<string, { role?: string; name?: string }>;
    const text = String(data?.snapshot ?? "");
    // Opportunistic testid hints from snapshot text (fake + real CLI
    // shapes); absence simply means test_id probing falls back to count.
    const testIdByRef = new Map<string, string>();
    for (const line of text.split("\n")) {
      const ref = /\[ref=([^\]]+)\]/.exec(line)?.[1];
      const hint = /data-testid:([^\s"']+)/.exec(line)?.[1];
      if (ref && hint) testIdByRef.set(ref, hint);
    }
    const nodes = Object.entries(refsObj).map(([ref, v]) => {
      const name = v.name ? stripIconGlyphs(String(v.name)) : "";
      return {
        ref,
        role: String(v.role ?? ""),
        ...(name ? { accessibleName: name } : {}),
        ...(container ? { container } : {}),
        ...(testIdByRef.get(ref) ? { testId: testIdByRef.get(ref) } : {}),
      };
    });
    return { nodes, text };
  }

  /** Container-scoped snapshot fail-closed: a model-guessed or stale
   *  container selector that agent-browser rejects yields undefined,
   *  never a thrown error that aborts the exploration loop. Callers
   *  treat it as zero matches / unresolved scope. */
  private async scopedSnapshot(
    container: string,
  ): Promise<{ nodes: SnapshotNode[]; text: string } | undefined> {
    try {
      return await this.snapshot(container);
    } catch {
      return undefined;
    }
  }

  async observe(): Promise<Observation> {
    if (!this.context) throw new Error("exploration session not started");
    // Origin first: an unauthorized page (e.g. cross-origin redirect)
    // must not be observed, snapshotted, or screenshotted (PR #10).
    this.currentUrl = await this.readUrl();
    if (!this.originAllowed(this.currentUrl)) {
      throw new Error(
        `current origin is outside the allowlist (${redactUrl(this.currentUrl)}); `
        + "refusing to collect page content");
    }
    this.observationCount += 1;
    const { nodes, text } = await this.snapshot();
    const observationNodes = [...nodes, ...parseStaticTextNodes(text)];
    const fields: Record<string, string> = {};
    for (const node of observationNodes) {
      if (node.testId && node.accessibleName
        && (node.role === "generic" || node.role === "text")) {
        fields[node.testId] = node.accessibleName;
      }
    }
    let screenshotRef: Observation["screenshotRef"];
    const recorder = this.options.traceRecorder;
    if (recorder) {
      const n = String(this.observationCount).padStart(2, "0");
      recorder.addEvidence(
        "dom_snapshot", "snapshots", `obs-${n}.snapshot.txt`, text);
      const shotName = `obs-${n}.png`;
      const shot = await this.run(
        ["screenshot", recorder.evidencePath("screenshots", shotName), "--json"]);
      if (shot.code === 0) {
        screenshotRef = recorder.registerEvidenceFile(
          "screenshot", "screenshots", shotName);
      }
    }
    // Refs/testids stripped: semantics only (RFC §2/§3.5). Keep the
    // observable accessibility hierarchy (children) so repeating rows /
    // containers are visible to the proposer for scope_semantic anchor
    // selection instead of a flat node bag.
    const flatObservation = observationNodes.map((node) => ({
      role: node.role === "statictext" ? "text" : node.role,
      ...(node.accessibleName ? { accessibleName: node.accessibleName } : {}),
      ...(node.container ? { container: node.container } : {}),
    }));
    const snapshot = observationTreeFromSnapshot(text, flatObservation);
    const observation: Observation = {
      // Display/prompt URL is redacted; this.currentUrl stays real
      // for internal policy/allowlist decisions only.
      url: redactUrl(this.currentUrl),
      snapshot,
      fields,
      ...(screenshotRef ? { screenshotRef } : {}),
      observedAt: this.now().toISOString(),
    };
    this.record("observation", {
      url: observation.url,
      nodeCount: countSemanticNodes(observation.snapshot),
      fields: Object.keys(fields),
    });
    return observation;
  }

  /**
   * Unguided writes may omit scope.container (the declaration is hidden
   * from the proposer). Confirm the resolved target inside the declared
   * planned container so policy can match on a framework-resolved
   * container, never a model guess. Only planned targets with the same
   * action kind/name (and declared role) are considered.
   */
  private async resolveDeclaredContainer(
    action: ExploreAction, node: SnapshotNode, candidate: LocatorCandidate,
  ): Promise<{ node?: SnapshotNode; matches: number }> {
    if (action.target.scope?.container
      || this.options.plannedMatchMode !== "resolved-target") {
      return { node, matches: 1 };
    }
    const name = node.accessibleName ?? action.target.semantic.accessible_name;
    if (!name) return { node, matches: 1 };
    const containers = [...new Set(
      (this.options.plannedActions ?? [])
        .filter((planned) => planned.actionKind === action.action.kind
          && planned.target?.accessibleName === name
          && (planned.target.role === undefined
            || planned.target.role.toLowerCase() === node.role.toLowerCase())
          && planned.target.scope?.container !== undefined)
        .flatMap((planned) => {
          const container = planned.target?.scope?.container;
          return container ? [container] : [];
        }),
    )];
    if (containers.length === 0) return { node, matches: 1 };
    let matched: SnapshotNode | undefined;
    for (const plannedContainer of containers) {
      const scoped = await this.scopedSnapshot(plannedContainer);
      if (!scoped) continue;
      const { nodes, text } = scoped;
      let hits = this.matchCandidate(nodes, candidate, text);
      if (hits.length === 0 && candidate.strategy === "test_id" && candidate.value
        && !nodes.some((n) => n.testId)) {
        const r = await this.run(
          ["get", "count", testIdSelector(candidate.value, plannedContainer), "--json"]);
        const data = parseJsonData(r.stdout);
        const count = typeof data?.count === "number" ? data.count : 0;
        if (count > 1) return { matches: count };
        if (count === 1) {
          hits = [{
            ref: "",
            role: node.role,
            ...(node.accessibleName ? { accessibleName: node.accessibleName } : {}),
            container: plannedContainer,
            testId: candidate.value,
          }];
        }
      }
      if (hits.length > 1) return { matches: hits.length };
      if (hits.length === 1) {
        const hit = hits[0];
        if (matched) return { matches: 2 };
        if (hit) matched = { ...hit, container: plannedContainer };
      }
    }
    // No declared container matched this target: leave container unset
    // so policy rejects a declared-container plan instead of guessing.
    return matched ? { node: matched, matches: 1 } : { node, matches: 1 };
  }

  /** Unguided ambiguous planned write: when a proposed authorized target
   *  name repeats outside its declared hidden container (e.g. real button
   *  inside order-actions + footer decoy with the same name), model-side
   *  locators are globally ambiguous. Resolve the exact pre-declared
   *  target inside the authorized container(s) only; never search outside.
   *  Exactly one match in exactly one declared container wins; multiple
   *  containers/matches stay ambiguous and fail closed. */
  private async resolveAmbiguousPlannedContainer(
    action: ExploreAction,
  ): Promise<{ node?: SnapshotNode; matches: number } | undefined> {
    if (this.options.plannedMatchMode !== "resolved-target"
      || action.target.scope?.container) return undefined;
    const proposedName = action.target.semantic.accessible_name
      ?? action.target.locatorCandidates.find((c) => c.name)?.name;
    const proposedRole = action.target.semantic.role
      ?? action.target.locatorCandidates.find((c) => c.role)?.role;
    if (!proposedName || !proposedRole) return undefined;
    const planned = (this.options.plannedActions ?? []).filter((planned) =>
      planned.actionKind === action.action.kind
      && planned.target?.accessibleName === proposedName
      && planned.target.scope?.container !== undefined
      && (planned.target.role === undefined
        || planned.target.role.toLowerCase() === proposedRole.toLowerCase()));
    if (planned.length === 0) return undefined;
    const containers = [...new Set(planned.flatMap((planned) => {
      const container = planned.target?.scope?.container;
      return container ? [container] : [];
    }))];
    let matched: SnapshotNode | undefined;
    let ambiguous = 0;
    for (const plannedContainer of containers) {
      const scoped = await this.scopedSnapshot(plannedContainer);
      if (!scoped) continue;
      const role = planned.find((planned) =>
        planned.target?.scope?.container === plannedContainer)
        ?.target?.role ?? proposedRole;
      const hits = this.matchCandidate(scoped.nodes, {
        strategy: "role_name", role, name: proposedName, exact: true,
      });
      if (hits.length > 1) ambiguous = Math.max(ambiguous, hits.length);
      else if (hits.length === 1) {
        if (matched) return { matches: 2 };
        matched = { ...(hits[0] as SnapshotNode), container: plannedContainer };
      }
    }
    if (matched) return { node: matched, matches: 1 };
    return ambiguous > 0 ? { matches: ambiguous } : undefined;
  }

  /** Count-before-act resolution over locator candidates in scope. */
  private async locate(action: ExploreAction): Promise<{
    node?: SnapshotNode; matches: number;
  }> {
    const container = action.target.scope?.container;
    let nodes: SnapshotNode[];
    let snapshotText: string | undefined;
    if (container) {
      const scoped = await this.scopedSnapshot(container);
      if (!scoped) return { matches: 0 };
      nodes = scoped.nodes;
      snapshotText = scoped.text;
    } else {
      ({ nodes, text: snapshotText } = await this.snapshot());
    }
    let ambiguous = 0;
    for (const candidate of action.target.locatorCandidates) {
      const hits = this.matchCandidate(nodes, candidate, snapshotText);
      if (hits.length === 1) {
        const hit = hits[0];
        if (hit) {
          return await this.resolveDeclaredContainer(action, hit, candidate);
        }
      }
      if (hits.length > 1) ambiguous = Math.max(ambiguous, hits.length);
      // test_id candidates without snapshot hints: count via selector.
      if (candidate.strategy === "test_id" && candidate.value
        && !nodes.some((n) => n.testId)) {
        const r = await this.run(
          ["get", "count", testIdSelector(candidate.value, container), "--json"]);
        const data = parseJsonData(r.stdout);
        const count = typeof data?.count === "number" ? data.count : 0;
        if (count === 1) {
          return await this.resolveDeclaredContainer(action, {
            ref: "",
            role: action.target.semantic.role,
            ...(action.target.semantic.accessible_name
              ? { accessibleName: action.target.semantic.accessible_name } : {}),
            ...(container ? { container } : {}),
            testId: candidate.value,
          }, candidate);
        }
        if (count > 1) ambiguous = Math.max(ambiguous, count);
      }
    }
    if (ambiguous > 0) {
      const planned = await this.resolveAmbiguousPlannedContainer(action);
      if (planned) return planned;
    }
    return { matches: ambiguous };
  }

  private matchCandidate(
    nodes: SnapshotNode[], candidate: LocatorCandidate,
    snapshotText?: string,
  ): SnapshotNode[] {
    if (candidate.strategy === "role_name") {
      const exact = candidate.exact !== false;
      return nodes.filter((n) =>
        n.role.toLowerCase() === (candidate.role ?? "").toLowerCase()
        && (exact
          ? n.accessibleName === candidate.name
          : (n.accessibleName ?? "").toLowerCase()
            .includes((candidate.name ?? "").toLowerCase())));
    }
    if (candidate.strategy === "test_id") {
      return nodes.filter((n) => n.testId === candidate.value);
    }
    if (candidate.strategy === "scope_semantic" && snapshotText) {
      // List-item semantic scope, same resolver as runner-web so
      // exploration and regression resolve identically.
      const r = resolveSemanticScope(snapshotText, candidate);
      if (r.matches === 1 && r.ref) {
        return nodes.filter((n) => n.ref === r.ref);
      }
      // Ambiguous: return that many placeholder hits so locate()
      // pauses instead of treating it as not-found.
      return Array.from({ length: Math.min(r.matches, 2) }, () => ({
        ref: "", role: candidate.role ?? "",
      }));
    }
    // adapter_native is not an actuation identity for exploration;
    // the LLM must propose role_name/test_id/scope_semantic.
    return [];
  }

  private resolveInput(action: ExploreAction): string {
    if (action.input?.literal !== undefined) return action.input.literal;
    const ref = action.input?.valueRef;
    if (!ref) throw new Error("fill action needs input.literal or input.valueRef");
    const allowed = this.options.allowedInputRefs ?? [];
    if (!allowed.includes(ref)) {
      throw new Error(
        `input valueRef "${ref}" is not declared in scenario input_refs; `
        + "refusing to resolve an undeclared input reference");
    }
    const envName = this.options.secretRefs?.[ref]
      ?? `RIFT_SECRET_${ref.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
    const value = this.options.env?.[envName] ?? process.env[envName];
    if (value === undefined) {
      throw new Error(
        `secret reference "${ref}" is not set in the environment (${envName})`);
    }
    this.secrets.push(value);
    return value;
  }

  async performAction(action: ExploreAction): Promise<ActionResult> {
    if (!this.context) throw new Error("exploration session not started");
    const kind = action.action.kind;
    if (!(kind in EXPLORE_ACTION_CATEGORIES)) {
      const reason = `action kind "${kind}" is not in the Web Explore MVP whitelist`;
      this.record("deny", { action: sanitizedAction(action), reason });
      return { status: "DENIED", reason };
    }
    try {
      this.currentUrl = await this.readUrl();
    } catch {
      const reason = "current browser URL could not be verified; "
        + "pausing without collecting page content";
      this.record("pause", { action: sanitizedAction(action), reason });
      return { status: "PAUSED_FOR_HUMAN", reason };
    }
    if (!this.originAllowed(this.currentUrl)) {
      const reason = `current origin is outside the allowlist (${redactUrl(this.currentUrl)}); paused without collecting page content`;
      this.record("pause", { action: sanitizedAction(action), reason });
      return { status: "PAUSED_FOR_HUMAN", reason };
    }
    // Press binding (PR #10): the verified agent-browser surface has
    // only a page-level `press <key>`; there is no target-level key
    // operation and no verified focus query. A target-scoped press
    // authorization must therefore never be spent on a global key
    // event whose actual recipient (focused element) is unknown.
    // Targeted press pauses fail-closed; untargeted navigation keys
    // remain page-level L-READ, submit-capable keys (Enter) stay
    // UNKNOWN in policy classification.
    if (kind === "press" && action.target.locatorCandidates.length > 0) {
      const reason = "target-level press is not supported by the verified "
        + "agent-browser surface (page-level press only, focus unverified); "
        + "refusing to spend target authorization on a global key event";
      this.record("pause", { action: sanitizedAction(action), reason });
      return { status: "PAUSED_FOR_HUMAN", reason };
    }

    // Resolve the actual target first (count-before-act): policy
    // adjudicates the resolved node, not the LLM's claim.
    let located: { node?: SnapshotNode; matches: number } = { matches: 0 };
    const needsTarget = kind === "click" || kind === "fill"
      || kind === "wait_visible" || kind === "assert";
    if (needsTarget) {
      located = await this.locate(action);
      if (located.matches !== 1 || !located.node) {
        const reason = located.matches > 1
          ? `ambiguous target: ${located.matches} matches in scope; narrow scope or change anchor (never click the first)`
          : "target not found in current snapshot";
        const status = located.matches > 1 ? "PAUSED_FOR_HUMAN" : "FAILED";
        this.record(status === "PAUSED_FOR_HUMAN" ? "pause" : "action", {
          action: sanitizedAction(action), reason, matches: located.matches,
        });
        return { status, reason, matches: located.matches };
      }
    }

    const resolvedTarget: SemanticNode | undefined = located.node
      ? {
          role: located.node.role,
          ...(located.node.accessibleName
            ? { accessibleName: located.node.accessibleName } : {}),
          ...(located.node.container
            ? { container: located.node.container } : {}),
        }
      : undefined;
    const baseContext: TrustedExplorationContext = {
      sessionId: this.sessionName,
      currentUrl: this.currentUrl,
      environment: this.context.environment,
      allowedOrigins: this.allowedOrigins(),
      ...(resolvedTarget ? { resolvedTarget } : {}),
      scenarioAuthorization: this.context.scenarioAuthorization,
      plannedActions: this.options.plannedActions ?? [],
      ...(this.options.plannedMatchMode
        ? { plannedMatchMode: this.options.plannedMatchMode } : {}),
      ...(this.options.policyRules
        ? { policyRules: this.options.policyRules } : {}),
      actualSideEffectLevel: "UNKNOWN",
    };
    baseContext.actualSideEffectLevel =
      classifySideEffect(action, baseContext).level;
    const human = this.options.humanClassification?.(action, baseContext);
    const trusted: TrustedExplorationContext = {
      ...baseContext,
      ...(human ? { humanClassification: human } : {}),
    };

    const decision = await this.policy.evaluate(action, trusted);
    this.record("policy_decision", {
      action: sanitizedAction(action),
      decision: decision.decision,
      ...(decision.decision !== "ALLOW" ? { reason: decision.reason } : {}),
      sideEffectLevel: trusted.actualSideEffectLevel,
    });
    if (decision.decision === "DENY") {
      this.record("deny", { action: sanitizedAction(action), reason: decision.reason });
      return { status: "DENIED", reason: decision.reason, matches: located.matches };
    }
    if (decision.decision === "PAUSE_FOR_HUMAN") {
      this.record("pause", { action: sanitizedAction(action), reason: decision.reason });
      return {
        status: "PAUSED_FOR_HUMAN", reason: decision.reason,
        matches: located.matches,
      };
    }
    const consumed = this.policy.consumeAuthorization(
      decision.authorizationId, action, trusted);
    if (!consumed.ok) {
      const reason = `authorization consumption failed: ${consumed.reason ?? "unknown"}`;
      this.record("deny", { action: sanitizedAction(action), reason });
      return { status: "DENIED", reason, matches: located.matches };
    }

    try {
      await this.execute(action, located.node);
    } catch (e) {
      const reason = this.scrub((e as Error).message);
      this.record("action", {
        action: sanitizedAction(action), status: "FAILED", reason,
      });
      return { status: "FAILED", reason, matches: located.matches };
    }
    try {
      this.currentUrl = await this.readUrl();
    } catch {
      const reason = "post-action browser URL could not be verified; "
        + "pausing without collecting page content";
      this.record("pause", { action: sanitizedAction(action), reason });
      return {
        status: "PAUSED_FOR_HUMAN", reason, matches: located.matches,
      };
    }
    // Post-action origin re-validation FIRST (PR #10): a redirect out
    // of the allowlist pauses exploration, and the unauthorized page
    // is never observed/snapshotted/screenshotted.
    if (!this.originAllowed(this.currentUrl)) {
      const reason = `post-action origin ${redactUrl(this.currentUrl)} is outside the allowlist; paused without collecting page content`;
      this.record("pause", { action: sanitizedAction(action), reason });
      return {
        status: "PAUSED_FOR_HUMAN", reason, matches: located.matches,
      };
    }
    const observation = await this.observe();
    this.record("action", {
      action: sanitizedAction(action), status: "EXECUTED",
      matches: located.matches, url: redactUrl(this.currentUrl),
    });
    return { status: "EXECUTED", matches: located.matches, observation };
  }

  private async execute(
    action: ExploreAction, node: SnapshotNode | undefined,
  ): Promise<void> {
    const kind = action.action.kind;
    let args: string[] | undefined;
    if (kind === "open") {
      const url = new URL(
        action.action.path as string,
        this.currentUrl || this.context?.baseUrl).toString();
      args = ["open", url];
    } else if (kind === "press") {
      if (!action.action.key) throw new Error("press action needs a key");
      args = ["press", action.action.key];
    } else if (kind === "click" || kind === "fill") {
      if (!node) throw new Error(`${kind} action has no resolved target`);
      const target = node.ref
        ? `@${node.ref}`
        : testIdSelector(node.testId as string, node.container);
      args = kind === "fill"
        ? ["fill", target, this.resolveInput(action)]
        : ["click", target];
    }
    // observe / wait_visible / assert: unique presence already proven.
    if (!args) return;
    const r = await this.run(args);
    if (r.code !== 0) {
      throw new Error(`${kind} failed: ${this.scrub(r.stderr || r.stdout)}`);
    }
  }

  async collectTrace(): Promise<ExplorationTrace> {
    return {
      explorationId: this.context?.explorationId ?? "unknown",
      events: [...this.events],
    };
  }

  async close(): Promise<void> {
    this.policy.closeSession(this.sessionName);
    await this.run(["close"]).catch(() => undefined);
  }
}
