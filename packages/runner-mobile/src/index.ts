import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  EvidenceReference, ExecutionPlan, LocatorCandidate, PlanStep, Platform,
  RunnerContext, SnapshotTreeNode,
} from "@rift/contracts";
import { resolveSemanticScopeTree } from "@rift/contracts";
import { createEvidenceReference } from "@rift/evidence";
import {
  assertCapabilities, type AdapterCapabilities, type HealthcheckResult,
  type RunnerAdapter, type RunnerResult, type StepResult,
} from "@rift/runner-protocol";

export const ADAPTER_ID = "mobile.agent-device";

export interface MobileAdapterOptions {
  /** Binary path; default env RIFT_AGENT_DEVICE_BIN or "agent-device". */
  binary?: string;
  env?: Record<string, string>;
  commandTimeoutMs?: number;
  /** How long to poll for a unique semantic match before failing. */
  locateTimeoutMs?: number;
  /** Target platform; context.platform / context.device.platform override
   *  only when this is unset. Non-mobile values are ignored. */
  platform?: Platform;
  /** Device selection passed through as --device/--serial/--udid. */
  deviceId?: string;
  serial?: string;
  udid?: string;
  /** Default app/package/bundle id for `open` steps. */
  app?: string;
}

/** One accessibility node normalized from an agent-device snapshot. */
export interface MobileSnapshotNode {
  ref?: string;
  role: string;
  label: string;
  name?: string;
  text?: string;
  value?: string;
  id?: string;
  /** Raw identifier spellings, kept so countMatches also works on
   *  hand-built nodes that were not run through parseSnapshotNodes. */
  identifier?: string;
  testId?: string;
  container?: string;
  /** Nested accessibility children when the snapshot payload carried a
   *  tree; the same node objects also appear in the flat list returned
   *  by parseSnapshotNodes. Used for scope_semantic anchor resolution. */
  children?: MobileSnapshotNode[];
}

interface CmdResult { code: number; stdout: string; stderr: string; }
interface Located {
  candidate: LocatorCandidate; matches: number; globalMatches?: number;
  node?: MobileSnapshotNode;
}

function parseJson(stdout: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(stdout.trim()) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? parsed as Record<string, unknown> : undefined;
  } catch { return undefined; }
}
function dataOf(stdout: string): Record<string, unknown> | undefined {
  const parsed = parseJson(stdout);
  const data = parsed?.data;
  return typeof data === "object" && data !== null
    ? data as Record<string, unknown> : parsed;
}
function asString(v: unknown): string | undefined {
  if (typeof v === "string" && v !== "") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return undefined;
}

/**
 * Role vocabulary differs per platform (web-style `textbox`/`generic` in
 * recipes vs iOS `text-field`/`static-text`, Android class names), so roles
 * are compared in canonical groups. `heading` folds into static-text:
 * headings surface as static text in mobile accessibility trees.
 */
export function normalizeRole(role: string): string {
  let r = role.trim().toLowerCase();
  if (r.includes(".")) r = r.slice(r.lastIndexOf(".") + 1);
  r = r.replace(/^xcui-element-type-/, "").replace(/[\s_]+/g, "-");
  const groups: Record<string, string> = {
    textbox: "textbox", "text-field": "textbox", textfield: "textbox",
    edittext: "textbox", "edit-text": "textbox", "text-input": "textbox",
    "secure-text-field": "textbox", "search-field": "textbox",
    input: "textbox",
    "static-text": "static-text", text: "static-text",
    generic: "static-text", label: "static-text", heading: "static-text",
    textview: "static-text",
    button: "button", btn: "button",
  };
  return groups[r] ?? r;
}

const CHILD_KEYS = ["children", "nodes", "elements", "items", "tree", "refs"] as const;

