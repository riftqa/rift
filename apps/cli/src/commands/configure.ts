/**
 * RFC-0001 §14 `rift configure`: local BYOK provider setup.
 *
 * Edits only the project profile's `framework.ai.{enabled,provider,model,
 * api_key_secret,base_url}` fields and the matching
 * `credentials.<name>.secret` reference. The API key value is never
 * accepted, printed, or written: it stays in the environment variable
 * `RIFT_SECRET_<REF>` and is resolved at runtime. No network calls are
 * made; `--check` reports readiness without writing.
 */
import { validateProviderBaseUrl } from "@rift/explorer";
import { validate } from "@rift/schema";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse as parseYaml, parseDocument } from "yaml";
import { secretEnvName, validateByokSecret } from "../project.js";

const SUPPORTED_PROVIDERS = ["openai-compatible", "openai"] as const;
const SECRET_REF_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const CREDENTIAL_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const FORBIDDEN_FLAGS = new Set([
  "api-key", "apikey", "key", "token", "password", "secret", "value",
  "plaintext",
]);
const BOOLEAN_FLAGS = new Set([
  "enable", "disable", "no-base-url", "check",
]);
const VALUE_FLAGS = new Set([
  "project", "provider", "model", "base-url", "api-key-secret",
  "credential",
]);

interface ConfigureOptions {
  project: string;
  enable: boolean;
  disable: boolean;
  check: boolean;
  clearBaseUrl: boolean;
  provider?: string;
  model?: string;
  baseUrl?: string;
  apiKeySecret?: string;
  credential?: string;
}

function parseConfigureArgs(args: string[]): ConfigureOptions {
  const opts: ConfigureOptions = {
    project: ".", enable: false, disable: false, check: false,
    clearBaseUrl: false,
  };
  const seen = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (!arg.startsWith("--")) {
      throw new Error("unexpected positional argument (use --project <directory>)");
    }
    const body = arg.slice(2);
    const eq = body.indexOf("=");
    const rawName = eq >= 0 ? body.slice(0, eq) : body;
    const name = rawName.replaceAll("_", "-").toLowerCase();
    if (FORBIDDEN_FLAGS.has(name)) {
      throw new Error(
        "plaintext secrets are not accepted; use --api-key-secret <reference> "
        + "and export the key in RIFT_SECRET_<REF>");
    }
    if (!BOOLEAN_FLAGS.has(name) && !VALUE_FLAGS.has(name)) {
      throw new Error(`unknown flag --${name} (see rift --help)`);
    }
    if (!seen.add(name)) throw new Error(`duplicate flag --${name}`);
    if (BOOLEAN_FLAGS.has(name)) {
      if (eq >= 0) throw new Error(`flag --${name} takes no value`);
      if (name === "enable") opts.enable = true;
      else if (name === "disable") opts.disable = true;
      else if (name === "no-base-url") opts.clearBaseUrl = true;
      else opts.check = true;
      continue;
    }
    let value: string | undefined;
    if (eq >= 0) {
      value = body.slice(eq + 1);
    } else {
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        value = next;
        i++;
      }
    }
    if (value === undefined || value.length === 0) {
      throw new Error(`flag --${name} requires a value`);
    }
    if (name === "project") opts.project = value;
    else if (name === "provider") opts.provider = value;
    else if (name === "model") opts.model = value;
    else if (name === "base-url") opts.baseUrl = value;
    else if (name === "api-key-secret") opts.apiKeySecret = value;
    else opts.credential = value;
  }
  if (opts.enable && opts.disable) {
    throw new Error("--enable and --disable are mutually exclusive");
  }
  if (opts.baseUrl !== undefined && opts.clearBaseUrl) {
    throw new Error("--base-url and --no-base-url are mutually exclusive");
  }
  const mutating = opts.enable || opts.disable || opts.clearBaseUrl
    || opts.provider !== undefined || opts.model !== undefined
    || opts.baseUrl !== undefined || opts.apiKeySecret !== undefined
    || opts.credential !== undefined;
  if (opts.check && mutating) {
    throw new Error("--check is read-only and cannot be combined with configuration flags");
  }
  return opts;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function aiOf(profile: Record<string, unknown>): Record<string, unknown> | undefined {
  return asRecord(asRecord(profile.framework)?.ai);
}

