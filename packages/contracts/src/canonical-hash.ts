import { createHash } from "node:crypto";
import type { Candidate } from "./index.js";

/**
 * RFC-0002 §7.2 canonical content hash.
 *
 * Canonicalization: object keys sorted lexicographically (stable), arrays
 * keep order, strings verbatim UTF-8, numbers in shortest decimal form
 * (JSON.stringify), no trailing whitespace. `undefined` object values are
 * dropped (JSON semantics).
 */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalize(v)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`)
    .join(",")}}`;
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Confirmation metadata excluded from the content hash (RFC-0002 §7.2).
 * Including confirmed_content_sha256 itself would be circular; the rest
 * describe the confirmation act, not the knowledge content. All business
 * fields (recipe, assertions, exploration provenance, ...) are included.
 */
export const CONFIRMATION_METADATA_FIELDS = [
  "confirmed_content_sha256",
  "reviewed_at",
  "reviewed_by",
  "status",
  "rejection_reason",
  "edit_log",
  "human_edits",
] as const;

/** System-managed verification/promotion metadata written after review;
 *  excluded from the reviewed content hash so verification attempts and
 *  promotion do not invalidate a human approval. */
export const REVIEW_CONTENT_EXCLUDED_FIELDS = [
  "verification",
  "verification_attempts",
  "promoted",
] as const;

export function candidateContentHash(candidate: Candidate): string {
  const { review, ...restCandidate } = candidate as Candidate & {
    review?: Record<string, unknown>;
  };
  const rest = { ...restCandidate } as Record<string, unknown>;
  for (const field of REVIEW_CONTENT_EXCLUDED_FIELDS) delete rest[field];
  let reviewPart: Record<string, unknown> | undefined;
  if (review) {
    reviewPart = { ...review };
    for (const f of CONFIRMATION_METADATA_FIELDS) delete reviewPart[f];
  }
  const subject =
    reviewPart && Object.keys(reviewPart).length > 0
      ? { ...rest, review: reviewPart }
      : rest;
  return sha256Hex(canonicalize(subject));
}