function nodeFrom(
  raw: Record<string, unknown>, inheritedContainer: string | undefined,
  refHint?: string,
): MobileSnapshotNode | undefined {
  // Real agent-device 0.22.6 Android snapshots carry both the widget
  // class (`type`, e.g. com.meizu.common.widget.SearchEditText) and a
  // semantic `kind` (text-field / button / text). Prefer role/kind so
  // OEM widget classes still match the recipe role vocabulary; fall back
  // to the raw type for older/flat payloads.
  const role = asString(raw.role) ?? asString(raw.kind)
    ?? asString(raw.type ?? raw.elementType ?? raw.class);
  const label = asString(
    raw.label ?? raw.name ?? raw.accessibilityLabel ?? raw.title);
  const text = asString(raw.text ?? raw.visible_text ?? raw.visibleText);
  const id = asString(
    raw.id ?? raw.identifier ?? raw.testId ?? raw.test_id
    ?? raw.accessibilityId ?? raw.accessibilityIdentifier);
  const ref = asString(raw.ref) ?? refHint;
  const value = asString(raw.value);
  const rawContainer = raw.container ?? raw.scope ?? raw.containerId
    ?? raw.parentId;
  const container = asString(rawContainer)
    ?? (typeof rawContainer === "object" && rawContainer !== null
      ? asString((rawContainer as Record<string, unknown>).id
        ?? (rawContainer as Record<string, unknown>).label)
      : undefined)
    ?? inheritedContainer;
  if (!role && !label && !text && !id && !ref) return undefined;
  return {
    ...(ref ? { ref } : {}),
    role: role ?? "",
    label: label ?? text ?? "",
    ...(asString(raw.name) ? { name: asString(raw.name) } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(value !== undefined ? { value } : {}),
    ...(id ? { id } : {}),
    ...(asString(raw.identifier) ? { identifier: asString(raw.identifier) } : {}),
    ...(asString(raw.testId) ? { testId: asString(raw.testId) } : {}),
    ...(container ? { container } : {}),
  };
}

/**
 * Normalize an agent-device snapshot payload into a flat node list.
 *
 * REAL-DEVICE SHAPE (verified 2026-12-22): agent-device 0.22.6 on a
 * Meizu MX6 (Android 7.1.1) returns
 * `{success:true,data:{nodes:[{index,type,kind,label,value,identifier,
 * rect,parentIndex,ref,...}],appBundleId,...}}` — a flat list whose
 * semantic spelling is `kind` and widget class is `type`. No container
 * field is emitted; `--scope` is handled by the CLI. iOS and other node
 * shapes remain unverified. The parser is deliberately tolerant:
 * recursively collects nodes from `data.nodes` / `elements` / `refs`
 * (array or ref-keyed object) / `tree` / `children` / `items`, accepts
 * nested `children`, and reads node fields under their common spellings
 * (ref/id/identifier/testId/role/kind/label/name/text/value/container).
 * A parent node's id is inherited as its children's container when they
 * declare none, so scope filtering works on nested trees as well as flat
 * lists.
 */
export function parseSnapshotNodes(data: unknown): MobileSnapshotNode[] {
  const out: MobileSnapshotNode[] = [];
  const visit = (
    value: unknown, inheritedContainer: string | undefined,
    parent: MobileSnapshotNode | undefined,
  ): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, inheritedContainer, parent);
      return;
    }
    if (typeof value !== "object" || value === null) return;
    const raw = value as Record<string, unknown>;
    const node = nodeFrom(raw, inheritedContainer);
    if (node) {
      out.push(node);
      if (parent) {
        parent.children ??= [];
        parent.children.push(node);
      }
    }
    // Children of an identified node belong to its container scope.
    // Wrapper objects without a node pass their parent through, so the
    // preserved hierarchy reflects element nesting, not payload shape.
    const childContainer = node?.id ?? inheritedContainer;
    const childParent = node ?? parent;
    for (const key of CHILD_KEYS) {
      const child = raw[key];
      if (Array.isArray(child)) {
        for (const item of child) visit(item, childContainer, childParent);
      } else if (typeof child === "object" && child !== null) {
        if (key === "refs") {
          // Ref-keyed map: { e1: { role, label }, ... }
          for (const [ref, entry] of Object.entries(
            child as Record<string, unknown>)) {
            if (typeof entry === "object" && entry !== null) {
              const refNode = nodeFrom(
                entry as Record<string, unknown>, childContainer, ref);
              if (refNode) {
                out.push(refNode);
                if (childParent) {
                  childParent.children ??= [];
                  childParent.children.push(refNode);
                }
              }
            }
          }
        } else {
          visit(child, childContainer, childParent);
        }
      }
    }
    // { success, data: { ... } } envelope.
    if (typeof raw.data === "object" && raw.data !== null
      && !Array.isArray(raw.data)) {
      visit(raw.data, inheritedContainer, parent);
    }
  };
  visit(data, undefined, undefined);
  return out;
}

function eqField(actual: string | undefined, expected: string): boolean {
  return actual !== undefined
    && actual.toLowerCase() === expected.toLowerCase();
}
function nodeIds(node: MobileSnapshotNode): string[] {
  return [node.id, node.identifier, node.testId]
    .filter((v): v is string => v !== undefined);
}
/** Android accessibility identifiers are `package:id/name`; mobile
 *  recipes author the resource name (`username`, `session-user`, ...),
 *  so accept exact equality or the `:id/<name>` suffix. */
function idMatches(ids: string[], expected: string): boolean {
  const want = expected.toLowerCase();
  return ids.some((id) => {
    const have = id.toLowerCase();
    return have === want || have.endsWith(`:id/${want}`);
  });
}
function nodeNames(node: MobileSnapshotNode): string[] {
  return [...new Set([node.label, node.name, node.text, node.value]
    .filter((v): v is string => v !== undefined && v !== ""))];
}

function unescapeSelectorValue(value: string): string {
  return value.replace(
    /\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|.)/g,
    (_all, esc: string) => {
      if (esc[0] === "x" && esc.length === 3) {
        return String.fromCharCode(parseInt(esc.slice(1), 16));
      }
      if (esc[0] === "u" && esc.length === 5) {
        return String.fromCharCode(parseInt(esc.slice(1), 16));
      }
      if (esc === "n") return "\n";
      if (esc === "r") return "\r";
      if (esc === "t") return "\t";
      return esc;
    });
}