function stringField(
  record: Record<string, unknown> | undefined, key: string,
): string | undefined {
  const value = record?.[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function supportedProvider(provider: string): boolean {
  return (SUPPORTED_PROVIDERS as readonly string[]).includes(provider);
}

function matchingCredential(
  profile: Record<string, unknown>, ref: string,
): string | undefined {
  const creds = asRecord(profile.credentials) ?? {};
  for (const [name, value] of Object.entries(creds)) {
    if (asRecord(value)?.secret === ref) return name;
  }
  return undefined;
}

function defaultCredentialName(ref: string): string {
  let base = ref.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!base) base = "provider_key";
  return /^[A-Za-z_]/.test(base) ? base : `_${base}`;
}

function printSummary(profile: Record<string, unknown>): void {
  const ai = aiOf(profile);
  const enabled = ai?.enabled === true;
  const provider = stringField(ai, "provider") ?? "openai-compatible (default)";
  const model = stringField(ai, "model") ?? "(not configured)";
  const baseUrl = stringField(ai, "base_url")
    ?? `${DEFAULT_BASE_URL} (default)`;
  const ref = stringField(ai, "api_key_secret");
  console.log(`  framework.ai.enabled: ${enabled}`);
  console.log(`  provider: ${provider}`);
  console.log(`  model: ${model}`);
  console.log(`  base URL: ${baseUrl}`);
  if (ref) {
    const credential = matchingCredential(profile, ref) ?? "MISSING";
    const envName = secretEnvName(ref);
    const envState = process.env[envName] ? "set (value not shown)" : "not set";
    console.log(
      `  API key secret ref: ${ref} (credential ${credential}; ${envName}: ${envState})`);
  } else {
    console.log("  API key secret ref: (not configured)");
  }
}

export interface ConfigurationCheck {
  ok: boolean;
  message: string;
}

/** Read-only BYOK/profile readiness checks shared by `rift configure --check`
 *  and `rift doctor`. Never includes secret values. */
export function configurationChecks(
  profile: Record<string, unknown>,
): ConfigurationCheck[] {
  const checks: ConfigurationCheck[] = [];
  const pass = (message: string) => checks.push({ ok: true, message });
  const bad = (message: string) => checks.push({ ok: false, message });

  const v = validate("project", profile);
  if (v.valid) pass("rift.yaml matches project schema");
  else for (const e of v.errors) bad(`rift.yaml ${e}`);

  const ai = asRecord(asRecord(profile.framework)?.ai);
  if (ai?.enabled === true) pass("framework.ai.enabled is true");
  else bad("framework.ai.enabled is not true (run rift configure --enable ...)");

  const provider = stringField(ai, "provider") ?? "openai-compatible";
  if (supportedProvider(provider)) {
    pass(`provider "${provider}" has a Step 3 adapter`);
  } else {
    bad(`provider "${provider}" has no Step 3 adapter (supported: ${SUPPORTED_PROVIDERS.join(", ")})`);
  }

  const model = stringField(ai, "model");
  if (model) pass(`model is configured: ${model}`);
  else bad("framework.ai.model is not configured (pass --model <model-id>)");

  const ref = stringField(ai, "api_key_secret");
  if (ref && SECRET_REF_PATTERN.test(ref)) {
    pass(`BYOK secret reference is declared: ${ref} (reference only)`);
    const byok = validateByokSecret(profile);
    for (const problem of byok) bad(problem);
    if (byok.length === 0) {
      pass(`credentials.${matchingCredential(profile, ref)} documents secret reference "${ref}"`);
    }
    const envName = secretEnvName(ref);
    if (process.env[envName]) pass(`${envName} is set (value not shown)`);
    else bad(`${envName} is not set (export the key; never store it in the project)`);
  } else {
    bad("framework.ai.api_key_secret is not configured (reference only, never plaintext)");
  }

  const baseUrl = stringField(ai, "base_url");
  if (baseUrl) {
    try {
      validateProviderBaseUrl(baseUrl);
      pass(`base URL is allowed: ${baseUrl}`);
    } catch (e) {
      bad((e as Error).message);
    }
  } else {
    pass(`base URL uses provider default (${DEFAULT_BASE_URL})`);
  }
  return checks;
}

function checkConfiguration(profile: Record<string, unknown>): number {
  let failures = 0;
  for (const check of configurationChecks(profile)) {
    if (check.ok) console.log(`✓ ${check.message}`);
    else {
      failures++;
      console.log(`✗ ${check.message}`);
    }
  }

  if (failures === 0) {
    console.log("\nConfiguration READY");
    return 0;
  }
  console.log(`\nConfiguration NOT READY (${failures} problem${failures === 1 ? "" : "s"})`);
  return 1;
}

function reportInvalid(errors: string[]): number {
  console.error("✗ rift configure: configuration not changed:");
  for (const e of errors) console.error(`  - ${e}`);
  return 1;
}

export function cmdConfigure(args: string[]): number {
  const opts = parseConfigureArgs(args);
  const root = resolve(opts.project);
  const profilePath = join(root, "rift.yaml");
  if (!existsSync(profilePath)) {
    throw new Error(`rift.yaml not found in ${root} (use --project <directory>)`);
  }
  const doc = parseDocument(readFileSync(profilePath, "utf8"));
  if (doc.errors.length > 0) {
    throw new Error(`rift.yaml is not valid YAML: ${doc.errors[0]?.message ?? "parse error"}`);
  }
  const parsed = doc.toJS() as unknown;
  const profile = asRecord(parsed);
  if (!profile) throw new Error("rift.yaml must be a YAML mapping");

  if (opts.check) return checkConfiguration(profile);

  const mutating = opts.enable || opts.disable || opts.clearBaseUrl
    || opts.provider !== undefined || opts.model !== undefined
    || opts.baseUrl !== undefined || opts.apiKeySecret !== undefined
    || opts.credential !== undefined;
  if (!mutating) {
    console.log(`▶ configure ${profilePath} (read-only; pass flags to change)`);
    printSummary(profile);
    if (profile.framework !== undefined && !validate("project", profile).valid) {
      console.log("  warning: rift.yaml does not match the project schema (run rift validate)");
    }
    return 0;
  }

  const next = structuredClone(profile) as Record<string, unknown>;
  const framework = asRecord(next.framework);
  if (!framework) {
    return reportInvalid(["framework must be a mapping"]);
  }
  let ai: Record<string, unknown>;
  if (framework.ai === undefined) {
    ai = {};
  } else {
    const existing = asRecord(framework.ai);
    if (!existing) return reportInvalid(["framework.ai must be a mapping"]);
    ai = existing;
  }

  if (opts.provider !== undefined) {
    const provider = opts.provider.trim();
    if (!supportedProvider(provider)) {
      return reportInvalid([
        `framework.ai.provider "${provider}" has no Step 3 adapter (supported: ${SUPPORTED_PROVIDERS.join(", ")})`,
      ]);
    }
    ai.provider = provider;
  }
  if (opts.model !== undefined) {
    const model = opts.model.trim();
    if (!model) return reportInvalid(["framework.ai.model must not be empty"]);
    ai.model = model;
  }
  if (opts.clearBaseUrl) {
    delete ai.base_url;
  } else if (opts.baseUrl !== undefined) {
    try {
      ai.base_url = validateProviderBaseUrl(opts.baseUrl.trim());
    } catch (e) {
      return reportInvalid([(e as Error).message]);
    }
  }
  if (opts.apiKeySecret !== undefined) {
    const ref = opts.apiKeySecret.trim();
    if (!SECRET_REF_PATTERN.test(ref)) {
      return reportInvalid([
        "framework.ai.api_key_secret must be a lowercase secret reference "
        + "(pattern ^[a-z0-9][a-z0-9._-]*$), not a key value",
      ]);
    }
    if (/^(sk|pk|rk)-/i.test(ref)) {
      return reportInvalid([
        "framework.ai.api_key_secret looks like a plaintext key; pass a "
        + "reference name and export the key in RIFT_SECRET_<REF>",
      ]);
    }
    ai.api_key_secret = ref;
  }

  if (opts.disable) ai.enabled = false;
  if (opts.enable) {
    ai.enabled = true;
    if (ai.provider === undefined) ai.provider = "openai-compatible";
  }
  if (ai.enabled === undefined) ai.enabled = false;

  if (ai.enabled === true) {
    const missing: string[] = [];
    if (!stringField(ai, "model")) missing.push("model (--model <model-id>)");
    if (!stringField(ai, "api_key_secret")) {
      missing.push("api_key_secret (--api-key-secret <reference>)");
    }
    if (missing.length > 0) {
      return reportInvalid([`cannot enable framework.ai: missing ${missing.join(", ")}`]);
    }
    const provider = stringField(ai, "provider") ?? "";
    if (!supportedProvider(provider)) {
      return reportInvalid([
        `framework.ai.provider "${provider}" has no Step 3 adapter (supported: ${SUPPORTED_PROVIDERS.join(", ")})`,
      ]);
    }
    const baseUrl = ai.base_url;
    if (baseUrl !== undefined) {
      if (typeof baseUrl !== "string") {
        return reportInvalid(["framework.ai.base_url must be a string URL"]);
      }
      try {
        ai.base_url = validateProviderBaseUrl(baseUrl);
      } catch (e) {
        return reportInvalid([(e as Error).message]);
      }
    }
  }

  let credentialChange: { key: string; ref: string } | undefined;
  const ref = stringField(ai, "api_key_secret");
  const ensureCredential = opts.enable || opts.apiKeySecret !== undefined
    || opts.credential !== undefined;
  if (ensureCredential) {
    if (!ref || !SECRET_REF_PATTERN.test(ref)) {
      return reportInvalid(["--credential requires a configured api_key_secret reference"]);
    }
    let credentials = asRecord(next.credentials);
    if (next.credentials === undefined) {
      credentials = {};
    } else if (!credentials) {
      return reportInvalid(["credentials must be a mapping"]);
    }
    let key: string | undefined;
    if (opts.credential !== undefined) {
      const requested = opts.credential.trim();
      if (!CREDENTIAL_NAME_PATTERN.test(requested)) {
        return reportInvalid([
          `invalid credential name "${requested}" (pattern ^[A-Za-z_][A-Za-z0-9_-]*$)`,
        ]);
      }
      const existing = credentials[requested];
      if (existing !== undefined) {
        const entry = asRecord(existing);
        if (entry?.secret !== ref) {
          return reportInvalid([
            `credentials.${requested} already declares a different secret reference; `
            + "use another --credential name",
          ]);
        }
      } else {
        credentials[requested] = { secret: ref };
        credentialChange = { key: requested, ref };
      }
      key = requested;
    } else {
      key = matchingCredential(next, ref);
      if (!key) {
        const derived = defaultCredentialName(ref);
        if (credentials[derived] !== undefined) {
          return reportInvalid([
            `credentials.${derived} already declares a different secret reference; `
            + "pass --credential <name>",
          ]);
        }
        credentials[derived] = { secret: ref };
        credentialChange = { key: derived, ref };
        key = derived;
      }
    }
    if (!key) return reportInvalid(["could not resolve a credentials entry for api_key_secret"]);
    next.credentials = credentials;
  }

  framework.ai = ai;
  next.framework = framework;

  const pv = validate("project", next);
  if (!pv.valid) return reportInvalid(pv.errors);
  const byok = validateByokSecret(next);
  if (byok.length > 0) return reportInvalid(byok);

  // Apply only the touched fields to the parsed document so comments
  // and unrelated profile formatting survive the edit.
  doc.setIn(["framework", "ai", "enabled"], ai.enabled);
  for (const key of ["provider", "model", "api_key_secret", "base_url"] as const) {
    const value = ai[key];
    if (value === undefined) {
      if (doc.hasIn(["framework", "ai", key])) {
        doc.deleteIn(["framework", "ai", key]);
      }
    } else {
      doc.setIn(["framework", "ai", key], value);
    }
  }
  if (credentialChange) {
    doc.setIn(["credentials", credentialChange.key, "secret"], credentialChange.ref);
  }
  const serialized = doc.toString();
  const reparsed = asRecord(parseYaml(serialized) as unknown);
  if (!reparsed) return reportInvalid(["rift.yaml serialization did not produce a mapping"]);
  const writtenValidation = validate("project", reparsed);
  if (!writtenValidation.valid) return reportInvalid(writtenValidation.errors);
  const writtenByok = validateByokSecret(reparsed);
  if (writtenByok.length > 0) return reportInvalid(writtenByok);
  writeFileSync(profilePath, serialized);

  console.log(
    `✓ updated ${profilePath} framework.ai `
    + `(${ai.enabled === true ? "enabled" : "disabled"})`);
  if (credentialChange) {
    console.log(
      `  credentials.${credentialChange.key}.secret: ${credentialChange.ref} (reference only)`);
  }
  printSummary(reparsed);
  const writtenRef = stringField(aiOf(reparsed), "api_key_secret");
  if (writtenRef) {
    const envName = secretEnvName(writtenRef);
    if (!process.env[envName]) {
      console.log(
        `  next: export ${envName}=<your key> (never commit), then rift configure --check --project ${root}`);
    } else {
      console.log(`  next: rift configure --check --project ${root}`);
    }
  } else {
    console.log(`  next: rift validate --project ${root}`);
  }
  return 0;
}
