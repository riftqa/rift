import { canonicalize, REVIEW_CONTENT_EXCLUDED_FIELDS } from "./canonical-hash.js";
import type { Candidate } from "./index.js";

export interface EditLogEntry {
  at: string; by: string; field: string;
  before?: unknown; after?: unknown;
}

function summarize(value: unknown): unknown {
  const text = canonicalize(value);
  return text.length > 200 ? `${text.slice(0, 200)}…` : value;
}

/** Structural diff draft snapshot -> current candidate, excluding
 *  confirmation/review metadata and system verification/promotion
 *  records. Field paths use dotted/indexed notation. Shared by explore
 *  and repair review confirmation. */
export function diffCandidateEdits(
  draft: Candidate,
  current: Candidate,
  by: string,
  at: string,
): EditLogEntry[] {
  const entries: EditLogEntry[] = [];
  const excluded = new Set<string>(REVIEW_CONTENT_EXCLUDED_FIELDS);
  const walk = (path: string, a: unknown, b: unknown): void => {
    if (canonicalize(a) === canonicalize(b)) return;
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
      for (let i = 0; i < a.length; i++) walk(`${path}.${i}`, a[i], b[i]);
      return;
    }
    if (a !== null && b !== null
      && typeof a === "object" && typeof b === "object"
      && !Array.isArray(a) && !Array.isArray(b)) {
      const keys = [...new Set([
        ...Object.keys(a as object), ...Object.keys(b as object),
      ])].sort();
      for (const key of keys) {
        if (path === "" && excluded.has(key)) continue;
        if (path === "review" && [
          "confirmed_content_sha256", "reviewed_at", "reviewed_by",
          "status", "rejection_reason", "edit_log", "human_edits",
        ].includes(key)) continue;
        walk(
          path ? `${path}.${key}` : key,
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key]);
      }
      return;
    }
    entries.push({
      at, by, field: path || "(root)",
      ...(a !== undefined ? { before: summarize(a) } : {}),
      ...(b !== undefined ? { after: summarize(b) } : {}),
    });
  };
  walk("", draft, current);
  return entries;
}