/** Parse an agent-device selector: `role=button label="Continue" id="x"`. */
export function parseNativeSelector(
  selector: string,
): Array<{ key: string; value: string }> {
  const terms: Array<{ key: string; value: string }> = [];
  const re = /([A-Za-z][\w-]*)=(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|(\S+))/g;
  for (const m of selector.matchAll(re)) {
    const value = unescapeSelectorValue(m[2] ?? m[3] ?? m[4] ?? "");
    terms.push({ key: (m[1] ?? "").toLowerCase(), value });
  }
  return terms;
}

function matchesNative(node: MobileSnapshotNode, selector: string): boolean {
  const terms = parseNativeSelector(selector);
  if (terms.length === 0) {
    // Bare @ref or plain text anchor.
    if (selector.startsWith("@")) {
      return node.ref === selector || node.ref === selector.slice(1);
    }
    return nodeNames(node).some((n) => eqField(n, selector));
  }
  return terms.every(({ key, value }) => {
    switch (key) {
      case "role":
        return normalizeRole(node.role) === normalizeRole(value);
      case "label": case "name":
        return eqField(node.label, value) || eqField(node.name, value);
      case "id": case "identifier": case "testid": case "test-id":
        return idMatches(nodeIds(node), value);
      case "text":
        return eqField(node.text, value) || eqField(node.label, value);
      case "value":
        return eqField(node.value, value) || eqField(node.text, value)
          || eqField(node.label, value);
      case "ref":
        return node.ref === value || node.ref === `@${value}`;
      default:
        return false;
    }
  });
}

export function nodeMatches(
  node: MobileSnapshotNode, candidate: LocatorCandidate,
): boolean {
  switch (candidate.strategy) {
    case "role_name": {
      if (candidate.role
        && normalizeRole(node.role) !== normalizeRole(candidate.role)) {
        return false;
      }
      const name = candidate.name ?? candidate.description;
      if (!name) return true;
      const names = nodeNames(node);
      return candidate.exact === false
        ? names.some((n) => n.toLowerCase().includes(name.toLowerCase()))
        : names.some((n) => eqField(n, name));
    }
    case "test_id":
      return candidate.value !== undefined
        && idMatches(nodeIds(node), candidate.value);
    case "scope_semantic":
      // Contextual strategy (aligned with web): description is the exact
      // anchor name and role/name identify the target inside the
      // anchor's item block, so no single node "matches" on its own.
      // Use resolveMobileSemanticScope / countMatches over the snapshot.
      return false;
    case "adapter_native":
      return candidate.value !== undefined
        && matchesNative(node, candidate.value);
    default:
      return false;
  }
}

export interface MobileSemanticScopeResult {
  /** 1 = unique (node set), 0 = not found, >1 = ambiguous. */
  matches: number;
  node?: MobileSnapshotNode;
  anchorMatches: number;
  via?: "container" | "repeating-unit";
}

function isMobileTarget(
  node: MobileSnapshotNode, candidate: LocatorCandidate,
): boolean {
  if (!candidate.role
    || normalizeRole(node.role) !== normalizeRole(candidate.role)) {
    return false;
  }
  if (candidate.name === undefined) return true;
  const names = nodeNames(node);
  return candidate.exact === false
    ? names.some((n) => n.toLowerCase().includes(candidate.name?.toLowerCase() ?? ""))
    : names.some((n) => eqField(n, candidate.name ?? ""));
}

/** Tree node name: prefer the field that actually carries the anchor
 *  or target name (label/text/value spellings vary by platform). */
function treeName(
  node: MobileSnapshotNode, candidate: LocatorCandidate,
): string {
  const names = nodeNames(node);
  if (candidate.description
    && names.some((n) => eqField(n, candidate.description ?? ""))) {
    return candidate.description.toLowerCase();
  }
  if (candidate.name
    && names.some((n) => eqField(n, candidate.name ?? ""))) {
    return candidate.name.toLowerCase();
  }
  return (node.label || node.text || node.value || node.name || "")
    .toLowerCase();
}

/**
 * Resolve `scope_semantic` with the web definition (design doc
 * locator-semantic-scope.md): `description` is the exact accessible
 * name of a stable anchor (item title), `role` (+ optional exact
 * `name`) identifies the target inside the anchor's item block.
 * Duplicate anchors / 0 or >1 targets fail closed, never first-match.
 *
 * Snapshot shapes, in order:
 *  1. Nested tree (children preserved by parseSnapshotNodes): the
 *     shared contracts resolver runs over the converted tree, so
 *     container and repeating-sibling-unit semantics are identical
 *     to web.
 *  2. Flat list with container groups: anchor and target sharing a
 *     container value form the item block.
 *  3. Flat sequence without containers: nodes become sibling roots
 *     and the shared repeating-unit rule applies (title/button/title/
 *     button). A lone anchor+target pair with no repetition and no
 *     container is not evidence of belonging and does not resolve.
 * Mobile name matching is case-insensitive (as elsewhere in this
 * adapter); anchor matching is exact, never substring.
 */
