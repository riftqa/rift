import type {
  AssertionContract, Candidate, Capability, Health, Lifecycle,
  NegativeKnowledge, Platform, Recipe, ReuseCheckStatus, ReuseDecision,
  Scenario,
} from "@rift/contracts";

/**
 * Phase 2 RSI knowledge engine (RFC-0001 §8, §16 Phase 2).
 *
 * Knowledge Registry over a project test repository's assets with L0–L3
 * progressive retrieval: exact ID/tag first, then scope filtering, then
 * keyword/token semantic similarity over purpose/name/description. No vector
 * database (RFC §8.2, §18.3): similarity is deterministic token coverage, so
 * the same project always produces the same ranking and the same index.
 *
 * This package is pure: callers (the CLI) load files and persist
 * `knowledge/index.json`; everything here operates on in-memory assets.
 */

export type KnowledgeKind =
  | "capability" | "recipe" | "scenario" | "assertion" | "candidate" | "domain";

export interface LoadedAsset<T> { file: string; data: T; }

/** A domain knowledge document (domain/*.md|*.yaml), pre-parsed by the caller. */
export interface DomainDoc {
  file: string; id: string; title?: string; tags?: string[];
  scope?: string; description?: string; text: string;
}

export interface KnowledgeAssets {
  capabilities?: LoadedAsset<Capability>[];
  scenarios?: LoadedAsset<Scenario>[];
  recipes?: LoadedAsset<Recipe>[];
  assertions?: LoadedAsset<AssertionContract>[];
  candidates?: LoadedAsset<Candidate>[];
  domain?: DomainDoc[];
  /** Parsed evidence/*.json run indexes (raw; fields read defensively). */
  evidence?: LoadedAsset<Record<string, unknown>>[];
  /** knowledge/negative/*.yaml failure records (RFC-0002 §6.3). Their
   *  cumulative tokens_used is failed-exploration cost and belongs in
   *  metrics totals, not only successful candidate provenance. */
  negativeKnowledge?: LoadedAsset<NegativeKnowledge>[];
}

/** L0 entry (RFC §8.2): ID, tags, index, status — enough for fast location. */
export interface KnowledgeEntry {
  id: string; kind: KnowledgeKind; tags: string[];
  lifecycle?: Lifecycle; health?: Health;
  /** Scope paths, e.g. "demo-shop/checkout/order-summary" (app/page/container). */
  scope?: string[];
  capabilityId?: string; platform?: Platform;
  file: string;
}

export interface SearchFilters { kind?: KnowledgeKind; tag?: string; scope?: string; }
export type MatchKind = "exact-id" | "exact-tag" | "capability" | "semantic" | "listed";
export interface SearchResult extends KnowledgeEntry {
  match: MatchKind; score: number;
}

export interface CapabilityView {
  id: string; name: string; purpose?: string; file: string;
  assertionContracts: string[];
  recipes: Array<{
    id: string; platform: Platform; version: string;
    lifecycle: Lifecycle; health?: Health; reuseCount: number;
  }>;
  usedByScenarios: string[];
}
export interface RecipeView {
  id: string; capabilityId: string; platform: Platform; version: string;
  lifecycle: Lifecycle; health?: Health; file: string;
  reuseCount: number; usedByScenarios: string[];
}

export type GapReason =
  | "missing_capability" | "missing_recipe" | "only_unverified_recipe"
  | "unhealthy_recipe"
  | "retired_recipe" | "ambiguous_recipe"
  | "platform_mismatch" | "recipe_capability_mismatch" | "invalid_assertion_contract"
  | "version_mismatch" | "precondition_unmet" | "tested_not_allowed";

/** RFC-0002 §3.6 reuse-policy inputs. Fields absent from the knowledge
 *  contracts (environment applicability, version pins, structured
 *  preconditions) are reported as unchecked in decision reasons —
 *  honest gaps, never silently claimed as verified. */
export interface ResolveOptions {
  environment?: string;
  /** Project policy for TESTED reuse; default true (RFC §3.6). */
  allowTested?: boolean;
  expectedRecipeVersions?: Record<string, string>;
  satisfiedPreconditions?: string[];
}
export interface ResolvedRef {
  capabilityId: string; recipeId: string; version: string;
  lifecycle: Lifecycle; health?: Health; file: string;
}
export interface GapRef {
  capabilityId: string; reason: GapReason; detail: string;
  candidateRecipes?: Array<{ id: string; lifecycle: Lifecycle; platform: Platform }>;
}
export interface ResolveResult {
  scenarioId: string; platform: Platform;
  totalRefs: number; resolved: ResolvedRef[]; gaps: GapRef[];
  /** RFC-0002 §3.6 provenance: every reuse decision, rejected included. */
  reuseDecisions: ReuseDecision[];
}

/**
 * RFC-0002 §3.6 reuse policy: retrieval is discovery, policy is the
 * decision. Lifecycle × health matrix plus platform, version pin,
 * assertion-contract validity and precondition checks where the
 * contracts carry data. Missing health means HEALTHY (stated compat
 * policy, same as the compiler health gate).
 */
export function evaluateReusePolicy(
  recipe: Recipe,
  capability: Capability,
  platform: Platform,
  options: ResolveOptions = {},
  assertionExists: (id: string) => boolean = () => false,
): { decision: ReuseDecision; gapReason?: GapReason } {
  const health: Health = recipe.health ?? "HEALTHY";
  const notes: string[] = [];
  if (recipe.health === undefined) notes.push("health undeclared, treated HEALTHY");
  if (health === "AGING") notes.push("aging reminder");
  if (recipe.lifecycle === "TESTED") notes.push("TESTED");
  if (options.environment !== undefined) {
    notes.push(`environment "${options.environment}" applicability not declared in contracts (unchecked)`);
  }
  const expectedVersion = options.expectedRecipeVersions?.[capability.id];
  if (expectedVersion === undefined) notes.push("version compatibility not pinned (unchecked)");
  if (options.satisfiedPreconditions === undefined
    && capability.preconditions.length > 0) {
    notes.push("preconditions are free-text and were not supplied as satisfied (unchecked)");
  }
  // Per-dimension verified/unchecked/incompatible (PR #9 hardening):
  // unchecked = no declaration to verify against, never full compat.
  const checks: Record<string, ReuseCheckStatus> = {
    lifecycle: "verified", health: "verified", platform: "verified",
    capability: "verified",
    assertion_contracts: "verified",
    environment: "unchecked",
    version: expectedVersion === undefined ? "unchecked" : "verified",
    preconditions: capability.preconditions.length === 0
      || options.satisfiedPreconditions !== undefined ? "verified" : "unchecked",
  };
  const reject = (gapReason: GapReason, reason: string,
    incompatible: string[] = []) => {
    for (const dim of incompatible) checks[dim] = "incompatible";
    return {
      decision: {
        capability: capability.id, recipe_version: recipe.version,
        lifecycle: recipe.lifecycle, health,
        decision: "rejected" as const,
        reason: `${reason} [recipe ${recipe.id}]`, checks,
      },
      gapReason,
    };
  };
  if (recipe.platform !== platform) {
    return reject("platform_mismatch",
      `recipe platform ${recipe.platform} does not match requested ${platform}`, ["platform"]);
  }
  if (recipe.capabilityId !== capability.id) {
    return reject("recipe_capability_mismatch",
      `recipe belongs to capability ${recipe.capabilityId}, not declared capability ${capability.id}`,
      ["capability"]);
  }
  if (recipe.lifecycle === "UNVERIFIED") {
    return reject("only_unverified_recipe", "UNVERIFIED knowledge is never reused", ["lifecycle"]);
  }
  if (recipe.lifecycle === "RETIRED") {
    return reject("retired_recipe",
      `RETIRED knowledge is never reused${recipe.retirement?.replacedBy ? ` (replaced by ${recipe.retirement.replacedBy})` : ""}`, ["lifecycle"]);
  }
  if (health === "SUSPECT" || health === "BROKEN") {
    return reject("unhealthy_recipe",
      `${recipe.lifecycle} but health ${health}; not reused as trusted knowledge (repair or re-verify first)`, ["health"]);
  }
  if (recipe.lifecycle === "TESTED" && options.allowTested === false) {
    return reject("tested_not_allowed",
      "TESTED reuse disabled by project policy (allowTested=false)", ["lifecycle"]);
  }
  if (expectedVersion !== undefined && expectedVersion !== recipe.version) {
    return reject("version_mismatch",
      `recipe version ${recipe.version} does not match expected ${expectedVersion}`, ["version"]);
  }
  const contractIds = [
    ...(capability.assertionContracts ?? []),
    ...recipe.steps.flatMap((s) => s.assertions
      .map((a) => a.contract).filter((c): c is string => Boolean(c))),
  ];
  const missingContracts = sortedUnique(contractIds.filter((id) => !assertionExists(id)));
  if (missingContracts.length > 0) {
    return reject("invalid_assertion_contract",
      `assertion contract(s) not found: ${missingContracts.join(", ")}`, ["assertion_contracts"]);
  }
  if (options.satisfiedPreconditions !== undefined) {
    const unmet = capability.preconditions
      .filter((pre) => !options.satisfiedPreconditions?.includes(pre));
    if (unmet.length > 0) {
      return reject("precondition_unmet",
        `capability precondition(s) not satisfied: ${unmet.join("; ")}`, ["preconditions"]);
    }
  }
  return {
    decision: {
      capability: capability.id, recipe_version: recipe.version,
      lifecycle: recipe.lifecycle, health,
      decision: "reused", checks,
      reason: `policy-pass [recipe ${recipe.id}]; verified: ${Object.entries(checks).filter(([, s]) => s === "verified").map(([d]) => d).join(",")}; unchecked (not verified compatible): ${Object.entries(checks).filter(([, s]) => s === "unchecked").map(([d]) => d).join(",") || "none"}${notes.length ? `; notes: ${notes.join("; ")}` : ""}`,
    },
  };
}
/** Phase 5 (RFC §16): per-platform coverage of one capability — the same
 *  business capability may have web/ios/android/api/performance recipes;
 *  coverage shows which platforms can reuse knowledge and where gaps are. */
