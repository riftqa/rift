/**
 * URL secret redaction (PR #10 final review): internal policy and
 * allowlist decisions always use the real URL, but Observation,
 * Trace, prompts, and sanitized action records must never expose URL
 * credentials — userinfo or sensitive query/fragment parameters.
 * Redaction is display-only and never feeds back into authorization.
 */

const SENSITIVE_PARAMS = new Set([
  "access_token", "refresh_token", "id_token", "token", "auth_token",
  "code", "secret", "client_secret", "session", "session_id",
  "sessionid", "api_key", "apikey", "password", "passwd", "auth",
  "authorization", "signature", "sig", "key", "credential",
  "credentials", "otp", "verification_code",
]);

function isSensitiveParam(name: string): boolean {
  const lower = name.toLowerCase();
  return SENSITIVE_PARAMS.has(lower)
    || lower.endsWith("_token") || lower.endsWith("_secret")
    || lower.includes("password");
}

function redactParams(params: URLSearchParams): void {
  for (const name of [...params.keys()]) {
    if (isSensitiveParam(name)) params.set(name, "REDACTED");
  }
}

/** Redact credentials from an absolute URL or a relative path. */
export function redactUrl(value: string): string {
  const isAbsolute = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)
    || value.startsWith("//");
  let url: URL;
  try {
    url = new URL(value, "http://rift.invalid");
  } catch {
    // Unparseable: strip anything credential-shaped defensively.
    return value.replace(
      /([?&](?:access_token|token|code|secret|session|api_key|password)=)[^&#]*/gi,
      "$1REDACTED");
  }
  if (url.username || url.password) {
    url.username = "";
    url.password = "";
  }
  redactParams(url.searchParams);
  if (url.hash.length > 1) {
    const fragment = new URLSearchParams(url.hash.slice(1));
    if ([...fragment.keys()].some(isSensitiveParam)) {
      redactParams(fragment);
      url.hash = fragment.toString();
    }
  }
  if (isAbsolute) return url.toString();
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Redact URLs embedded in free text (e.g. result reasons). */
export function redactUrlsInText(text: string): string {
  return text.replace(
    /https?:\/\/[^\s"'<>]+/g, (match) => redactUrl(match));
}
