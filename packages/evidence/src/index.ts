import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import type { EvidenceKind, EvidenceReference } from "@rift/contracts";
export type { EvidenceKind, EvidenceReference };

/** RFC §7.4: evidence is referenced by URI + SHA-256; large artifacts live
 *  outside Git (project `.rift/runs/<runId>/`), only the index is kept in
 *  the project `evidence/` directory. */
export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}
/** Cap + redact evidence text persisted in the index (error bodies). */
export function capEvidenceText(text: string, secrets: string[] = [], cap = 1000): string {
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join("[redacted]");
  // Redact the whole value after credential-like keys, including an
  // auth scheme (Bearer/Basic/Token) so the token itself never survives.
  out = out.replace(
    /((?:token|password|secret|authorization|api[_-]?key)["']?\s*[:=]\s*["']?)(?:(?:bearer|basic|token)\s+)?[^"',\s}]+/gi,
    "$1[redacted]",
  );
  return out.length > cap ? `${out.slice(0, cap)}…[truncated]` : out;
}
export function sha256File(path: string): string {
  return sha256(readFileSync(path));
}

export interface CreateEvidenceInput {
  runId: string; kind: EvidenceKind; path: string;
  scenarioId?: string; recipeId?: string;
  metadata?: Record<string, unknown>; createdAt?: string; id?: string;
  /** When given, `uri` is stored relative to the project root. */
  projectRoot?: string;
}
export function createEvidenceReference(input: CreateEvidenceInput): EvidenceReference {
  const uri = input.projectRoot
    ? relative(input.projectRoot, input.path)
    : input.path;
  return {
    id: input.id ?? `${input.runId}:${input.kind}:${basename(input.path)}`,
    runId: input.runId, kind: input.kind, uri,
    sha256: sha256File(input.path),
    createdAt: input.createdAt ?? new Date().toISOString(),
    ...(input.scenarioId ? { scenarioId: input.scenarioId } : {}),
    ...(input.recipeId ? { recipeId: input.recipeId } : {}),
    ...(input.metadata ? { metadata: input.metadata } : {}),
  };
}

export interface EvidenceIndex {
  runId: string; scenarioId?: string; status: string;
  createdAt: string; evidence: EvidenceReference[];
  /** Recorded by deterministic compile/regression/verify runs: 0 by
   *  construction (RFC §14), so metrics need not guess. */
  llmCalls?: number;
  /** Only when an exploration flow actually measured it (Phase 2 metrics). */
  explorationTokens?: number;
  fields?: Record<string, string>;
  /** Phase 3 diagnosis inputs (RFC §11): environment/adapter, recipe
   *  versions, per-step error/locator and assertion missing-evidence, so
   *  `rift diagnose` classifies from recorded evidence, not guesses. */
  environment?: string;
  adapter?: string;
  url?: string;
  recipeVersions?: Array<{ id: string; version: string }>;
  markers?: Record<string, unknown>;
  assertions?: Array<{
    id: string; kind: string; status: string; message: string;
    missingEvidence?: string[];
  }>;
  steps?: Array<{
    step_key: string; status: string; durationMs: number;
    capabilityId?: string; recipeId?: string; recipeVersion?: string;
    scope?: string;
    error?: { code: string; message: string };
    locator?: { strategy: string; matches: number; globalMatches?: number; container?: string };
    fields?: Record<string, string>;
  }>;
}
/** Write `evidence/<runId>.json` under the project root; returns its path. */
export function writeEvidenceIndex(
  projectRoot: string, index: EvidenceIndex,
): string {
  const dir = join(projectRoot, "evidence");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${index.runId}.json`);
  writeFileSync(path, `${JSON.stringify(index, null, 2)}\n`);
  return path;
}
export function readEvidenceIndex(path: string): EvidenceIndex {
  return JSON.parse(readFileSync(path, "utf8")) as EvidenceIndex;
}
