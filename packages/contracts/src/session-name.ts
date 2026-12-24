import { sha256Hex } from "./canonical-hash.js";

/**
 * agent-browser derives its IPC socket path from `--session`; very long
 * session names exceed the platform socket path limit (seen on macOS
 * with a verify run id built from a long repair candidate id). Keep
 * short names unchanged so existing session/log names stay stable;
 * deterministically truncate + hash only over the safe budget. Runner
 * and explorer use this same helper so explore reuse setup and the
 * resumed exploration session still address the exact same session.
 */
export const BROWSER_SESSION_MAX_LENGTH = 48;

export function browserSessionName(
  raw: string, maxLength = BROWSER_SESSION_MAX_LENGTH,
): string {
  const clean = raw.replace(/[^A-Za-z0-9_-]/g, "-");
  if (!clean) return "rift";
  const limit = Math.max(16, Math.floor(maxLength));
  if (clean.length <= limit) return clean;
  const hash = sha256Hex(clean).slice(0, 12);
  const head = clean.slice(0, limit - hash.length - 1).replace(/-+$/, "");
  return `${head || "s"}-${hash}`;
}
