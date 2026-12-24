import type { Platform } from "@rift/contracts";
import type { Ratio } from "@rift/knowledge";

export interface Options { positional: string[]; flags: Record<string, string>; }

export function parseOptions(
  args: string[], booleanFlags: readonly string[] = [],
): Options {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  const booleans = new Set(booleanFlags.map((name) => name.replace(/^--/, "")));
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg.startsWith("--")) {
      const name = arg.slice(2);
      if (booleans.has(name)) {
        flags[name] = "true";
        continue;
      }
      const next = args[i + 1];
      if (next && !next.startsWith("--")) { flags[name] = next; i++; }
      else flags[name] = "true";
    } else positional.push(arg);
  }
  return { positional, flags };
}

export function parsePlatform(flags: Record<string, string>): Platform {
  const platform = flags.platform ?? "web";
  const allowed: Platform[] = ["web", "ios", "android", "api", "performance"];
  if (!allowed.includes(platform as Platform)) {
    throw new Error(`unknown platform "${platform}" (have: ${allowed.join(", ")})`);
  }
  return platform as Platform;
}

export function formatRatio(r: Ratio): string {
  return r.value === null
    ? `n/a (${r.numerator}/${r.denominator})`
    : `${(r.value * 100).toFixed(1)}% (${r.numerator}/${r.denominator})`;
}
