/**
 * Shared CSS selector construction for web locators (runner-web and the
 * explorer session). One implementation so the deterministic regression
 * path and the exploration path cannot drift apart on escaping — a
 * selector built differently in the two paths would let knowledge
 * verified in one act on a different element in the other.
 *
 * CSS string escaping for attribute values (CSSOM serialize-a-string):
 * backslash and quote are backslash-escaped, control characters
 * (incl. newline/CR/FF) become hex escapes, NUL becomes U+FFFD.
 * Brackets/commas inside a quoted string are inert. A malicious
 * testId/container therefore cannot terminate the string, alter
 * selector structure, or break out of the container scope.
 */
export function cssStringEscape(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) as number;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (code === 0) out += "\uFFFD";
    else if ((code >= 0x01 && code <= 0x1f) || code === 0x7f) {
      out += `\\${code.toString(16)} `;
    } else out += ch;
  }
  return out;
}

/** `[data-testid="<id>"]`, optionally scoped under a container testid. */
export function testIdSelector(testId: string, container?: string): string {
  const sel = `[data-testid="${cssStringEscape(testId)}"]`;
  return container
    ? `[data-testid="${cssStringEscape(container)}"] ${sel}` : sel;
}
