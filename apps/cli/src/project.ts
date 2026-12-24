import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import type {
  AssertionContract, Candidate, Capability, DataFixture, NegativeKnowledge,
  Recipe, Scenario,
} from "@rift/contracts";
import { isExplorationAllowed } from "@rift/contracts";
import type { OpenApiSpec } from "@rift/runner-api";
import type { DomainDoc } from "@rift/knowledge";

export interface Loaded<T> { file: string; data: T; }
export interface Project {
  root: string;
  profile: Record<string, unknown>;
  capabilities: Loaded<Capability>[];
  scenarios: Loaded<Scenario>[];
  recipes: Loaded<Recipe>[];
  assertions: Loaded<AssertionContract>[];
  candidates: Loaded<Candidate>[];
  /** Phase 4: data-factory fixtures (fixtures/*.yaml, RFC §13.2). */
  fixtures: Loaded<DataFixture>[];
  /** Phase 4: OpenAPI spec from api/openapi.yaml|json when present. */
  openapi?: { file: string; spec: OpenApiSpec };
  /** Phase 2: domain knowledge documents (domain/*.md|*.yaml|*.json). */
  domain: DomainDoc[];
  /** Phase 2: parsed evidence/*.json run indexes, for L3 history + metrics. */
  evidence: Loaded<Record<string, unknown>>[];
  /** RFC-0002 §6.3: knowledge/negative/*.yaml failure records; their
   *  tokens_used feeds metrics failed-exploration cost. */
  negativeKnowledge: Loaded<NegativeKnowledge>[];
}

export function loadDir<T>(root: string, sub: string): Loaded<T>[] {
  const dir = join(root, sub);
  if (!existsSync(dir)) return [];
  const out: Loaded<T>[] = [];
  const walk = (d: string): void => {
    for (const entry of readdirSync(d).sort()) {
      const p = join(d, entry);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ya?ml|json)$/.test(entry)) {
        const text = readFileSync(p, "utf8");
        const data = entry.endsWith(".json") ? JSON.parse(text) : parseYaml(text);
        out.push({ file: p.slice(root.length + 1), data: data as T });
      }
    }
  };
  walk(dir);
  return out;
}

function domainIdFromFile(file: string): string {
  const stem = basename(file, extname(file)).toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `domain.${stem || "doc"}`;
}

/** Domain docs are long-text knowledge (RFC §3.6): Markdown keeps its text,
 *  YAML/JSON may declare id/title/tags/scope/description explicitly. */