export function resolveMobileSemanticScope(
  nodes: MobileSnapshotNode[], candidate: LocatorCandidate,
): MobileSemanticScopeResult {
  const anchorText = candidate.description;
  if (!anchorText || !candidate.role) return { matches: 0, anchorMatches: 0 };
  const anchors = nodes.filter(
    (n) => nodeNames(n).some((name) => eqField(name, anchorText)));
  if (anchors.length === 0) return { matches: 0, anchorMatches: 0 };
  if (anchors.length > 1) {
    return { matches: anchors.length, anchorMatches: anchors.length };
  }
  const anchor = anchors[0] as MobileSnapshotNode;

  const hasTree = nodes.some((n) => (n.children?.length ?? 0) > 0);
  if (hasTree) {
    const childSet = new Set<MobileSnapshotNode>();
    for (const n of nodes) for (const c of n.children ?? []) childSet.add(c);
    const byRef = new Map<string, MobileSnapshotNode>();
    let seq = 0;
    const convert = (n: MobileSnapshotNode, depth: number): SnapshotTreeNode => {
      const ref = n.ref ?? `__mobile_${seq++}`;
      byRef.set(ref, n);
      const tree: SnapshotTreeNode = {
        role: normalizeRole(n.role),
        name: treeName(n, candidate),
        ref, depth, children: [],
      };
      tree.children = (n.children ?? []).map((c) => {
        const child = convert(c, depth + 1);
        child.parent = tree;
        return child;
      });
      return tree;
    };
    const roots = nodes.filter((n) => !childSet.has(n)).map((n) => convert(n, 0));
    const r = resolveSemanticScopeTree(roots, {
      ...candidate,
      role: normalizeRole(candidate.role),
      description: anchorText.toLowerCase(),
      ...(candidate.name !== undefined
        ? { name: candidate.name.toLowerCase() } : {}),
    }, { excludeRootContainer: true });
    const node = r.ref ? byRef.get(r.ref) : undefined;
    return {
      matches: r.matches, anchorMatches: r.anchorMatches,
      ...(r.matches === 1 && node ? { node } : {}),
      ...(r.via ? { via: r.via } : {}),
    };
  }

  // Flat container group: the anchor's container is the item block.
  if (anchor.container) {
    const targets = nodes.filter((n) => n !== anchor
      && n.container === anchor.container && isMobileTarget(n, candidate));
    if (targets.length === 1) {
      return {
        matches: 1, node: targets[0], anchorMatches: 1, via: "container",
      };
    }
    if (targets.length > 1) {
      return { matches: targets.length, anchorMatches: 1 };
    }
    // No target in the anchor's group: fall through to the sequence
    // rule (split header/title layouts carry different containers).
  }

  // Flat sequence: sibling roots + shared repeating-unit resolution.
  const byRef = new Map<string, MobileSnapshotNode>();
  const roots: SnapshotTreeNode[] = nodes.map((n, i) => {
    const ref = n.ref ?? `__mobile_${i}`;
    byRef.set(ref, n);
    return {
      role: normalizeRole(n.role),
      name: treeName(n, candidate),
      ref, depth: 0, children: [],
    };
  });
  // Synthetic root so the flat sequence is one sibling list, exactly
  // like items under a web list container.
  const root: SnapshotTreeNode = {
    role: "list", name: "", depth: 0, children: roots,
  };
  for (const child of roots) child.parent = root;
  const r = resolveSemanticScopeTree([root], {
    ...candidate,
    role: normalizeRole(candidate.role),
    description: anchorText.toLowerCase(),
    ...(candidate.name !== undefined
      ? { name: candidate.name.toLowerCase() } : {}),
  }, { excludeRootContainer: true });
  const node = r.ref ? byRef.get(r.ref) : undefined;
  return {
    matches: r.matches, anchorMatches: r.anchorMatches,
    ...(r.matches === 1 && node ? { node } : {}),
    ...(r.via ? { via: r.via } : {}),
  };
}

/** Count candidate matches, optionally restricted to a scope container. */
export function countMatches(
  nodes: MobileSnapshotNode[], candidate: LocatorCandidate,
  container?: string,
): number {
  const scoped = container
    ? nodes.filter((n) => n.container === container) : nodes;
  if (candidate.strategy === "scope_semantic") {
    return resolveMobileSemanticScope(scoped, candidate).matches;
  }
  return scoped.filter((n) => nodeMatches(n, candidate)).length;
}

function quote(value: string): string {
  // Escape backslash/quote and every C0 control character (plus DEL) so
  // a label/id cannot terminate the quoted term or inject extra selector
  // terms. The internal parser and the fake-device fixture decode
  // \n/\r/\t and \xHH identically (decoy-tested); whether the real
  // agent-device CLI decodes them the same way is unverified — a CLI
  // that decoded \n as the letter n could match a decoy element on the
  // extract path, so this is not claimed fail-closed until verified on
  // a real device.
  let escaped = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) as number;
    if (ch === "\\") escaped += "\\\\";
    else if (ch === '"') escaped += '\\"';
    else if (ch === "\n") escaped += "\\n";
    else if (ch === "\r") escaped += "\\r";
    else if (ch === "\t") escaped += "\\t";
    else if (code <= 0x1f || code === 0x7f) {
      escaped += `\\x${code.toString(16).padStart(2, "0")}`;
    } else escaped += ch;
  }
  return `"${escaped}"`;
}