export interface PlatformCoverageCell {
  platform: Platform; status: "covered" | "gap";
  recipeId?: string; version?: string; lifecycle?: Lifecycle;
  reason?: GapReason; detail?: string;
}
export interface CapabilityCoverage {
  capabilityId: string; cells: PlatformCoverageCell[];
  coveredPlatforms: Platform[]; gapPlatforms: Platform[];
}
export const ALL_PLATFORMS: Platform[] =
  ["web", "ios", "android", "api", "performance"];

export interface ImpactResult {
  id: string; kind: KnowledgeKind; alsoMatches?: KnowledgeKind[];
  capabilities: string[]; recipes: string[]; scenarios: string[];
  assertions: string[]; candidates: string[];
}

/**
 * Phase 6 (RFC §16, §5.5): file-level impact analysis for CI test
 * selection. A changed file maps to the knowledge asset it belongs to
 * (or to config/generated/fixture/index pseudo-assets); the affected
 * scenarios are the ones selected for re-running.
 */
export type ImpactFileKind = KnowledgeKind | "fixture" | "generated" | "config" | "index";
export interface ImpactFileMapping {
  file: string; kind: ImpactFileKind; id: string; scenarios: string[];
}
export interface ImpactFilesResult {
  changedFiles: string[];
  mapped: ImpactFileMapping[];
  unmappedFiles: string[];
  capabilities: string[]; recipes: string[]; scenarios: string[];
  assertions: string[]; candidates: string[];
  /** Scenarios selected for re-running; identical to `scenarios`. */
  selectedScenarios: string[];
}

/**
 * Phase 6 (RFC §16, §9.2–9.3): knowledge health governance report.
 * Health is derived, never persisted here: a recipe meeting the §9.3
 * aging double condition reports effective health AGING unless it is
 * already SUSPECT/BROKEN. RETIRED recipes stay listed (reason
 * "retired") but are excluded from every queue and from the health
 * distribution; the lifecycle distribution counts all recipes.
 */
export interface HealthReportRecipe {
  id: string; capabilityId: string; platform: Platform;
  lifecycle: Lifecycle; health: Health;
  lastSuccessAt: string | null; daysSinceLastSuccess: number | null;
  successfulRunsInWindow: number;
  aging: boolean; staleCandidate: boolean; reasons: string[];
}
export interface HealthReport {
  generatedAt: string; agingDays: number;
  distribution: Record<Health, number>;
  lifecycleDistribution: Record<string, number>;
  recipes: HealthReportRecipe[];
  queues: {
    broken: string[]; suspect: string[]; aging: string[];
    staleCandidates: string[]; unverified: string[];
  };
  coverageGaps: Array<{ capabilityId: string; gapPlatforms: string[] }>;
}

export interface Ratio { value: number | null; numerator: number; denominator: number; }
export interface Metrics {
  platform: Platform;
  counts: {
    scenarios: number; capabilities: number; recipes: number;
    assertions: number; candidates: number; domainDocs: number;
    evidenceRuns: number;
  };
  totalCapabilityRefs: number; resolvedRefs: number; gapRefs: number;
  knowledgeReuseRate: Ratio;
  explorationRatio: Ratio;
  cacheHitRate: Ratio;
  knowledgeCoverage: Ratio;
  tokenPerScenario: {
    value: number | null;
    /** Total recorded exploration tokens (successful + failed); kept
     *  under the historical name for compatibility. */
    recordedExplorationTokens: number | null;
    /** Candidate/evidence provenance tokens (exploration that produced
     *  a candidate or recorded run). Null when none recorded. */
    successfulExplorationTokens: number | null;
    /** Negative-knowledge tokens_used (failed attempts). Null when no
     *  failure record carries a token count — absence is not zero. */
    failedExplorationTokens: number | null;
    /** successful + failed over whichever classes are recorded. */
    totalExplorationTokens: number | null;
    sources: string[]; regressionTokensPerScenario: 0;
  };
  regressionLlmCalls: { value: 0; basis: string; recordedInEvidence: number | null };
  recipeReuseCounts: RecipeView[];
  verificationSuccessRate: Ratio & {
    passedCandidates: number; candidatesWithAttempts: number;
    totalAttempts: number; passedAttempts: number;
  };
}

export interface KnowledgeIndex {
  schemaVersion: "0.1";
  generatedBy: string;
  counts: Record<KnowledgeKind, number>;
  entries: KnowledgeEntry[];
  capabilities: CapabilityView[];
  recipes: RecipeView[];
}

const KIND_ORDER: KnowledgeKind[] =
  ["capability", "recipe", "scenario", "assertion", "candidate", "domain"];
const USABLE: Lifecycle[] = ["TESTED", "STABLE"];

/** Lowercase word tokens; CJK text contributes one token per character so
 *  Chinese purposes/names remain searchable without a segmenter. */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  for (const match of text.toLowerCase().matchAll(/[a-z0-9]+|[぀-ヿ㐀-鿿豈-﫿]/g)) {
    tokens.push(match[0]);
  }
  return tokens;
}

/** Deterministic semantic similarity: fraction of query tokens present in the
 *  document, with a small bonus for an exact phrase substring. 0..1. */
export function semanticScore(query: string, document: string): number {
  const queryTokens = [...new Set(tokenize(query))];
  if (queryTokens.length === 0) return 0;
  const docTokens = new Set(tokenize(document));
  const matched = queryTokens.filter((t) => docTokens.has(t)).length;
  let score = matched / queryTokens.length;
  const phrase = query.trim().toLowerCase();
  if (phrase.length >= 3 && document.toLowerCase().includes(phrase)) {
    score = Math.min(1, score + 0.1);
  }
  return score;
}

function sortedUnique(values: string[]): string[] {
  return [...new Set(values)].sort();
}
/** Normalize a repo-relative path for impact matching: forward slashes,
 *  no leading "./" segments. */
function normalizePath(path: string): string {
  let normalized = path.trim().replace(/\\/g, "/");
  while (normalized.startsWith("./")) normalized = normalized.slice(2);
  return normalized;
}
function parseTimestamp(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}
function recipeScopes(recipe: Recipe): string[] {
  return sortedUnique(recipe.steps.map((s) =>
    [s.scope.app, s.scope.page, s.scope.container].filter(Boolean).join("/")));
}
function scenarioCapabilityIds(scenario: Scenario): string[] {
  return scenario.capabilities.map((c) => (typeof c === "string" ? c : c.id));
}
function scopeMatches(scopes: string[] | undefined, filter: string): boolean {
  if (!scopes) return false;
  const f = filter.toLowerCase();
  return scopes.some((scope) => {
    const s = scope.toLowerCase();
    return s === f || s.startsWith(`${f}/`) || s.split("/").includes(f);
  });
}
function ratio(numerator: number, denominator: number): Ratio {
  return {
    value: denominator === 0 ? null : numerator / denominator,
    numerator, denominator,
  };
}
function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
/** Recorded exploration tokens, only from fields an explorer/run actually
 *  wrote; absence stays absence (metrics report n/a, never an estimate). */
