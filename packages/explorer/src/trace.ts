/**
 * RFC-0002 §7.1 / Step 3: exploration trace storage and Evidence
 * Bundle export. Storage (local .rift/explorations/<id>/) is separate
 * from the Trace Reference stored in knowledge (relative manifest
 * path + sha256). Hashes verify files already obtained; the bundle is
 * the delivery mechanism that keeps candidate and raw evidence
 * together for independent review.
 */
import { createHash } from "node:crypto";
import {
  existsSync, lstatSync, mkdirSync, readdirSync, readFileSync,
  realpathSync, writeFileSync,
} from "node:fs";
import {
  basename, dirname, isAbsolute, join, relative, resolve, sep,
} from "node:path";
import type { EvidenceKind, TraceReference } from "@rift/contracts";
import type { EvidenceRef, ExplorationTrace } from "./index.js";

export function sha256Of(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export interface TraceManifest {
  explorationId: string;
  scenarioId: string;
  environment: string;
  createdAt: string;
  finalizedAt?: string;
  /** Evidence entries; path is relative to the manifest directory. */
  evidence: EvidenceRef[];
}

export interface TraceRecorderOptions {
  /** Project root; trace lands in <projectRoot>/.rift/explorations/<id>. */
  projectRoot: string;
  explorationId: string;
  scenarioId: string;
  environment: string;
  now?: () => Date;
}

/**
 * Records one exploration's events and evidence files. Secrets must
 * never be passed to record(): callers sanitize action details (the
 * session strips literal input values before recording).
 */
export class TraceRecorder {
  readonly dir: string;
  private readonly projectRoot: string;
  private readonly explorationId: string;
  private readonly scenarioId: string;
  private readonly environment: string;
  private readonly now: () => Date;
  private readonly createdAt: string;
  private readonly events: ExplorationTrace["events"] = [];
  private readonly evidence: EvidenceRef[] = [];
  private finalized = false;

  constructor(options: TraceRecorderOptions) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(options.explorationId)) {
      throw new Error(
        "explorationId must be 1-128 characters: letters, digits, _ or -");
    }
    this.projectRoot = realpathSync(resolve(options.projectRoot));
    this.explorationId = options.explorationId;
    this.scenarioId = options.scenarioId;
    this.environment = options.environment;
    this.now = options.now ?? (() => new Date());
    this.createdAt = this.now().toISOString();
    const explorationsRoot = join(this.projectRoot, ".rift", "explorations");
    mkdirSync(explorationsRoot, { recursive: true });
    const realExplorationsRoot = realpathSync(explorationsRoot);
    if (!isPathInside(this.projectRoot, realExplorationsRoot)) {
      throw new Error("trace storage root escapes the project root");
    }
    const traceDir = join(realExplorationsRoot, options.explorationId);
    mkdirSync(traceDir, { recursive: true });
    this.dir = realpathSync(traceDir);
    if (!isPathInside(realExplorationsRoot, this.dir)) {
      throw new Error("trace directory escapes the explorations root");
    }
    for (const sub of ["screenshots", "snapshots", "exploration-drafts"]) {
      const subdir = join(this.dir, sub);
      mkdirSync(subdir, { recursive: true });
      if (!isPathInside(this.dir, realpathSync(subdir))) {
        throw new Error(`trace evidence directory escapes trace directory: ${sub}`);
      }
    }
  }

  record(
    type: ExplorationTrace["events"][number]["type"],
    detail: Record<string, unknown>,
  ): void {
    this.events.push({ at: this.now().toISOString(), type, detail });
  }

  /** Store an evidence file under the trace dir; returns its reference
   *  (path relative to the manifest directory, with sha256). */
  addEvidence(
    kind: EvidenceKind,
    subdir: "screenshots" | "snapshots" | "exploration-drafts",
    fileName: string,
    content: string | Buffer,
  ): EvidenceRef {
    const safeName = basename(fileName);
    const path = join(this.dir, subdir, safeName);
    writeFileSync(path, content);
    const ref: EvidenceRef = {
      kind,
      path: `${subdir}/${safeName}`,
      sha256: sha256Of(content),
    };
    this.evidence.push(ref);
    return ref;
  }

  /** Absolute path for a browser-written evidence file (screenshot). */
  evidencePath(
    subdir: "screenshots" | "snapshots", fileName: string,
  ): string {
    return join(this.dir, subdir, basename(fileName));
  }

  /** Register a file the browser already wrote into the trace dir. */
  registerEvidenceFile(
    kind: EvidenceKind,
    subdir: "screenshots" | "snapshots",
    fileName: string,
  ): EvidenceRef {
    const safeName = basename(fileName);
    const content = readFileSync(join(this.dir, subdir, safeName));
    const ref: EvidenceRef = {
      kind, path: `${subdir}/${safeName}`, sha256: sha256Of(content),
    };
    this.evidence.push(ref);
    return ref;
  }

  trace(): ExplorationTrace {
    return { explorationId: this.explorationId, events: [...this.events] };
  }

  /** Write trace.json + manifest.json; returns the Trace Reference
   *  (manifest path relative to the project root, never absolute). */
  finalize(): TraceReference {
    const traceJson = JSON.stringify(this.trace(), null, 2);
    writeFileSync(join(this.dir, "trace.json"), traceJson);
    const manifest: TraceManifest = {
      explorationId: this.explorationId,
      scenarioId: this.scenarioId,
      environment: this.environment,
      createdAt: this.createdAt,
      finalizedAt: this.now().toISOString(),
      evidence: [
        ...this.evidence,
        { kind: "trace", path: "trace.json", sha256: sha256Of(traceJson) },
      ],
    };
    const manifestJson = JSON.stringify(manifest, null, 2);
    writeFileSync(join(this.dir, "manifest.json"), manifestJson);
    this.finalized = true;
    return {
      storage: "local",
      manifest: relative(this.projectRoot, join(this.dir, "manifest.json")),
      manifest_sha256: sha256Of(manifestJson),
    };
  }

  get isFinalized(): boolean { return this.finalized; }
}