/** Bare role term only for the safe charset; anything else is quoted so
 *  a crafted role cannot inject additional selector terms. */
function roleTerm(role: string): string {
  return /^[A-Za-z][\w-]*$/.test(role) ? `role=${role}` : `role=${quote(role)}`;
}

/** Build the agent-device selector used for press/fill/get. */
export function buildMobileSelector(candidate: LocatorCandidate): string {
  switch (candidate.strategy) {
    case "role_name": {
      const terms: string[] = [];
      if (candidate.role) terms.push(roleTerm(candidate.role));
      const name = candidate.name ?? candidate.description;
      if (name) terms.push(`label=${quote(name)}`);
      if (terms.length === 0) {
        throw new Error("role_name candidate needs role or name");
      }
      return terms.join(" ");
    }
    case "test_id":
      if (!candidate.value) throw new Error("test_id candidate needs value");
      return `id=${quote(candidate.value)}`;
    case "adapter_native":
      if (!candidate.value) {
        throw new Error("adapter_native candidate needs value");
      }
      return candidate.value;
    case "scope_semantic":
      // No agent-device selector expresses anchor scope; building
      // text=<anchor> would act on the anchor itself. Resolution is
      // snapshot-based (resolveMobileSemanticScope) and act/extract
      // use the resolved runtime @ref only.
      throw new Error(
        "scope_semantic has no agent-device selector; resolve it from "
        + "the snapshot to a runtime @ref (anchor description + role/name)");
    default:
      throw new Error(`unsupported locator strategy "${candidate.strategy}"`);
  }
}

/**
 * Mobile adapter over the agent-device CLI (RFC §6.6, Phase 5). No SDK
 * dependency: the CLI is invoked as a subprocess per command, in a named
 * session per run, with --platform/--device/--serial/--udid selection.
 * Semantic locators are uniqueness-checked from a snapshot BEFORE acting
 * (§4.4): agent-device mutating commands fail AMBIGUOUS_MATCH on duplicates,
 * but RIFT counts first anyway and never presses the first of several.
 *
 * Verified on a physical Android device (Meizu MX6, Android 7.1.1,
 * agent-device 0.22.6): open, full-tree snapshot (not interactive-only),
 * kind-based role_name/test_id match, package-qualified id matching and
 * @ref extraction, press @ref, fill --settle, back navigation, screenshot
 * and evidence capture; demo-shop checkout.happy_path passed against the
 * fixture app. iOS and real-device scope_semantic remain unverified; the
 * deterministic fake CLI still covers CI. See README for prerequisites.
 */
export class AgentDeviceMobileAdapter implements RunnerAdapter {
  private readonly binary: string;
  private readonly extraEnv: Record<string, string>;
  private readonly commandTimeoutMs: number;
  private readonly locateTimeoutMs: number;
  private readonly optPlatform?: "ios" | "android";
  private readonly optDeviceId?: string;
  private readonly optSerial?: string;
  private readonly optUdid?: string;
  private readonly optApp?: string;
  private session = "rift";
  private platform?: "ios" | "android";
  private deviceId?: string;
  private serial?: string;
  private udid?: string;
  private evidence: EvidenceReference[] = [];
  private secrets: string[] = [];
  /** Password/token-like secret values: scrubbed even from extracted
   *  evidence fields. Plain identifiers (e.g. username) are legitimate
   *  evidence (session_user_id) and must survive extraction. */
  private sensitiveSecrets: string[] = [];
  private cancelled = false;

  constructor(options: MobileAdapterOptions = {}) {
    this.binary = options.binary
      ?? process.env.RIFT_AGENT_DEVICE_BIN ?? "agent-device";
    this.extraEnv = options.env ?? {};
    this.commandTimeoutMs = options.commandTimeoutMs ?? 30_000;
    this.locateTimeoutMs = options.locateTimeoutMs
      ?? Number(process.env.RIFT_LOCATE_TIMEOUT_MS ?? 5_000);
    this.optPlatform = options.platform === "ios"
      || options.platform === "android" ? options.platform : undefined;
    this.optDeviceId = options.deviceId;
    this.optSerial = options.serial;
    this.optUdid = options.udid;
    this.optApp = options.app;
    this.applySelection(undefined);
  }

  /** Options win; context (environment profile) fills the gaps. */
  private applySelection(context: RunnerContext | undefined): void {
    const ctxPlatform = context?.device?.platform
      ?? (context?.platform === "ios" || context?.platform === "android"
        ? context.platform : undefined);
    this.platform = this.optPlatform ?? ctxPlatform ?? this.platform;
    this.deviceId = this.optDeviceId ?? context?.device?.id ?? this.deviceId;
    this.serial = this.optSerial ?? context?.device?.serial ?? this.serial;
    this.udid = this.optUdid ?? context?.device?.udid ?? this.udid;
  }