export function loadDomain(root: string): DomainDoc[] {
  const dir = join(root, "domain");
  if (!existsSync(dir)) return [];
  const out: DomainDoc[] = [];
  const walk = (d: string): void => {
    for (const entry of readdirSync(d).sort()) {
      const p = join(d, entry);
      if (statSync(p).isDirectory()) { walk(p); continue; }
      const file = p.slice(root.length + 1);
      const text = readFileSync(p, "utf8");
      if (entry.endsWith(".md")) {
        const heading = text.split("\n").find((line) => line.startsWith("# "));
        out.push({
          file, id: domainIdFromFile(entry),
          ...(heading ? { title: heading.replace(/^#\s+/, "").trim() } : {}),
          text,
        });
      } else if (/\.(ya?ml|json)$/.test(entry)) {
        const data = (entry.endsWith(".json")
          ? JSON.parse(text) : parseYaml(text)) as Record<string, unknown>;
        out.push({
          file,
          id: typeof data.id === "string" ? data.id : domainIdFromFile(entry),
          ...(typeof data.title === "string" ? { title: data.title }
            : typeof data.name === "string" ? { title: data.name } : {}),
          ...(Array.isArray(data.tags)
            ? { tags: data.tags.filter((t): t is string => typeof t === "string") }
            : {}),
          ...(typeof data.scope === "string" ? { scope: data.scope } : {}),
          ...(typeof data.description === "string"
            ? { description: data.description } : {}),
          text: typeof data.text === "string" ? data.text
            : typeof data.description === "string" ? data.description : text,
        });
      }
    }
  };
  walk(dir);
  return out;
}

/** Evidence run indexes only: JSON objects carrying a runId. Other files in
 *  evidence/ are left alone rather than guessed at. */
export function loadEvidence(root: string): Loaded<Record<string, unknown>>[] {
  return loadDir<Record<string, unknown>>(root, "evidence")
    .filter((item) => item.file.endsWith(".json")
      && item.data && typeof item.data === "object"
      && typeof item.data.runId === "string");
}

export function loadProject(rootArg: string): Project {
  const root = resolve(rootArg);
  const profilePath = join(root, "rift.yaml");
  if (!existsSync(profilePath)) {
    throw new Error(`rift.yaml not found in ${root} (use --project <directory>)`);
  }
  return {
    root,
    profile: parseYaml(readFileSync(profilePath, "utf8")) as Record<string, unknown>,
    capabilities: loadDir(root, "capabilities"),
    scenarios: loadDir(root, "scenarios"),
    recipes: loadDir(root, "recipes"),
    assertions: loadDir(root, "assertions"),
    candidates: loadDir(root, "candidates"),
    fixtures: loadDir(root, "fixtures"),
    openapi: loadOpenApi(root),
    domain: loadDomain(root),
    evidence: loadEvidence(root),
    negativeKnowledge: loadDir(root, "knowledge/negative"),
  };
}

export interface EnvironmentProfile {
  name: string; baseUrl: string;
  /** Phase 5: device selection for mobile recipes (§16). */
  device?: { platform?: "ios" | "android"; id?: string; serial?: string; udid?: string; app?: string };
  /** Phase 6 remote runner (RFC §16): endpoint + execute/health paths;
   *  tokenSecret is a secret REFERENCE name only (§12.2), remote=true makes
   *  regression dispatch to the endpoint by default. */
  runner?: {
    endpoint: string; healthPath?: string; executePath?: string;
    tokenSecret?: string; allowedHttpOrigins?: string[]; remote?: boolean;
  };
  /** RFC-0002 §5.2: raw profile block; absence means not allowed.
   *  `policy` carries project-declared exploration policy rules
   *  (business vocabulary lives here, not in framework code). */
  exploration?: {
    allowed?: boolean;
    policy?: {
      deny_terms?: string[]; write_terms?: string[];
      read_terms?: string[]; read_roles?: string[];
      read_paths?: string[];
    };
  };
  /** Resolved at read time: true only on explicit allowed:true. */
  explorationAllowed: boolean;
}
export function resolveEnvironment(
  project: Project, requested?: string,
): EnvironmentProfile {
  const envs = (project.profile.environments ?? {}) as
    Record<string, Omit<EnvironmentProfile, "name">>;
  const names = Object.keys(envs).sort();
  const name = requested ?? (names.includes("local") ? "local" : names[0]);
  if (!name || !envs[name]) {
    throw new Error(`environment "${requested ?? ""}" not defined in rift.yaml (have: ${names.join(", ") || "none"})`);
  }
  const env = envs[name] as Omit<EnvironmentProfile, "name">;
  return {
    name, baseUrl: env.baseUrl,
    ...(env.device ? { device: env.device } : {}),
    ...(env.runner ? { runner: env.runner } : {}),
    ...(env.exploration ? { exploration: env.exploration } : {}),
    explorationAllowed: isExplorationAllowed(env),
  };
}

/** Project-declared exploration policy rules from the environment
 *  profile, normalized to the explorer contract. Only string entries
 *  survive; anything malformed is dropped (fail-closed: fewer rules
 *  means more UNKNOWN pauses, never more allows). */
export function explorationPolicyRules(env: EnvironmentProfile): {
  denyTerms?: string[]; writeTerms?: string[]; readTerms?: string[];
  readRoles?: string[]; readPaths?: string[];
} | undefined {
  const policy = env.exploration?.policy;
  if (!policy || typeof policy !== "object") return undefined;
  const terms = (v: unknown): string[] | undefined => {
    if (!Array.isArray(v)) return undefined;
    const out = v.filter((t): t is string =>
      typeof t === "string" && t.trim().length > 0);
    return out.length > 0 ? out : undefined;
  };
  const rules = {
    ...(terms(policy.deny_terms) ? { denyTerms: terms(policy.deny_terms) } : {}),
    ...(terms(policy.write_terms) ? { writeTerms: terms(policy.write_terms) } : {}),
    ...(terms(policy.read_terms) ? { readTerms: terms(policy.read_terms) } : {}),
    ...(terms(policy.read_roles) ? { readRoles: terms(policy.read_roles) } : {}),
    ...(terms(policy.read_paths) ? { readPaths: terms(policy.read_paths) } : {}),
  };
  return Object.keys(rules).length > 0 ? rules : undefined;
}

export interface ExplorationDomainDoc {
  id: string;
  title?: string;
  text: string;
}

const MAX_DOMAIN_DOCS = 8;
const MAX_DOMAIN_DOC_CHARS = 2_500;
const MAX_DOMAIN_TOTAL_CHARS = 4_000;

/** Bounded, redacted project domain docs for the proposer (business
 *  reference only; no plannedWrites/target hints). */
export function explorationDomainContext(project: Project): ExplorationDomainDoc[] {
  const secretValues = Object.values(secretRefs(project))
    .map((name) => process.env[name])
    .filter((value): value is string =>
      typeof value === "string" && value.length >= 4);
  const redact = (text: string): string => {
    let out = text;
    for (const secret of secretValues) out = out.replaceAll(secret, "<redacted>");
    return out;
  };
  const docs: ExplorationDomainDoc[] = [];
  let remaining = MAX_DOMAIN_TOTAL_CHARS;
  for (const doc of [...project.domain].sort((a, b) => a.file.localeCompare(b.file))) {
    if (docs.length >= MAX_DOMAIN_DOCS || remaining <= 1) break;
    const raw = doc.text.trim();
    if (!raw) continue;
    const limit = Math.min(MAX_DOMAIN_DOC_CHARS, remaining);
    const redacted = redact(raw);
    const text = redacted.length > limit ? `${redacted.slice(0, limit)}…` : redacted;
    docs.push({
      id: doc.id,
      ...(doc.title ? { title: doc.title } : {}),
      text,
    });
    remaining -= text.length;
  }
  return docs;
}

/** Secret reference -> env var name: RIFT_SECRET_<REF> (§12.2). */
export function secretEnvName(ref: string): string {
  return `RIFT_SECRET_${ref.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
}

/** The profile stores only references; values come from the process
 *  environment under the ref-derived environment variable. */
export function secretRefs(project: Project): Record<string, string> {
  const creds = (project.profile.credentials ?? {}) as
    Record<string, { secret: string }>;
  const refs: Record<string, string> = {};
  for (const value of Object.values(creds)) {
    if (value?.secret) {
      refs[value.secret] = secretEnvName(value.secret);
    }
  }
  return refs;
}

/** RFC-0002 Q1: a BYOK api key secret ref must resolve to a declared
 *  credentials.<name>.secret entry. This is a runtime cross-field check:
 *  JSON Schema cannot validate references across sibling objects. */
export function validateByokSecret(profile: Record<string, unknown>): string[] {
  const framework = profile.framework as Record<string, unknown> | undefined;
  const ai = framework?.ai as Record<string, unknown> | undefined;
  const apiKeySecret = ai?.api_key_secret;
  if (typeof apiKeySecret !== "string" || apiKeySecret.length === 0) return [];
  const creds = (profile.credentials ?? {}) as Record<string, { secret?: unknown }>;
  const declared = Object.values(creds)
    .some((value) => value?.secret === apiKeySecret);
  return declared
    ? []
    : [`framework.ai.api_key_secret "${apiKeySecret}" does not reference credentials.<name>.secret`];
}

export function byId<T extends { id: string }>(items: Loaded<T>[]): Map<string, T> {
  return new Map(items.map((i) => [i.data.id, i.data]));
}

/** OpenAPI spec lives at api/openapi.yaml (or .json) in the project repo. */
export function loadOpenApi(
  root: string,
): { file: string; spec: OpenApiSpec } | undefined {
  for (const name of ["api/openapi.yaml", "api/openapi.yml", "api/openapi.json"]) {
    const path = join(root, name);
    if (existsSync(path)) {
      const text = readFileSync(path, "utf8");
      const spec = (name.endsWith(".json")
        ? JSON.parse(text) : parseYaml(text)) as OpenApiSpec;
      return { file: name, spec };
    }
  }
  return undefined;
}