export interface BundleManifestEntry {
  path: string;
  sha256: string;
  kind: string;
}
export interface BundleManifest {
  version: 1;
  /** Every bundle file except bundle-manifest.json itself (a file
   *  cannot hash itself); verifyEvidenceBundle rejects unregistered
   *  files, so the manifest is the complete inventory. */
  files: BundleManifestEntry[];
}

export interface EvidenceBundleOptions {
  /** Trace storage directory (.rift/explorations/<id>). */
  traceDir: string;
  /** Bundle output directory (created; must not be inside traceDir). */
  outDir: string;
  /** Candidate YAML text (Step 4 owns generation; bundle just carries it). */
  candidateYaml?: string;
  /** Confirmation Record object (Step 4 owns issuance). */
  confirmation?: Record<string, unknown>;
  /** Immutable draft snapshot content; registered in the bundle
   *  manifest with sha256 (PR #11 P2-1), never appended ad hoc. */
  draftSnapshot?: string | Buffer;
  /** Candidate id naming the snapshot file in exploration-drafts/. */
  candidateId?: string;
}

export interface EvidenceBundleResult {
  outDir: string;
  manifestSha256: string;
  bundleManifestSha256: string;
  files: string[];
}

/**
 * Export a self-contained Evidence Bundle (RFC-0002 §7.1):
 * candidate.yaml, confirmation.json, manifest.json, trace.json,
 * screenshots/, snapshots/, exploration-drafts/. Only files registered
 * in the manifest are copied, each hash-verified and path-checked
 * before copying — a bundle that cannot prove its evidence is intact
 * is not exported, and unregistered files never ride along.
 */
export function exportEvidenceBundle(
  options: EvidenceBundleOptions,
): EvidenceBundleResult {
  const traceDir = resolve(options.traceDir);
  const outDir = resolve(options.outDir);
  // Bundle must not nest inside the trace storage it copies from.
  if (outDir === traceDir || outDir.startsWith(traceDir + sep)) {
    throw new Error(
      `evidence bundle outDir must not be inside traceDir: ${outDir}`);
  }
  const manifestPath = join(traceDir, "manifest.json");
  if (!existsSync(manifestPath)) {
    throw new Error(`trace manifest not found: ${manifestPath} (finalize the trace first)`);
  }
  const manifestJson = readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(manifestJson) as TraceManifest;
  const realTraceDir = realpathSync(traceDir);
  // Only manifest-registered, hash-verified files are copied (PR #10):
  // unregistered files in the trace dir never enter the bundle, and
  // every registered path must be a safe relative path whose real
  // location stays inside the trace dir (no traversal, no absolute
  // paths, no symlink escape).
  const registered = new Map<string, EvidenceRef>();
  for (const entry of manifest.evidence) {
    const entryPath = entry.path;
    if (!entryPath || isAbsolute(entryPath) || entryPath.includes("\\")
      || entryPath.split("/").some((seg) => seg === ".." || seg === "")) {
      throw new Error(`unsafe trace evidence path in manifest: ${entryPath}`);
    }
    const file = join(traceDir, entryPath);
    if (!existsSync(file)) {
      throw new Error(`trace evidence missing: ${entryPath}`);
    }
    const realFile = realpathSync(file);
    if (realFile !== realTraceDir
      && !realFile.startsWith(realTraceDir + sep)) {
      throw new Error(
        `trace evidence escapes trace dir (symlink/traversal): ${entryPath}`);
    }
    if (!lstatSync(file).isFile() && !statIsFile(realFile)) {
      throw new Error(`trace evidence is not a file: ${entryPath}`);
    }
    const actual = sha256Of(readFileSync(realFile));
    if (actual !== entry.sha256) {
      throw new Error(
        `trace evidence hash mismatch: ${entryPath} `
        + `(manifest ${entry.sha256}, actual ${actual})`);
    }
    registered.set(entryPath, entry);
  }
  mkdirSync(outDir, { recursive: true });
  const entries: BundleManifestEntry[] = [];
  const addEntry = (path: string, kind: string, content: string | Buffer) => {
    const dest = join(outDir, path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content);
    entries.push({ path, sha256: sha256Of(content), kind });
  };
  for (const entryPath of [...registered.keys()].sort()) {
    const entry = registered.get(entryPath) as EvidenceRef;
    addEntry(
      entryPath, entry.kind,
      readFileSync(realpathSync(join(traceDir, entryPath))));
  }
  // manifest.json itself is the trace registry; trace.json travels
  // only as a registered evidence entry (finalize registers it).
  addEntry("manifest.json", "trace_manifest", manifestJson);
  if (options.candidateYaml !== undefined) {
    addEntry("candidate.yaml", "candidate", options.candidateYaml);
  }
  if (options.confirmation !== undefined) {
    addEntry(
      "confirmation.json", "confirmation",
      JSON.stringify(options.confirmation, null, 2));
  }
  if (options.draftSnapshot !== undefined) {
    const id = options.candidateId ?? "candidate";
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(id) || id.includes("..")) {
      throw new Error(`invalid candidate id for bundle snapshot: ${id}`);
    }
    addEntry(
      `exploration-drafts/${id}.draft.json`, "draft_snapshot",
      options.draftSnapshot);
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  const bundleManifest: BundleManifest = { version: 1, files: entries };
  const bundleManifestJson = JSON.stringify(bundleManifest, null, 2);
  writeFileSync(join(outDir, "bundle-manifest.json"), bundleManifestJson);
  return {
    outDir,
    manifestSha256: sha256Of(manifestJson),
    bundleManifestSha256: sha256Of(bundleManifestJson),
    files: [...entries.map((e) => e.path), "bundle-manifest.json"].sort(),
  };
}