  private scrub(text: string): string {
    return this.scrubLong(text).trim().slice(0, 500);
  }
  private scrubLong(text: string): string {
    let out = text;
    for (const secret of this.secrets) {
      if (secret) out = out.replaceAll(secret, "<redacted>");
    }
    return out;
  }

  private run(
    args: string[], opts: { session?: boolean; json?: boolean } = {},
  ): Promise<CmdResult> {
    const full = [...args];
    if (opts.session !== false) {
      // Global flags go after the subcommand (agent-device 0.22.6 surface).
      full.push("--session", this.session);
      if (this.platform) full.push("--platform", this.platform);
      if (this.platform === "ios" && this.udid) {
        full.push("--udid", this.udid);
      } else if (this.platform === "android" && this.serial) {
        full.push("--serial", this.serial);
      } else if (this.serial) full.push("--serial", this.serial);
      else if (this.udid) full.push("--udid", this.udid);
      else if (this.deviceId) full.push("--device", this.deviceId);
    }
    if (opts.json) full.push("--json");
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
    this.session = `rift-${context.runId}`.replace(/[^A-Za-z0-9_-]/g, "-");
    this.cancelled = false;
    this.applySelection(context);
    if (context.artifactsDir) mkdirSync(context.artifactsDir, { recursive: true });
    const health = await this.healthcheck();
    if (!health.ok) throw new Error(health.message ?? "agent-device unavailable");
  }

  async healthcheck(): Promise<HealthcheckResult> {
    const r = await this.run(["--version"], { session: false });
    if (r.code !== 0) {
      return {
        ok: false,
        message: `agent-device binary "${this.binary}" not runnable: ${this.scrub(r.stderr || r.stdout) || "spawn failed"} (set RIFT_AGENT_DEVICE_BIN)`,
      };
    }
    const version = r.stdout.trim();
    // Device presence is reported honestly but is not a health failure:
    // a run may still target a device that appears later / via options.
    const devices = await this.run(["devices"], { session: false, json: true });
    if (devices.code !== 0) {
      return {
        ok: true,
        message: `${version}; devices unavailable: ${this.scrub(devices.stderr || devices.stdout) || "devices command failed"}`,
      };
    }
    const list = dataOf(devices.stdout)?.devices;
    const count = Array.isArray(list) ? list.length : undefined;
    return {
      ok: true,
      message: count === undefined
        ? `${version}; device list shape unrecognized`
        : `${version}; devices: ${count}`
          + (count === 0
            ? " (no device/simulator listed — a real run needs an iOS simulator/device via Mac+Xcode or cloud, or an Android emulator/device via adb)"
            : ""),
    };
  }

  async getCapabilities(): Promise<AdapterCapabilities> {
    return {
      semantic_locator: true, screenshot: true, trace: false,
      network_capture: false, video_recording: false,
      parallel_execution: false, device: true,
    };
  }

  private async snapshot(container?: string): Promise<{
    nodes: MobileSnapshotNode[]; text: string; raw: unknown;
  }> {
    // Full accessibility tree, not `-i` (interactive only): real Android
    // `-i` drops non-clickable headings and static text such as
    // 登录 / session-user / order-id / order-status that recipes assert
    // and extract as business-state evidence.
    const args = ["snapshot"];
    if (container) args.push("--scope", container);
    const r = await this.run(args, { json: true });
    if (r.code !== 0) {
      throw new Error(`snapshot failed: ${this.scrub(r.stderr || r.stdout)}`);
    }
    const parsed = parseJson(r.stdout);
    const data = dataOf(r.stdout);
    return {
      nodes: parseSnapshotNodes(parsed ?? r.stdout),
      text: typeof data?.snapshot === "string" ? data.snapshot : r.stdout.trim(),
      raw: parsed ?? r.stdout,
    };
  }

  /** Nodes in scope: prefer the CLI-scoped snapshot, fall back to filtering
   *  an unscoped snapshot by the nodes' container field. */
  private async scopedNodes(
    container: string, globalNodes: MobileSnapshotNode[],
  ): Promise<MobileSnapshotNode[]> {
    try {
      const { nodes } = await this.snapshot(container);
      const inContainer = nodes.filter((n) => n.container === container);
      // Flat lists carry container fields (filter is exact); nested trees
      // may not, in which case the CLI already scoped the snapshot.
      return inContainer.length > 0 ? inContainer : nodes;
    } catch {
      return globalNodes.filter((n) => n.container === container);
    }
  }