function recordedTokens(record: Record<string, unknown>): number | undefined {
  for (const key of ["explorationTokens", "tokens", "tokenCount", "totalTokens"]) {
    const v = asNumber(record[key]);
    if (v !== undefined) return v;
  }
  for (const key of ["llm", "usage"]) {
    const nested = record[key];
    if (nested && typeof nested === "object") {
      const inner = nested as Record<string, unknown>;
      const v = asNumber(inner.explorationTokens) ?? asNumber(inner.tokens)
        ?? asNumber(inner.totalTokens) ?? asNumber(inner.total_tokens);
      if (v !== undefined) return v;
    }
  }
  return undefined;
}

interface Record_ {
  entry: KnowledgeEntry;
  name?: string;
  searchText: string;
  asset: unknown;
}

export class KnowledgeRegistry {
  private readonly assets: Required<KnowledgeAssets>;
  private readonly records: Record_[] = [];

  constructor(assets: KnowledgeAssets) {
    this.assets = {
      capabilities: assets.capabilities ?? [],
      scenarios: assets.scenarios ?? [],
      recipes: assets.recipes ?? [],
      assertions: assets.assertions ?? [],
      candidates: assets.candidates ?? [],
      domain: assets.domain ?? [],
      evidence: assets.evidence ?? [],
      negativeKnowledge: assets.negativeKnowledge ?? [],
    };
    for (const { file, data: cap } of this.assets.capabilities) {
      this.records.push({
        entry: {
          id: cap.id, kind: "capability", tags: sortedUnique(cap.tags ?? []),
          ...(cap.scope ? { scope: [cap.scope] } : {}), file,
        },
        name: cap.name,
        searchText: [cap.id, cap.name, cap.purpose, cap.description,
          ...(cap.tags ?? []), ...cap.preconditions, ...cap.postconditions]
          .filter(Boolean).join(" "),
        asset: cap,
      });
    }
    for (const { file, data: recipe } of this.assets.recipes) {
      this.records.push({
        entry: {
          id: recipe.id, kind: "recipe", tags: sortedUnique(recipe.tags ?? []),
          lifecycle: recipe.lifecycle,
          ...(recipe.health ? { health: recipe.health } : {}),
          scope: recipeScopes(recipe), capabilityId: recipe.capabilityId,
          platform: recipe.platform, file,
        },
        searchText: [recipe.id, recipe.capabilityId, recipe.platform,
          ...(recipe.tags ?? []),
          ...recipe.steps.flatMap((s) => [
            s.step_key, s.semantic.purpose, s.semantic.accessible_name ?? "",
            s.scope.app, s.scope.page ?? "", s.scope.container ?? "",
          ])].join(" "),
        asset: recipe,
      });
    }
    for (const { file, data: scenario } of this.assets.scenarios) {
      this.records.push({
        entry: {
          id: scenario.id, kind: "scenario",
          tags: sortedUnique(scenario.tags ?? []), file,
        },
        name: scenario.name,
        searchText: [scenario.id, scenario.name, scenario.title,
          scenario.description, ...(scenario.tags ?? []),
          ...scenarioCapabilityIds(scenario), ...scenario.assertions]
          .filter(Boolean).join(" "),
        asset: scenario,
      });
    }
    for (const { file, data: assertion } of this.assets.assertions) {
      this.records.push({
        entry: {
          id: assertion.id, kind: "assertion",
          tags: sortedUnique(assertion.tags ?? []), file,
        },
        searchText: [assertion.id, assertion.kind, assertion.description,
          ...(assertion.tags ?? [])].filter(Boolean).join(" "),
        asset: assertion,
      });
    }
    for (const { file, data: candidate } of this.assets.candidates) {
      this.records.push({
        entry: {
          id: candidate.id, kind: "candidate",
          tags: sortedUnique(candidate.tags ?? []),
          lifecycle: candidate.recipe.lifecycle,
          ...(candidate.recipe.health ? { health: candidate.recipe.health } : {}),
          scope: recipeScopes(candidate.recipe),
          capabilityId: candidate.recipe.capabilityId,
          platform: candidate.recipe.platform, file,
        },
        searchText: [candidate.id, candidate.scenario, candidate.recipe.id,
          candidate.recipe.capabilityId, ...(candidate.tags ?? []),
          ...candidate.recipe.steps.map((s) => s.semantic.purpose)].join(" "),
        asset: candidate,
      });
    }
    for (const doc of this.assets.domain) {
      this.records.push({
        entry: {
          id: doc.id, kind: "domain", tags: sortedUnique(doc.tags ?? []),
          ...(doc.scope ? { scope: [doc.scope] } : {}), file: doc.file,
        },
        ...(doc.title ? { name: doc.title } : {}),
        searchText: [doc.id, doc.title, doc.description, ...(doc.tags ?? []),
          doc.text].filter(Boolean).join(" "),
        asset: doc,
      });
    }
    this.records.sort((a, b) =>
      KIND_ORDER.indexOf(a.entry.kind) - KIND_ORDER.indexOf(b.entry.kind)
      || (a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0)
      || (a.entry.file < b.entry.file ? -1 : 1));
  }

  /** All L0 entries, deterministic order (kind, then id, then file). */
  entries(): KnowledgeEntry[] {
    return this.records.map((r) => r.entry);
  }

  private filtered(filters: SearchFilters): Record_[] {
    return this.records.filter((r) =>
      (!filters.kind || r.entry.kind === filters.kind)
      && (!filters.tag
        || r.entry.tags.some((t) => t.toLowerCase() === filters.tag?.toLowerCase()))
      && (!filters.scope || scopeMatches(r.entry.scope, filters.scope)));
  }