/**
 * Independently verify an exported Evidence Bundle (PR #11 P2-1):
 * every manifest-registered file must exist with matching sha256,
 * paths must be safe relative paths staying inside the bundle
 * (symlink escape refused), and any unregistered file fails —
 * extra files cannot bypass the manifest inventory.
 */
export function verifyEvidenceBundle(outDirInput: string): string[] {
  const outDir = resolve(outDirInput);
  const manifestPath = join(outDir, "bundle-manifest.json");
  if (!existsSync(manifestPath)) {
    throw new Error(`bundle manifest not found: ${manifestPath}`);
  }
  const manifest = JSON.parse(
    readFileSync(manifestPath, "utf8")) as BundleManifest;
  if (manifest.version !== 1 || !Array.isArray(manifest.files)) {
    throw new Error("unsupported bundle manifest shape");
  }
  const realOutDir = realpathSync(outDir);
  const registered = new Set<string>();
  for (const entry of manifest.files) {
    const entryPath = entry.path;
    if (!entryPath || isAbsolute(entryPath) || entryPath.includes("\\")
      || entryPath.split("/").some((seg) => seg === ".." || seg === "")) {
      throw new Error(`unsafe bundle manifest path: ${entryPath}`);
    }
    if (registered.has(entryPath)) {
      throw new Error(`duplicate bundle manifest entry: ${entryPath}`);
    }
    registered.add(entryPath);
    const file = join(outDir, entryPath);
    if (!existsSync(file)) {
      throw new Error(`bundle file missing: ${entryPath}`);
    }
    const realFile = realpathSync(file);
    if (!realFile.startsWith(realOutDir + sep)) {
      throw new Error(
        `bundle file escapes bundle dir (symlink/traversal): ${entryPath}`);
    }
    const actual = sha256Of(readFileSync(realFile));
    if (actual !== entry.sha256) {
      throw new Error(
        `bundle file hash mismatch: ${entryPath} `
        + `(manifest ${entry.sha256}, actual ${actual})`);
    }
  }
  // Unregistered files cannot ride along unverified.
  const walk = (dir: string, prefix: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const rel = prefix ? `${prefix}/${name}` : name;
      const full = join(dir, name);
      if (lstatSync(full).isDirectory()) { walk(full, rel); continue; }
      if (rel !== "bundle-manifest.json" && !registered.has(rel)) {
        throw new Error(`unregistered file in evidence bundle: ${rel}`);
      }
    }
  };
  walk(outDir, "");
  return [...registered, "bundle-manifest.json"].sort();
}

function statIsFile(path: string): boolean {
  try { return lstatSync(path).isFile(); } catch { return false; }
}

function isPathInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`)
    && !isAbsolute(rel);
}

/** Directory containing a trace manifest path (reference resolution). */
export function traceDirOfManifest(manifestPath: string): string {
  return dirname(manifestPath);
}