  /**
   * Resolve a step's locator candidates to exactly one element (G1, §4.4).
   * Candidates are tried in order; a later candidate may disambiguate an
   * earlier ambiguous one. Matches are counted from a snapshot BEFORE any
   * mutating command; ambiguity is never resolved by pressing the first.
   */
  private async locate(
    candidates: LocatorCandidate[], container: string | undefined,
    stepKey: string,
  ): Promise<Located> {
    const deadline = Date.now() + this.locateTimeoutMs;
    let ambiguous: { candidate: LocatorCandidate; matches: number } | undefined;
    let lastSnapshotError: string | undefined;
    for (;;) {
      ambiguous = undefined;
      let globalNodes: MobileSnapshotNode[] | undefined;
      try {
        globalNodes = (await this.snapshot()).nodes;
        lastSnapshotError = undefined;
      } catch (e) {
        lastSnapshotError = (e as Error).message;
      }
      if (globalNodes) {
        const scoped = container
          ? await this.scopedNodes(container, globalNodes) : globalNodes;
        for (const candidate of candidates) {
          const resolved = candidate.strategy === "scope_semantic"
            ? resolveMobileSemanticScope(scoped, candidate) : undefined;
          const matches = resolved?.matches
            ?? countMatches(scoped, candidate);
          const globalMatches = container
            ? countMatches(globalNodes, candidate) : undefined;
          if (matches === 1) {
            return {
              candidate, matches,
              node: resolved?.node
                ?? scoped.find((n) => nodeMatches(n, candidate)),
              ...(globalMatches !== undefined ? { globalMatches } : {}),
            };
          }
          if (matches > 1 && !ambiguous) ambiguous = { candidate, matches };
        }
      }
      if (Date.now() >= deadline) break;
      await new Promise((res) => setTimeout(res, 200));
    }
    if (ambiguous) {
      const c = ambiguous.candidate;
      const desc = c.strategy === "role_name"
        ? `role=${c.role} name="${c.name}"`
        : c.strategy === "scope_semantic"
          ? `scope_semantic description="${c.description ?? ""}" role=${c.role ?? ""}`
            + `${c.name ? ` name="${c.name}"` : ""}`
          : `${c.strategy}="${c.value ?? c.description ?? ""}"`;
      throw Object.assign(new Error(
        `ambiguous locator for step "${stepKey}": ${desc} matched ${ambiguous.matches} elements`
        + `${container ? ` in container "${container}"` : " (no scope container)"}`
        + "; refusing to press the first (RFC §4.4/G1) — add scope.container, a unique test_id candidate, or a narrower scope_semantic anchor/name"),
      { code: "AMBIGUOUS_LOCATOR" });
    }
    throw Object.assign(new Error(
      `no element matched step "${stepKey}" locators`
      + `${container ? ` in container "${container}"` : ""} within ${this.locateTimeoutMs}ms`
      + (lastSnapshotError ? ` (last snapshot error: ${lastSnapshotError})` : "")),
    { code: "LOCATOR_NOT_FOUND" });
  }