  /**
   * Retrieval (RFC §8.2 order): exact ID, then exact tag / capability, then
   * semantic token similarity — within kind/tag/scope filters. Without a
   * query, lists every filtered entry. Results carry lifecycle/health.
   */
  list(filters: SearchFilters & { query?: string } = {}): SearchResult[] {
    const pool = this.filtered(filters);
    const query = filters.query?.trim();
    if (!query) {
      return pool.map((r) => ({ ...r.entry, match: "listed" as const, score: 0 }));
    }
    const q = query.toLowerCase();
    const ranked: Array<SearchResult & { tier: number }> = [];
    for (const r of pool) {
      let tier: number; let match: MatchKind; let score: number;
      if (r.entry.id.toLowerCase() === q) {
        tier = 0; match = "exact-id"; score = 1;
      } else if (r.entry.tags.some((t) => t.toLowerCase() === q)) {
        tier = 1; match = "exact-tag"; score = 1;
      } else if (r.entry.capabilityId?.toLowerCase() === q) {
        tier = 1; match = "capability"; score = 1;
      } else {
        score = semanticScore(query, r.searchText);
        if (score <= 0) continue;
        tier = 2; match = "semantic";
      }
      ranked.push({ ...r.entry, match, score, tier });
    }
    ranked.sort((a, b) => a.tier - b.tier || b.score - a.score
      || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return ranked.map(({ tier: _tier, ...rest }) => rest);
  }

  search(query: string, filters: SearchFilters = {}): SearchResult[] {
    return this.list({ ...filters, query });
  }

  private capabilityById(id: string): LoadedAsset<Capability> | undefined {
    return this.assets.capabilities.find((c) => c.data.id === id);
  }
  private assertionById(id: string): AssertionContract | undefined {
    return this.assets.assertions.find((a) => a.data.id === id)?.data;
  }
  private recipesForCapability(capabilityId: string): LoadedAsset<Recipe>[] {
    return this.assets.recipes
      .filter((r) => r.data.capabilityId === capabilityId)
      .sort((a, b) => (a.data.id < b.data.id ? -1 : 1));
  }
  private scenariosUsing(capabilityId: string): string[] {
    return sortedUnique(this.assets.scenarios
      .filter((s) => scenarioCapabilityIds(s.data).includes(capabilityId))
      .map((s) => s.data.id));
  }

  /**
   * Recipe selection mirroring the compiler (RFC §5.2): a declared
   * implementation for the platform is authoritative; otherwise the unique
   * recipe for capability+platform. Every candidate passes the RFC-0002
   * §3.6 reuse policy; all decisions (rejected included) are returned for
   * provenance. Only policy-passing TESTED/STABLE recipes resolve.
   */
  private selectRecipe(
    capability: Capability, platform: Platform, options: ResolveOptions = {},
  ): { recipe?: LoadedAsset<Recipe>; gap?: GapRef; decisions: ReuseDecision[] } {
    const decisions: ReuseDecision[] = [];
    const gap = (
      reason: GapReason, detail: string,
      candidates: LoadedAsset<Recipe>[] = [],
    ): { gap: GapRef; decisions: ReuseDecision[] } => ({
      gap: {
        capabilityId: capability.id, reason, detail,
        ...(candidates.length > 0 ? {
          candidateRecipes: candidates.map((c) => ({
            id: c.data.id, lifecycle: c.data.lifecycle, platform: c.data.platform,
          })),
        } : {}),
      },
      decisions,
    });
    const evaluate = (r: LoadedAsset<Recipe>) => {
      const result = evaluateReusePolicy(
        r.data, capability, platform, options,
        (id) => this.assertionById(id) !== undefined);
      decisions.push(result.decision);
      return result;
    };
    const impl = (capability.implementations ?? []).find((i) => i.platform === platform);
    if (impl) {
      const found = this.assets.recipes.find((r) => r.data.id === impl.recipeId);
      if (!found) {
        decisions.push({
          capability: capability.id, decision: "rejected",
          reason: `declared ${platform} implementation "${impl.recipeId}" not found in recipes/`,
        });
        return gap("missing_recipe",
          `capability declares ${platform} implementation "${impl.recipeId}" but no such recipe exists in recipes/`);
      }
      const result = evaluate(found);
      if (result.gapReason) {
        return gap(result.gapReason,
          `recipe "${found.data.id}": ${result.decision.reason}`, [found]);
      }
      return { recipe: found, decisions };
    }
    const all = this.recipesForCapability(capability.id);
    const evaluated = all.map((r) => ({ asset: r, result: evaluate(r) }));
    const usable = evaluated.filter((e) => !e.result.gapReason);
    if (usable.length === 1) {
      return { recipe: (usable[0] as { asset: LoadedAsset<Recipe> }).asset, decisions };
    }
    if (usable.length > 1) {
      for (const e of usable) {
        e.result.decision.decision = "rejected";
        e.result.decision.reason =
          `ambiguous_recipe: multiple policy-passing ${platform} recipes (declare implementations to choose) [recipe ${e.asset.data.id}]`;
      }
      return gap("ambiguous_recipe",
        `multiple usable ${platform} recipes for capability "${capability.id}": ${usable.map((e) => e.asset.data.id).join(", ")} (declare implementations to choose)`,
        usable.map((e) => e.asset));
    }
    if (all.length === 0) {
      decisions.push({
        capability: capability.id, decision: "rejected",
        reason: `no recipe at all for capability "${capability.id}"`,
      });
      return gap("missing_recipe", `no recipe at all for capability "${capability.id}"`);
    }
    const samePlatform = evaluated.filter((e) => e.asset.data.platform === platform);
    if (samePlatform.length === 0) {
      return gap("missing_recipe",
        `no ${platform} recipe for capability "${capability.id}" (recipes exist for: ${sortedUnique(all.map((r) => r.data.platform)).join(", ")})`,
        all);
    }
    // Report the most actionable rejection first.
    const priority: GapReason[] = [
      "unhealthy_recipe", "recipe_capability_mismatch", "invalid_assertion_contract", "version_mismatch",
      "precondition_unmet", "tested_not_allowed", "only_unverified_recipe",
      "retired_recipe", "platform_mismatch",
    ];
    const chosen = priority
      .map((reason) => samePlatform.find((e) => e.result.gapReason === reason))
      .find(Boolean) ?? samePlatform[0];
    const chosenReason = chosen?.result.gapReason ?? "missing_recipe";
    return gap(chosenReason,
      `no reusable ${platform} recipe for capability "${capability.id}": ${samePlatform.map((e) => `${e.asset.data.id} (${e.result.decision.reason})`).join(", ")}`,
      samePlatform.map((e) => e.asset));
  }

  /**
   * Retrieval-driven resolution (RFC §8.2 "Reuse or Explore"): per capability
   * reference in the scenario, the reused recipe or the explicit gap.
   * Resolved references are known steps — they need no exploration.
   */
  resolveScenario(scenarioId: string, platform: Platform = "web", options: ResolveOptions = {}): ResolveResult {
    const loaded = this.assets.scenarios.find((s) => s.data.id === scenarioId);
    if (!loaded) {
      throw new Error(`scenario "${scenarioId}" not found (have: ${
        this.assets.scenarios.map((s) => s.data.id).join(", ") || "none"})`);
    }
    const resolved: ResolvedRef[] = [];
    const gaps: GapRef[] = [];
    const reuseDecisions: ReuseDecision[] = [];
    const refs = scenarioCapabilityIds(loaded.data);
    const refPlatforms = loaded.data.capabilities.map((c) =>
      typeof c === "string" ? undefined : c.platform);
    for (const [refIndex, capabilityId] of refs.entries()) {
      const capability = this.capabilityById(capabilityId);
      if (!capability) {
        gaps.push({
          capabilityId, reason: "missing_capability",
          detail: `capability "${capabilityId}" is not defined in capabilities/`,
        });
        reuseDecisions.push({
          capability: capabilityId, decision: "rejected",
          reason: `capability "${capabilityId}" is not defined in capabilities/`,
        });
        continue;
      }
      // Phase 4: a pinned ref platform (Web+API cross-validation) wins
      // over the resolve default; scenario platform is the next default.
      const selection = this.selectRecipe(
        capability.data,
        refPlatforms[refIndex] ?? loaded.data.platform ?? platform, options);
      reuseDecisions.push(...selection.decisions);
      if (selection.recipe) {
        const r = selection.recipe.data;
        resolved.push({
          capabilityId, recipeId: r.id, version: r.version,
          lifecycle: r.lifecycle,
          ...(r.health ? { health: r.health } : {}),
          file: selection.recipe.file,
        });
      } else if (selection.gap) {
        gaps.push(selection.gap);
      }
    }
    return { scenarioId, platform, totalRefs: refs.length, resolved, gaps, reuseDecisions };
  }

  /** Phase 5: cross-platform coverage matrix for a scenario's capabilities
   *  (or every capability when scenarioId is omitted). */
  platformCoverage(scenarioId?: string): CapabilityCoverage[] {
    let capabilityIds: string[];
    if (scenarioId) {
      const loaded = this.assets.scenarios.find((s) => s.data.id === scenarioId);
      if (!loaded) {
        throw new Error(`scenario "${scenarioId}" not found (have: ${
          this.assets.scenarios.map((s) => s.data.id).join(", ") || "none"})`);
      }
      capabilityIds = [...new Set(scenarioCapabilityIds(loaded.data))];
    } else {
      capabilityIds = this.assets.capabilities.map((c) => c.data.id).sort();
    }
    return capabilityIds.map((capabilityId) => {
      const capability = this.capabilityById(capabilityId);
      const cells: PlatformCoverageCell[] = ALL_PLATFORMS.map((platform) => {
        if (!capability) {
          return {
            platform, status: "gap" as const, reason: "missing_capability" as GapReason,
            detail: `capability "${capabilityId}" is not defined in capabilities/`,
          };
        }
        const selection = this.selectRecipe(capability.data, platform);
        if (selection.recipe) {
          const r = selection.recipe.data;
          return {
            platform, status: "covered" as const, recipeId: r.id,
            version: r.version, lifecycle: r.lifecycle,
          };
        }
        return {
          platform, status: "gap" as const,
          reason: selection.gap?.reason, detail: selection.gap?.detail,
        };
      });
      return {
        capabilityId, cells,
        coveredPlatforms: cells.filter((c) => c.status === "covered").map((c) => c.platform),
        gapPlatforms: cells.filter((c) => c.status === "gap").map((c) => c.platform),
      };
    });
  }

  /** Scenario references (counting each occurrence) that select this recipe
   *  for its platform — transitive Scenario → Capability → Recipe reuse. */
  private recipeReuse(recipe: Recipe): { count: number; scenarios: string[] } {
    let count = 0;
    const scenarios: string[] = [];
    for (const scenario of this.assets.scenarios) {
      let used = false;
      const refs = scenario.data.capabilities.map((c) =>
        typeof c === "string" ? { id: c } : c);
      for (const ref of refs) {
        const capabilityId = ref.id;
        if (capabilityId !== recipe.capabilityId) continue;
        // Phase 4: only refs whose effective platform matches this recipe.
        const effective = ref.platform ?? scenario.data.platform ?? "web";
        if (effective !== recipe.platform) continue;
        const capability = this.capabilityById(capabilityId);
        if (!capability) continue;
        const selection = this.selectRecipe(capability.data, recipe.platform);
        const selected = selection.recipe?.data.id === recipe.id
          || (selection.gap?.reason === "ambiguous_recipe"
            && selection.gap.candidateRecipes?.some((c) => c.id === recipe.id));
        if (selected) { count++; used = true; }
      }
      if (used) scenarios.push(scenario.data.id);
    }
    return { count, scenarios: sortedUnique(scenarios) };
  }

  /** Capability Registry view: recipes per platform + scenario usage (§8). */
  capabilityRegistry(): CapabilityView[] {
    return [...this.assets.capabilities]
      .sort((a, b) => (a.data.id < b.data.id ? -1 : 1))
      .map(({ file, data: cap }) => ({
        id: cap.id, name: cap.name,
        ...(cap.purpose ? { purpose: cap.purpose } : {}),
        file,
        assertionContracts: cap.assertionContracts ?? [],
        recipes: this.recipesForCapability(cap.id).map(({ data: r }) => ({
          id: r.id, platform: r.platform, version: r.version,
          lifecycle: r.lifecycle,
          ...(r.health ? { health: r.health } : {}),
          reuseCount: this.recipeReuse(r).count,
        })),
        usedByScenarios: this.scenariosUsing(cap.id),
      }));
  }

  /** Recipe Registry view with transitive reuse counts (§8.4). */
  recipeRegistry(): RecipeView[] {
    return [...this.assets.recipes]
      .sort((a, b) => (a.data.id < b.data.id ? -1 : 1))
      .map(({ file, data: r }) => {
        const reuse = this.recipeReuse(r);
        return {
          id: r.id, capabilityId: r.capabilityId, platform: r.platform,
          version: r.version, lifecycle: r.lifecycle,
          ...(r.health ? { health: r.health } : {}),
          file, reuseCount: reuse.count, usedByScenarios: reuse.scenarios,
        };
      });
  }

  /** Scenario → Capability → Recipe dependency graph (RFC §5.5). */
  dependencyGraph(): {
    scenarioToCapabilities: Record<string, string[]>;
    capabilityToRecipes: Record<string, string[]>;
    capabilityToScenarios: Record<string, string[]>;
    recipeToCapability: Record<string, string>;
    recipeToScenarios: Record<string, string[]>;
  } {
    const scenarioToCapabilities: Record<string, string[]> = {};
    for (const s of this.assets.scenarios) {
      scenarioToCapabilities[s.data.id] = scenarioCapabilityIds(s.data);
    }
    const capabilityToRecipes: Record<string, string[]> = {};
    const capabilityToScenarios: Record<string, string[]> = {};
    for (const cap of this.assets.capabilities) {
      capabilityToRecipes[cap.data.id] =
        this.recipesForCapability(cap.data.id).map((r) => r.data.id);
      capabilityToScenarios[cap.data.id] = this.scenariosUsing(cap.data.id);
    }
    const recipeToCapability: Record<string, string> = {};
    const recipeToScenarios: Record<string, string[]> = {};
    for (const r of this.assets.recipes) {
      recipeToCapability[r.data.id] = r.data.capabilityId;
      recipeToScenarios[r.data.id] = this.recipeReuse(r.data).scenarios;
    }
    return {
      scenarioToCapabilities, capabilityToRecipes, capabilityToScenarios,
      recipeToCapability, recipeToScenarios,
    };
  }

  /** Impact analysis (RFC §5.5): what a recipe/capability change touches. */
  impact(id: string): ImpactResult {
    const matches = this.records.filter((r) => r.entry.id === id);
    if (matches.length === 0) {
      throw new Error(`knowledge id "${id}" not found (try: rift knowledge list)`);
    }
    // Recipe/capability are the primary impact subjects (§5.5); a scenario
    // sharing a capability's id is reported via alsoMatches, not merged.
    const primary = matches.find((r) => r.entry.kind === "recipe")
      ?? matches.find((r) => r.entry.kind === "capability")
      ?? matches[0] as Record_;
    const alsoMatches = sortedUnique(matches
      .filter((r) => r !== primary).map((r) => r.entry.kind)) as KnowledgeKind[];
    const base: ImpactResult = {
      id, kind: primary.entry.kind,
      ...(alsoMatches.length > 0 ? { alsoMatches } : {}),
      capabilities: [], recipes: [], scenarios: [], assertions: [], candidates: [],
    };
    if (primary.entry.kind === "recipe") {
      const recipe = primary.asset as Recipe;
      base.capabilities = [recipe.capabilityId];
      base.recipes = [recipe.id];
      base.scenarios = this.recipeReuse(recipe).scenarios;
      base.assertions = sortedUnique(recipe.steps
        .flatMap((s) => s.assertions.map((a) => a.contract))
        .filter((c): c is string => Boolean(c)));
      base.candidates = this.assets.candidates
        .filter((c) => c.data.recipe.capabilityId === recipe.capabilityId)
        .map((c) => c.data.id).sort();
    } else if (primary.entry.kind === "capability") {
      base.capabilities = [id];
      base.recipes = this.recipesForCapability(id).map((r) => r.data.id);
      base.scenarios = this.scenariosUsing(id);
      base.assertions = this.capabilityById(id)?.data.assertionContracts ?? [];
      base.candidates = this.assets.candidates
        .filter((c) => c.data.recipe.capabilityId === id)
        .map((c) => c.data.id).sort();
    } else if (primary.entry.kind === "candidate") {
      const candidate = primary.asset as Candidate;
      base.capabilities = [candidate.recipe.capabilityId];
      base.recipes = [candidate.recipe.id];
      base.scenarios = sortedUnique([
        candidate.scenario, ...this.scenariosUsing(candidate.recipe.capabilityId),
      ]);
      base.candidates = [id];
    } else if (primary.entry.kind === "assertion") {
      base.assertions = [id];
      base.scenarios = sortedUnique(this.assets.scenarios
        .filter((s) => s.data.assertions.includes(id)).map((s) => s.data.id));
      base.capabilities = sortedUnique(this.assets.capabilities
        .filter((c) => (c.data.assertionContracts ?? []).includes(id))
        .map((c) => c.data.id));
      base.recipes = sortedUnique(this.assets.recipes
        .filter((r) => r.data.steps.some((s) =>
          s.assertions.some((a) => a.contract === id)))
        .map((r) => r.data.id));
    } else if (primary.entry.kind === "scenario") {
      const scenario = primary.asset as Scenario;
      base.scenarios = [id];
      base.capabilities = sortedUnique(scenarioCapabilityIds(scenario));
      base.assertions = [...scenario.assertions];
      base.recipes = sortedUnique(this.resolveScenario(id).resolved
        .map((r) => r.recipeId));
      base.candidates = this.assets.candidates
        .filter((c) => c.data.scenario === id).map((c) => c.data.id).sort();
    }
    return base;
  }

  /**
   * Phase 6 impact-based test selection (RFC §5.5, §16): map changed
   * files to affected scenarios, deterministically (sorted, unique).
   * Exact asset paths win; `rift.yaml` (config) selects every scenario;
   * `generated/<scenarioId>[.<platform>].plan.json|.k6.js` selects its
   * scenario; `fixtures/<id>.*` selects scenarios referencing that
   * fixture in setup/teardown; `knowledge/index.json` is a generated
   * index (mapped, selects nothing). A domain-doc change has no known
   * direct scenario mapping, so it maps with `scenarios: []` rather
   * than guessing. Anything else is reported in `unmappedFiles`.
   */
  impactFiles(files: string[]): ImpactFilesResult {
    const changedFiles = sortedUnique(files.map(normalizePath).filter(Boolean));
    const mapped: ImpactFileMapping[] = [];
    const unmappedFiles: string[] = [];
    const capabilities = new Set<string>();
    const recipes = new Set<string>();
    const scenarios = new Set<string>();
    const assertions = new Set<string>();
    const candidates = new Set<string>();
    const allScenarioIds = sortedUnique(this.assets.scenarios.map((s) => s.data.id));

    const absorbImpact = (impact: ImpactResult): void => {
      for (const id of impact.capabilities) capabilities.add(id);
      for (const id of impact.recipes) recipes.add(id);
      for (const id of impact.scenarios) scenarios.add(id);
      for (const id of impact.assertions) assertions.add(id);
      for (const id of impact.candidates) candidates.add(id);
    };
    // Scenario impact without relying on impact(id) primary-kind choice
    // (a capability may share the scenario's id).
    const absorbScenario = (scenarioId: string): string[] => {
      const loaded = this.assets.scenarios.find((s) => s.data.id === scenarioId);
      if (!loaded) return [];
      scenarios.add(scenarioId);
      for (const id of scenarioCapabilityIds(loaded.data)) capabilities.add(id);
      for (const id of loaded.data.assertions) assertions.add(id);
      for (const ref of this.resolveScenario(scenarioId).resolved) {
        recipes.add(ref.recipeId);
      }
      for (const c of this.assets.candidates) {
        if (c.data.scenario === scenarioId) candidates.add(c.data.id);
      }
      return [scenarioId];
    };

    for (const file of changedFiles) {
      const assetMatches = this.records.filter(
        (r) => normalizePath(r.entry.file) === file);
      if (assetMatches.length > 0) {
        for (const record of assetMatches) {
          const { id, kind } = record.entry;
          if (kind === "domain") {
            mapped.push({ file, kind, id, scenarios: [] });
            continue;
          }
          if (kind === "scenario") {
            mapped.push({ file, kind, id, scenarios: absorbScenario(id) });
            continue;
          }
          const impact = this.impact(id);
          if (impact.kind === kind) {
            absorbImpact(impact);
            mapped.push({ file, kind, id, scenarios: impact.scenarios });
          } else {
            // Same id as a higher-priority kind; report the asset itself
            // without merging the other kind's impact.
            mapped.push({ file, kind, id, scenarios: [] });
            if (kind === "capability") capabilities.add(id);
            if (kind === "recipe") recipes.add(id);
            if (kind === "assertion") assertions.add(id);
            if (kind === "candidate") candidates.add(id);
          }
        }
        continue;
      }
      if (file === "rift.yaml") {
        for (const id of allScenarioIds) scenarios.add(id);
        for (const c of this.assets.capabilities) capabilities.add(c.data.id);
        for (const r of this.assets.recipes) recipes.add(r.data.id);
        for (const a of this.assets.assertions) assertions.add(a.data.id);
        for (const c of this.assets.candidates) candidates.add(c.data.id);
        mapped.push({ file, kind: "config", id: "rift.yaml", scenarios: allScenarioIds });
        continue;
      }
      if (file === "knowledge/index.json") {
        mapped.push({ file, kind: "index", id: "knowledge/index.json", scenarios: [] });
        continue;
      }
      const generated = /^generated\/([^/]+)\.(?:plan\.json|k6\.js)$/.exec(file);
      if (generated) {
        const stem = generated[1] as string;
        // Scenario ids contain dots, so try the full stem first, then
        // stem minus a trailing ".<platform>".
        const withoutPlatform = stem.replace(
          new RegExp(`\\.(${ALL_PLATFORMS.join("|")})$`), "");
        const scenarioId = [stem, withoutPlatform]
          .find((id) => allScenarioIds.includes(id));
        if (scenarioId) {
          mapped.push({
            file, kind: "generated", id: scenarioId,
            scenarios: absorbScenario(scenarioId),
          });
          continue;
        }
      }
      const fixture = /^fixtures\/([^/]+)$/.exec(file);
      if (fixture) {
        const filename = fixture[1] as string;
        const fixtureId = filename.replace(/\.[^.]+$/, "");
        const referencing = sortedUnique(this.assets.scenarios
          .filter((s) => [...(s.data.setup ?? []), ...(s.data.teardown ?? [])]
            .includes(fixtureId))
          .map((s) => s.data.id));
        if (referencing.length > 0) {
          for (const id of referencing) scenarios.add(id);
          mapped.push({ file, kind: "fixture", id: fixtureId, scenarios: referencing });
          continue;
        }
      }
      unmappedFiles.push(file);
    }

    mapped.sort((a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)
      || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0)
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const selectedScenarios = sortedUnique([...scenarios]);
    return {
      changedFiles, mapped, unmappedFiles: sortedUnique(unmappedFiles),
      capabilities: sortedUnique([...capabilities]),
      recipes: sortedUnique([...recipes]),
      scenarios: selectedScenarios,
      assertions: sortedUnique([...assertions]),
      candidates: sortedUnique([...candidates]),
      selectedScenarios,
    };
  }

  /**
   * Phase 6 health governance (RFC §9.2–9.3, §16). Last success per
   * recipe comes from evidence runs (run PASSED with a PASSED step for
   * the recipe, one count per run), falling back to
   * `provenance.verifiedAt` when no evidence success exists. Aging is
   * the §9.3 double condition: last success more than `agingDays` ago
   * AND zero successful runs within the last `agingDays` — a low-
   * frequency recipe with a recent success is never aged mechanically.
   * No success ever (and not RETIRED) is a stale candidate, not aging.
   */
  healthReport(opts: { now?: Date; agingDays?: number } = {}): HealthReport {
    const now = opts.now ?? new Date();
    const agingDays = opts.agingDays ?? 14;
    if (!Number.isFinite(agingDays) || agingDays < 0) {
      throw new RangeError(`agingDays must be a non-negative number, got ${agingDays}`);
    }
    const nowMs = now.getTime();
    const dayMs = 24 * 60 * 60 * 1000;
    const windowStartMs = nowMs - agingDays * dayMs;

    // Successful-run timestamps per recipe id, from evidence only.
    const successRuns = new Map<string, number[]>();
    for (const { data } of this.assets.evidence) {
      if (data.status !== "PASSED") continue;
      const createdMs = parseTimestamp(data.createdAt);
      if (createdMs === undefined || !Array.isArray(data.steps)) continue;
      const passedRecipeIds = new Set<string>();
      for (const step of data.steps) {
        if (!step || typeof step !== "object") continue;
        const s = step as Record<string, unknown>;
        if (s.status === "PASSED" && typeof s.recipeId === "string") {
          passedRecipeIds.add(s.recipeId);
        }
      }
      for (const recipeId of passedRecipeIds) {
        const runs = successRuns.get(recipeId) ?? [];
        runs.push(createdMs);
        successRuns.set(recipeId, runs);
      }
    }

    const distribution: Record<Health, number> =
      { HEALTHY: 0, AGING: 0, SUSPECT: 0, BROKEN: 0 };
    const lifecycleDistribution: Record<string, number> =
      { UNVERIFIED: 0, TESTED: 0, STABLE: 0, RETIRED: 0 };
    const queues: HealthReport["queues"] = {
      broken: [], suspect: [], aging: [], staleCandidates: [], unverified: [],
    };

    const recipes: HealthReportRecipe[] = [...this.assets.recipes]
      .sort((a, b) => (a.data.id < b.data.id ? -1 : a.data.id > b.data.id ? 1 : 0))
      .map(({ data: recipe }) => {
        lifecycleDistribution[recipe.lifecycle] =
          (lifecycleDistribution[recipe.lifecycle] ?? 0) + 1;
        const runs = successRuns.get(recipe.id) ?? [];
        const successfulRunsInWindow = runs
          .filter((ms) => ms >= windowStartMs && ms <= nowMs).length;
        const lastSuccessMs = runs.length > 0
          ? Math.max(...runs)
          : parseTimestamp(recipe.provenance?.verifiedAt);
        const daysSinceLastSuccess = lastSuccessMs === undefined
          ? null : Math.floor((nowMs - lastSuccessMs) / dayMs);
        const retired = recipe.lifecycle === "RETIRED";
        const aging = !retired && daysSinceLastSuccess !== null
          && daysSinceLastSuccess > agingDays && successfulRunsInWindow === 0;
        const staleCandidate = !retired && lastSuccessMs === undefined;
        const declaredHealth = recipe.health ?? "HEALTHY";
        const health: Health = aging && declaredHealth === "HEALTHY"
          ? "AGING" : declaredHealth;

        const reasons: string[] = [];
        if (retired) reasons.push("retired");
        if (!retired && declaredHealth === "BROKEN") reasons.push("health BROKEN");
        if (!retired && declaredHealth === "SUSPECT") reasons.push("health SUSPECT");
        if (aging) {
          reasons.push(`aging: last success ${daysSinceLastSuccess}d ago `
            + `(> ${agingDays}d) with no successful run in the last ${agingDays}d`);
        }
        if (staleCandidate) reasons.push("no successful run recorded");
        if (!retired && recipe.lifecycle === "UNVERIFIED") {
          reasons.push("lifecycle UNVERIFIED");
        }

        if (!retired) {
          distribution[health]++;
          if (health === "BROKEN") queues.broken.push(recipe.id);
          if (health === "SUSPECT") queues.suspect.push(recipe.id);
          if (aging) queues.aging.push(recipe.id);
          if (staleCandidate) queues.staleCandidates.push(recipe.id);
          if (recipe.lifecycle === "UNVERIFIED") queues.unverified.push(recipe.id);
        }
        return {
          id: recipe.id, capabilityId: recipe.capabilityId,
          platform: recipe.platform, lifecycle: recipe.lifecycle, health,
          lastSuccessAt: lastSuccessMs === undefined
            ? null : new Date(lastSuccessMs).toISOString(),
          daysSinceLastSuccess, successfulRunsInWindow,
          aging, staleCandidate, reasons,
        };
      });
    for (const queue of Object.values(queues)) queue.sort();

    return {
      generatedAt: now.toISOString(), agingDays,
      distribution, lifecycleDistribution, recipes, queues,
      coverageGaps: this.platformCoverage()
        .filter((coverage) => coverage.gapPlatforms.length > 0)
        .map((coverage) => ({
          capabilityId: coverage.capabilityId,
          gapPlatforms: [...coverage.gapPlatforms],
        })),
    };
  }

  private recipeDetail(recipe: Recipe): Record<string, unknown> {
    return {
      id: recipe.id, capabilityId: recipe.capabilityId,
      platform: recipe.platform, adapter: recipe.adapter,
      version: recipe.version, lifecycle: recipe.lifecycle,
      ...(recipe.health ? { health: recipe.health } : {}),
      tags: recipe.tags ?? [],
      steps: recipe.steps.map((s) => ({
        step_key: s.step_key, scope: s.scope, semantic: s.semantic,
        locator_candidates: s.locator_candidates,
        ...(s.disambiguation ? { disambiguation: s.disambiguation } : {}),
        ...(s.preconditions ? { preconditions: s.preconditions } : {}),
        ...(s.action ? { action: s.action } : {}),
        ...(s.draft !== undefined ? { draft: s.draft } : {}),
        ...(s.executable !== undefined ? { executable: s.executable } : {}),
        assertions: s.assertions,
      })),
      ...(recipe.provenance ? { provenance: recipe.provenance } : {}),
      ...(recipe.retirement ? { retirement: recipe.retirement } : {}),
    };
  }
  private contractsFor(ids: string[]): AssertionContract[] {
    return sortedUnique(ids)
      .map((id) => this.assertionById(id))
      .filter((c): c is AssertionContract => Boolean(c));
  }
  private summary(record: Record_): Record<string, unknown> {
    const { entry } = record;
    const base: Record<string, unknown> = {
      id: entry.id, kind: entry.kind,
      ...(record.name ? { name: record.name } : {}),
      tags: entry.tags, file: entry.file,
      ...(entry.lifecycle ? { lifecycle: entry.lifecycle } : {}),
      ...(entry.health ? { health: entry.health } : {}),
      ...(entry.scope ? { scope: entry.scope } : {}),
      ...(entry.capabilityId ? { capabilityId: entry.capabilityId } : {}),
      ...(entry.platform ? { platform: entry.platform } : {}),
    };
    if (entry.kind === "capability") {
      const cap = record.asset as Capability;
      base.purpose = cap.purpose ?? cap.description ?? null;
      base.preconditions = cap.preconditions;
      base.postconditions = cap.postconditions;
      base.assertionContracts = cap.assertionContracts ?? [];
      base.recipes = this.recipesForCapability(cap.id).map(({ data: r }) => ({
        id: r.id, platform: r.platform, version: r.version,
        lifecycle: r.lifecycle, health: r.health ?? null,
        reuseCount: this.recipeReuse(r).count,
      }));
      base.usedByScenarios = this.scenariosUsing(cap.id);
    } else if (entry.kind === "recipe") {
      const recipe = record.asset as Recipe;
      base.version = recipe.version;
      base.adapter = recipe.adapter;
      base.stepCount = recipe.steps.length;
      base.stepKeys = recipe.steps.map((s) => s.step_key);
      base.reuseCount = this.recipeReuse(recipe).count;
      base.usedByScenarios = this.recipeReuse(recipe).scenarios;
    } else if (entry.kind === "scenario") {
      const scenario = record.asset as Scenario;
      base.description = scenario.description ?? null;
      base.capabilities = scenarioCapabilityIds(scenario);
      base.assertions = scenario.assertions;
      const resolution = this.resolveScenario(scenario.id);
      base.resolution = {
        platform: resolution.platform,
        resolved: resolution.resolved.map((r) => r.recipeId),
        gaps: resolution.gaps.map((g) => `${g.capabilityId}: ${g.reason}`),
      };
    } else if (entry.kind === "assertion") {
      const assertion = record.asset as AssertionContract;
      base.assertionKind = assertion.kind;
      base.description = assertion.description ?? null;
      base.evidenceRequired = assertion.evidence.required;
    } else if (entry.kind === "candidate") {
      const candidate = record.asset as Candidate;
      base.scenario = candidate.scenario;
      base.recipeId = candidate.recipe.id;
      base.recipeVersion = candidate.recipe.version;
      base.verification = candidate.verification ?? null;
      base.verificationAttempts = candidate.verification_attempts?.length ?? 0;
      base.promoted = candidate.promoted ?? null;
    } else if (entry.kind === "domain") {
      const doc = record.asset as DomainDoc;
      base.title = doc.title ?? null;
      base.description = doc.description ?? null;
      base.excerpt = doc.text.replace(/\s+/g, " ").trim().slice(0, 280);
    }
    return base;
  }
  private detail(record: Record_): Record<string, unknown> {
    const { entry } = record;
    const base = this.summary(record);
    if (entry.kind === "recipe") {
      base.recipe = this.recipeDetail(record.asset as Recipe);
      base.assertionContracts = this.contractsFor(
        (record.asset as Recipe).steps.flatMap((s) =>
          s.assertions.map((a) => a.contract).filter((c): c is string => Boolean(c))));
    } else if (entry.kind === "capability") {
      const cap = record.asset as Capability;
      base.implementations = cap.implementations ?? [];
      base.recipeDetails = this.recipesForCapability(cap.id)
        .map(({ data: r }) => this.recipeDetail(r));
      base.assertionContracts = this.contractsFor(cap.assertionContracts ?? []);
    } else if (entry.kind === "scenario") {
      const scenario = record.asset as Scenario;
      const resolution = this.resolveScenario(scenario.id);
      base.capabilityRecipes = scenarioCapabilityIds(scenario).map((capabilityId) => {
        const resolved = resolution.resolved.find((r) => r.capabilityId === capabilityId);
        const gap = resolution.gaps.find((g) => g.capabilityId === capabilityId);
        const recipe = resolved
          ? this.assets.recipes.find((r) => r.data.id === resolved.recipeId)?.data
          : undefined;
        return {
          capabilityId,
          recipe: recipe ? this.recipeDetail(recipe) : null,
          ...(gap ? { gap: { reason: gap.reason, detail: gap.detail } } : {}),
        };
      });
      base.assertionContracts = this.contractsFor(scenario.assertions);
    } else if (entry.kind === "candidate") {
      const candidate = record.asset as Candidate;
      base.recipe = this.recipeDetail(candidate.recipe);
      base.assertionContracts = this.contractsFor([
        ...(candidate.assertions ?? []),
        ...candidate.recipe.steps.flatMap((s) =>
          s.assertions.map((a) => a.contract).filter((c): c is string => Boolean(c))),
      ]);
    } else if (entry.kind === "assertion") {
      base.contract = record.asset;
    } else if (entry.kind === "domain") {
      const doc = record.asset as DomainDoc;
      base.headings = doc.text.split("\n")
        .filter((line) => line.startsWith("#")).map((line) => line.trim());
      base.excerpt = doc.text.replace(/\s+/g, " ").trim().slice(0, 1200);
    }
    return base;
  }
  private history(record: Record_): Record<string, unknown> {
    const { entry } = record;
    const scenarioIds = new Set<string>();
    if (entry.kind === "scenario") scenarioIds.add(entry.id);
    if (entry.kind === "capability") {
      for (const id of this.scenariosUsing(entry.id)) scenarioIds.add(id);
    }
    if (entry.kind === "recipe") {
      for (const id of this.recipeReuse(record.asset as Recipe).scenarios) {
        scenarioIds.add(id);
      }
    }
    if (entry.kind === "candidate") {
      scenarioIds.add((record.asset as Candidate).scenario);
    }
    const candidate = entry.kind === "candidate"
      ? record.asset as Candidate : undefined;
    const evidence = this.assets.evidence
      .filter(({ file, data }) => {
        const scenarioId = typeof data.scenarioId === "string" ? data.scenarioId : "";
        if (scenarioIds.has(scenarioId)) return true;
        if (candidate?.verification?.evidence_index === file) return true;
        const refs = Array.isArray(data.evidence) ? data.evidence : [];
        return refs.some((ref) => ref && typeof ref === "object"
          && (ref as Record<string, unknown>).recipeId === entry.id);
      })
      .map(({ file, data }) => ({
        runId: data.runId ?? null,
        scenarioId: data.scenarioId ?? null,
        status: data.status ?? null,
        createdAt: data.createdAt ?? null,
        file,
        evidenceRefs: (Array.isArray(data.evidence) ? data.evidence : [])
          .map((ref) => {
            const r = (ref ?? {}) as Record<string, unknown>;
            return {
              id: r.id ?? null, kind: r.kind ?? null,
              uri: r.uri ?? null, sha256: r.sha256 ?? null,
            };
          }),
      }))
      .sort((a, b) => String(a.runId) < String(b.runId) ? -1 : 1);
    let related: Record<string, unknown> = {};
    try {
      const impact = this.impact(entry.id);
      related = {
        capabilities: impact.capabilities, recipes: impact.recipes,
        scenarios: impact.scenarios, assertions: impact.assertions,
        candidates: impact.candidates,
      };
    } catch { related = {}; }
    return {
      evidence,
      ...(candidate?.verification ? { verification: candidate.verification } : {}),
      ...(candidate?.verification_attempts
        ? { verificationAttempts: candidate.verification_attempts } : {}),
      ...(candidate?.promoted ? { promoted: candidate.promoted } : {}),
      related,
    };
  }

  /**
   * L0–L3 progressive retrieval (RFC §8.2): L0 compact index entry, L1
   * summary, L2 recipe metadata + steps + assertion contracts, L3 full asset
   * plus history/evidence references. Ambiguous ids (e.g. a capability and a
   * scenario sharing an id) require an explicit kind.
   */
  inspect(id: string, level: 0 | 1 | 2 | 3 = 1, kind?: KnowledgeKind):
    Record<string, unknown> {
    const matches = this.records.filter((r) =>
      r.entry.id === id && (!kind || r.entry.kind === kind));
    if (matches.length === 0) {
      throw new Error(`knowledge id "${id}"${kind ? ` (kind ${kind})` : ""} not found (try: rift knowledge list)`);
    }
    if (matches.length > 1) {
      throw new Error(`knowledge id "${id}" is ambiguous: ${
        matches.map((r) => `${r.entry.kind} (${r.entry.file})`).join(", ")
      } — pass --kind <kind> to disambiguate`);
    }
    const record = matches[0] as Record_;
    if (level === 0) return { level: 0, entry: record.entry };
    if (level === 1) return { level: 1, ...this.summary(record) };
    if (level === 2) return { level: 2, ...this.detail(record) };
    return {
      level: 3, entry: record.entry, asset: record.asset,
      history: this.history(record),
    };
  }

  /**
   * RSI metrics (RFC §8.4). Every ratio states numerator/denominator; absent
   * data is null (n/a), never estimated. Definitions: docs/guides/
   * phase2-knowledge-reuse.md.
   */
  metrics(platform: Platform = "web"): Metrics {
    const resolutions = this.assets.scenarios
      .map((s) => this.resolveScenario(s.data.id, platform));
    const totalRefs = resolutions.reduce((n, r) => n + r.totalRefs, 0);
    const resolvedRefs = resolutions.reduce((n, r) => n + r.resolved.length, 0);
    const gapRefs = totalRefs - resolvedRefs;

    // Reuse: a resolved reference whose capability is also used by at least
    // one other scenario (distinct-scenario count >= 2).
    let reuseRefs = 0;
    for (const resolution of resolutions) {
      for (const ref of resolution.resolved) {
        if (this.scenariosUsing(ref.capabilityId).length >= 2) reuseRefs++;
      }
    }
    const covered = this.assets.capabilities.filter((cap) =>
      this.recipesForCapability(cap.data.id)
        .some((r) => USABLE.includes(r.data.lifecycle))).length;

    const tokenSources: string[] = [];
    let successfulExplorationTokens = 0;
    let successfulTokenRecords = 0;
    for (const { file, data } of this.assets.evidence) {
      const tokens = recordedTokens(data);
      if (tokens !== undefined) {
        successfulExplorationTokens += tokens;
        successfulTokenRecords++; tokenSources.push(file);
      }
    }
    for (const { file, data } of this.assets.candidates) {
      const tokens = recordedTokens(data as unknown as Record<string, unknown>);
      if (tokens !== undefined) {
        successfulExplorationTokens += tokens;
        successfulTokenRecords++; tokenSources.push(file);
      }
    }
    // Failed exploration is real cost (Step 5: 5,955 provenance vs
    // 17,528 total). Negative-knowledge tokens_used is cumulative per
    // deduped record, so sum records as stored; never multiply by
    // occurrence_count.
    let failedExplorationTokens = 0;
    let failedTokenRecords = 0;
    for (const { file, data } of this.assets.negativeKnowledge) {
      const tokens = asNumber(data.tokens_used);
      if (tokens !== undefined && tokens >= 0) {
        failedExplorationTokens += tokens;
        failedTokenRecords++; tokenSources.push(file);
      }
    }
    const tokenRecords = successfulTokenRecords + failedTokenRecords;
    const totalExplorationTokens =
      successfulExplorationTokens + failedExplorationTokens;
    const scenarioCount = this.assets.scenarios.length;

    let recordedLlmCalls: number | null = null;
    for (const { data } of this.assets.evidence) {
      const calls = asNumber(data.llmCalls);
      if (calls !== undefined) recordedLlmCalls = (recordedLlmCalls ?? 0) + calls;
    }

    let passedCandidates = 0;
    let candidatesWithAttempts = 0;
    let totalAttempts = 0;
    let passedAttempts = 0;
    for (const { data: candidate } of this.assets.candidates) {
      const attempts = candidate.verification_attempts ?? [];
      const hasRecord = Boolean(candidate.verification) || attempts.length > 0;
      if (!hasRecord) continue;
      candidatesWithAttempts++;
      totalAttempts += Math.max(attempts.length, candidate.verification ? 1 : 0);
      passedAttempts += attempts.filter((a) => a.passed).length
        + (attempts.length === 0 && candidate.verification ? 1 : 0);
      const passed = candidate.verification
        ? Object.values(candidate.verification.gates).every(Boolean)
        : attempts.some((a) => a.passed);
      if (passed) passedCandidates++;
    }

    return {
      platform,
      counts: {
        scenarios: scenarioCount,
        capabilities: this.assets.capabilities.length,
        recipes: this.assets.recipes.length,
        assertions: this.assets.assertions.length,
        candidates: this.assets.candidates.length,
        domainDocs: this.assets.domain.length,
        evidenceRuns: this.assets.evidence.length,
      },
      totalCapabilityRefs: totalRefs, resolvedRefs, gapRefs,
      knowledgeReuseRate: ratio(reuseRefs, totalRefs),
      explorationRatio: ratio(gapRefs, totalRefs),
      cacheHitRate: ratio(resolvedRefs, totalRefs),
      knowledgeCoverage: ratio(covered, this.assets.capabilities.length),
      tokenPerScenario: {
        value: tokenRecords > 0 && scenarioCount > 0
          ? totalExplorationTokens / scenarioCount : null,
        recordedExplorationTokens: tokenRecords > 0 ? totalExplorationTokens : null,
        successfulExplorationTokens: successfulTokenRecords > 0
          ? successfulExplorationTokens : null,
        failedExplorationTokens: failedTokenRecords > 0
          ? failedExplorationTokens : null,
        totalExplorationTokens: tokenRecords > 0 ? totalExplorationTokens : null,
        sources: tokenSources.sort(),
        regressionTokensPerScenario: 0,
      },
      regressionLlmCalls: {
        value: 0,
        basis: "compile/regression/verify code paths make no LLM calls (RFC §14); "
          + "exploration is a separate, explicit flow",
        recordedInEvidence: recordedLlmCalls,
      },
      recipeReuseCounts: this.recipeRegistry(),
      verificationSuccessRate: {
        ...ratio(passedCandidates, candidatesWithAttempts),
        passedCandidates, candidatesWithAttempts, totalAttempts, passedAttempts,
      },
    };
  }

  /** Deterministic persisted index (knowledge/index.json): no timestamps, so
   *  rebuilding an unchanged project yields byte-identical output. */
  toIndex(): KnowledgeIndex {
    const counts = Object.fromEntries(
      KIND_ORDER.map((kind) => [kind, 0])) as Record<KnowledgeKind, number>;
    for (const entry of this.entries()) counts[entry.kind]++;
    return {
      schemaVersion: "0.1",
      generatedBy: "rift knowledge index",
      counts,
      entries: this.entries(),
      capabilities: this.capabilityRegistry(),
      recipes: this.recipeRegistry(),
    };
  }
}

export function buildKnowledgeIndex(assets: KnowledgeAssets): KnowledgeIndex {
  return new KnowledgeRegistry(assets).toIndex();
}