  private resolveValue(step: PlanStep, ctx: RunnerContext): string {
    const action = step.action;
    if (action.value !== undefined) return action.value;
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
      if (/pass|token|secret|credential/i.test(from.secret)) {
        this.sensitiveSecrets.push(value);
      }
      return value;
    }
    if (from.env) {
      const value = process.env[from.env] ?? this.extraEnv[from.env];
      if (value === undefined) throw new Error(`step "${step.step_key}": env ${from.env} is not set`);
      return value;
    }
    if (from.input) {
      const value = ctx.inputs?.[from.input];
      if (value === undefined) throw new Error(`step "${step.step_key}": input "${from.input}" was not provided`);
      return String(value);
    }
    throw new Error(`step "${step.step_key}": value_from needs secret, env or input`);
  }

  private async act(step: PlanStep, located: Located, value?: string): Promise<void> {
    const kind = step.action.kind;
    // A scoped-unique element may still match several elements globally
    // (e.g. two 提交订单 buttons), so its bare selector is ambiguous at the
    // CLI: real agent-device would fail AMBIGUOUS_MATCH, and RIFT must
    // never send a press it knows matches more than one element (§4.4).
    // Act on the runtime @ref from the scoped snapshot instead (never
    // stored knowledge); fall back to the selector only when it is
    // globally unique, and refuse otherwise.
    const ref = located.node?.ref;
    let target: string;
    if (ref) {
      target = ref.startsWith("@") ? ref : `@${ref}`;
    } else if ((located.globalMatches ?? located.matches) > 1) {
      throw Object.assign(new Error(
        `step "${step.step_key}": locator is unique in scope but matches `
        + `${located.globalMatches} elements globally and the snapshot `
        + "carried no @ref to act on; refusing to send an ambiguous "
        + "selector (RFC §4.4/G1) — add a unique test_id candidate"),
      { code: "AMBIGUOUS_LOCATOR" });
    } else if (located.candidate.strategy === "scope_semantic") {
      throw Object.assign(new Error(
        `step "${step.step_key}": scope_semantic resolved from the `
        + "snapshot without a runtime @ref, and no agent-device selector "
        + "expresses anchor scope; refusing to act on a selector that "
        + "would target the anchor or a same-name element (RFC §4.4/G1)"),
      { code: "UNSUPPORTED_SCOPED_LOCATOR" });
    } else {
      target = buildMobileSelector(located.candidate);
    }
    const args = kind === "fill"
      ? ["fill", target, value ?? "", "--settle"]
      : ["press", target, "--settle"];
    const r = await this.run(args);
    if (r.code !== 0) {
      throw new Error(
        `step "${step.step_key}" ${kind} failed: ${this.scrub(r.stderr || r.stdout)}`);
    }
  }

  private async extractFields(
    step: PlanStep,
  ): Promise<Record<string, string>> {
    const fields: Record<string, string> = {};
    for (const [field, candidate] of Object.entries(step.action.extract ?? {})) {
      let text: string | undefined;
      try {
        const located = await this.locate([candidate], undefined, step.step_key);
        const deadline = Date.now() + this.locateTimeoutMs;
        for (;;) {
          // Read the resolved runtime @ref when available: real Android
          // identifiers are package-qualified (`pkg:id/name`) while
          // agent-device `id=` selectors require the full spelling, and a
          // scoped snapshot's ref is the element locate() counted.
          const ref = located.node?.ref;
          const target = ref
            ? (ref.startsWith("@") ? ref : `@${ref}`)
            : candidate.strategy === "scope_semantic"
              ? undefined
              : buildMobileSelector(candidate);
          const r = target
            ? await this.run(["get", "text", target], { json: true })
            : { code: 1, stdout: "", stderr: "" };
          if (r.code === 0) {
            const data = dataOf(r.stdout);
            text = typeof data?.text === "string"
              ? data.text.trim()
              : r.stdout.trim().replace(/^✓\s*/, "");
          }
          // Fall back to the snapshot node itself if `get text` is empty.
          if (!text) {
            text = located.node?.text ?? located.node?.value
              ?? located.node?.label;
          }
          if (text || Date.now() >= deadline) break;
          await new Promise((res) => setTimeout(res, 200));
        }
      } catch { text = undefined; }
      if (text) {
        let value = text;
        for (const secret of this.sensitiveSecrets) {
          if (secret) value = value.replaceAll(secret, "<redacted>");
        }
        fields[field] = value;
      }
    }
    return fields;
  }

  async execute(plan: ExecutionPlan, context: RunnerContext): Promise<RunnerResult> {
    assertCapabilities(plan.requiredCapabilities, await this.getCapabilities());
    this.applySelection(context);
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
          const app = step.action.app ?? this.optApp
            ?? context.device?.app ?? step.scope.app;
          const deepLink = step.action.url ?? step.action.path;
          if (!app && !deepLink) {
            throw new Error(
              `step "${step.step_key}": open needs action.app, device app or scope.app`);
          }
          const args = ["open", app ?? deepLink ?? ""];
          if (app && deepLink) args.push(deepLink);
          const r = await this.run(args, { json: true });
          if (r.code !== 0) {
            throw new Error(`open ${app ?? deepLink} failed: ${this.scrub(r.stderr || r.stdout)}`);
          }
        } else if (step.action.kind === "press" && step.action.key
          && step.locator_candidates.length === 0) {
          // agent-device `press` taps a selector; there is no verified
          // keyboard-key command in the 0.22.6 surface we checked.
          throw new Error(
            `step "${step.step_key}": press with key "${step.action.key}" is not supported by the mobile adapter (press a semantic target instead)`);
        } else if (step.action.kind === "http") {
          throw new Error(
            `step "${step.step_key}": http steps belong to the API adapter, not mobile`);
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
            await this.act(step, located, this.resolveValue(step, context));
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
    await this.captureEvidence(plan, context).catch((e: Error) => {
      if (!failure) failure = { code: "EVIDENCE_FAILED", message: this.scrub(e.message) };
    });
    return {
      runId: context.runId,
      status: this.cancelled ? "CANCELLED" : failure ? "FAILED" : "PASSED",
      startedAt, finishedAt: new Date().toISOString(), steps,
      evidence: this.evidence,
      ...(failure ? { error: failure } : {}),
      fields,
    };
  }

  private async captureEvidence(
    plan: ExecutionPlan, context: RunnerContext,
  ): Promise<void> {
    const dir = context.artifactsDir;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    const shot = join(dir, "final.png");
    const r = await this.run(["screenshot", shot]);
    if (r.code !== 0) {
      throw new Error(`screenshot failed: ${this.scrub(r.stderr || r.stdout)}`);
    }
    this.evidence.push(createEvidenceReference({
      runId: context.runId, kind: "screenshot", path: shot,
      scenarioId: plan.scenarioId,
      ...(context.projectRoot ? { projectRoot: context.projectRoot } : {}),
    }));
    const { text, raw } = await this.snapshot();
    const snapPath = join(dir, "final.snapshot.txt");
    writeFileSync(snapPath, this.scrubLong(text));
    this.evidence.push(createEvidenceReference({
      runId: context.runId, kind: "dom_snapshot", path: snapPath,
      scenarioId: plan.scenarioId,
      ...(context.projectRoot ? { projectRoot: context.projectRoot } : {}),
    }));
    const snapJsonPath = join(dir, "final.snapshot.json");
    writeFileSync(
      snapJsonPath, this.scrubLong(`${JSON.stringify(raw, null, 2)}\n`));
    this.evidence.push(createEvidenceReference({
      runId: context.runId, kind: "dom_snapshot", path: snapJsonPath,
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
    await this.run(["close"]).catch(() => undefined);
  }
}
