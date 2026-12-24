import type { Candidate, Capability, Recipe } from "@rift/contracts";
import type { KnowledgeKind } from "@rift/knowledge";
import { validate } from "@rift/schema";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import {
  refreshKnowledgeIndexIfPresent, registryFromProject, writeKnowledgeIndex,
} from "../lib/knowledge.js";
import { parseOptions, parsePlatform } from "../lib/options.js";
import { loadProject } from "../project.js";

function cmdKnowledgeIndex(args: string[]): number {
  const { flags } = parseOptions(args);
  const project = loadProject(flags.project ?? ".");
  const path = writeKnowledgeIndex(project);
  const index = registryFromProject(project).toIndex();
  const counts = Object.entries(index.counts)
    .map(([kind, n]) => `${kind}=${n}`).join(" ");
  console.log(`✓ knowledge index written: ${path}`);
  console.log(`  ${index.entries.length} L0 entries (${counts}); deterministic, no timestamps`);
  return 0;
}

function cmdKnowledgeList(args: string[]): number {
  const { flags } = parseOptions(args);
  const project = loadProject(flags.project ?? ".");
  const registry = registryFromProject(project);
  const kind = flags.kind as KnowledgeKind | undefined;
  const kinds: KnowledgeKind[] = [
    "capability", "recipe", "scenario", "assertion", "candidate", "domain",
  ];
  if (kind && !kinds.includes(kind)) {
    console.error(`✗ rift knowledge list: unknown --kind "${kind}" (have: ${kinds.join(", ")})`);
    return 1;
  }
  const results = registry.list({
    ...(kind ? { kind } : {}),
    ...(flags.tag ? { tag: flags.tag } : {}),
    ...(flags.scope ? { scope: flags.scope } : {}),
    ...(flags.query ? { query: flags.query } : {}),
  });
  if (flags.json) {
    console.log(JSON.stringify(results, null, 2));
    return 0;
  }
  const capabilityViews = new Map(
    registry.capabilityRegistry().map((c) => [c.id, c]));
  const recipeViews = new Map(registry.recipeRegistry().map((r) => [r.id, r]));
  const filters = [
    flags.kind ? `kind=${flags.kind}` : "", flags.tag ? `tag=${flags.tag}` : "",
    flags.scope ? `scope=${flags.scope}` : "",
    flags.query ? `query="${flags.query}"` : "",
  ].filter(Boolean).join(" ");
  console.log(`knowledge list: ${results.length} entr${results.length === 1 ? "y" : "ies"}${filters ? ` (${filters})` : ""}`);
  for (const entry of results) {
    const parts = [`${entry.kind} ${entry.id}`];
    if (flags.query) parts.push(`match=${entry.match} score=${entry.score.toFixed(2)}`);
    if (entry.lifecycle) parts.push(`lifecycle=${entry.lifecycle}`);
    if (entry.health) parts.push(`health=${entry.health}`);
    if (entry.platform) parts.push(`platform=${entry.platform}`);
    if (entry.capabilityId) parts.push(`capability=${entry.capabilityId}`);
    if (entry.scope?.length) parts.push(`scope=${entry.scope.join(",")}`);
    parts.push(`tags=${entry.tags.length ? entry.tags.join(",") : "-"}`);
    if (entry.kind === "capability") {
      const view = capabilityViews.get(entry.id);
      if (view) {
        parts.push(`recipes=${view.recipes.length
          ? view.recipes.map((r) => `${r.platform}:${r.id}(${r.lifecycle},reuse=${r.reuseCount})`).join(",")
          : "-"}`);
        parts.push(`usedBy=${view.usedByScenarios.join(",") || "-"}`);
      }
    }
    if (entry.kind === "recipe") {
      const view = recipeViews.get(entry.id);
      if (view) parts.push(`reuse=${view.reuseCount}`);
    }
    parts.push(`file=${entry.file}`);
    console.log(`  ${parts.join(" ")}`);
  }
  return 0;
}

function cmdKnowledgeInspect(args: string[]): number {
  const { positional, flags } = parseOptions(args);
  const id = positional[0];
  if (!id) { console.error("✗ rift knowledge inspect: missing <id>"); return 1; }
  const level = Number(flags.level ?? "1");
  if (![0, 1, 2, 3].includes(level)) {
    console.error(`✗ rift knowledge inspect: --level must be 0-3 (got "${flags.level}")`);
    return 1;
  }
  const project = loadProject(flags.project ?? ".");
  const registry = registryFromProject(project);
  const result = registry.inspect(
    id, level as 0 | 1 | 2 | 3, flags.kind as KnowledgeKind | undefined);
  if (!flags.json) console.log(`knowledge inspect ${id} level L${level}`);
  console.log(JSON.stringify(result, null, 2));
  return 0;
}

function cmdKnowledgeResolve(args: string[]): number {
  const { positional, flags } = parseOptions(args);
  const scenarioId = positional[0];
  if (!scenarioId) {
    console.error("✗ rift knowledge resolve: missing <scenario>");
    return 1;
  }
  const project = loadProject(flags.project ?? ".");
  const registry = registryFromProject(project);
  const result = registry.resolveScenario(scenarioId, parsePlatform(flags), {
    ...(flags.env ?? flags.environment
      ? { environment: flags.env ?? flags.environment } : {}),
    ...(flags["allow-tested"] !== undefined
      ? { allowTested: flags["allow-tested"] !== "false" } : {}),
  });
  const coverage = registry.platformCoverage(scenarioId);
  if (flags.json) {
    console.log(JSON.stringify({ ...result, coverage }, null, 2));
    return result.gaps.length === 0 ? 0 : 1;
  }
  console.log(`▶ resolve ${result.scenarioId} (platform ${result.platform}): ${result.totalRefs} capability refs`);
  for (const ref of result.resolved) {
    const decision = result.reuseDecisions.find(
      (d) => d.capability === ref.capabilityId && d.decision === "reused");
    const unchecked = Object.entries(decision?.checks ?? {})
      .filter(([, s]) => s === "unchecked").map(([d]) => d);
    console.log(`  ✓ reused ${ref.capabilityId} -> ${ref.recipeId}@${ref.version} lifecycle=${ref.lifecycle}${ref.health ? ` health=${ref.health}` : ""} (known step, no exploration needed${unchecked.length ? `; unchecked, not verified compatible: ${unchecked.join(",")}` : ""})`);
  }
  for (const decision of result.reuseDecisions.filter((d) => d.decision === "rejected")) {
    console.log(`  ✗ reuse rejected ${decision.capability}${decision.recipe_version ? `@${decision.recipe_version}` : ""}: ${decision.reason}`);
  }
  for (const gap of result.gaps) {
    console.log(`  ✗ gap ${gap.capabilityId} [${gap.reason}]: ${gap.detail} (exploration required for this step)`);
  }
  console.log("  cross-platform coverage (Phase 5):");
  for (const cap of coverage) {
    const cells = cap.cells.map((c) => c.status === "covered"
      ? `${c.platform}=${c.recipeId}(${c.lifecycle})`
      : `${c.platform}=GAP(${c.reason})`).join(" ");
    console.log(`    ${cap.capabilityId}: ${cells}`);
  }
  if (result.gaps.length === 0) {
    console.log(`✓ resolve: zero gaps — all ${result.totalRefs} known steps reuse existing knowledge; no exploration needed`);
    return 0;
  }
  console.log(`✗ resolve: ${result.gaps.length} gap(s) of ${result.totalRefs} refs; ${result.resolved.length} reused without exploration`);
  return 1;
}

function cmdKnowledgeImpact(args: string[]): number {
  const { positional, flags } = parseOptions(args);
  const id = positional[0];
  if (!id) { console.error("✗ rift knowledge impact: missing <id>"); return 1; }
  const project = loadProject(flags.project ?? ".");
  const impact = registryFromProject(project).impact(id);
  if (flags.json) {
    console.log(JSON.stringify(impact, null, 2));
    return 0;
  }
  console.log(`impact ${impact.id} (${impact.kind})${impact.alsoMatches?.length ? ` [also matches: ${impact.alsoMatches.join(", ")}]` : ""}`);
  console.log(`  capabilities: ${impact.capabilities.join(", ") || "-"}`);
  console.log(`  recipes: ${impact.recipes.join(", ") || "-"}`);
  console.log(`  affected scenarios: ${impact.scenarios.join(", ") || "-"}`);
  console.log(`  assertions: ${impact.assertions.join(", ") || "-"}`);
  console.log(`  candidates: ${impact.candidates.join(", ") || "-"}`);
  return 0;
}

/** Explicit promotion (RFC §9.5): only a TESTED candidate (post-verify) may
 *  become a stored recipe. Never automatic, never UNVERIFIED. */
function cmdKnowledgePromote(args: string[]): number {
  const { positional, flags } = parseOptions(args);
  const candidateId = positional[0];
  if (!candidateId) {
    console.error("✗ rift knowledge promote: missing <candidate-id>");
    return 1;
  }
  const project = loadProject(flags.project ?? ".");
  const loaded = project.candidates.find((c) => c.data.id === candidateId);
  if (!loaded) {
    console.error(`✗ candidate "${candidateId}" not found in candidates/ (have: ${project.candidates.map((c) => c.data.id).join(", ") || "none"})`);
    return 1;
  }
  const candidate: Candidate = loaded.data;
  if (candidate.promoted) {
    console.error(`✗ candidate "${candidateId}" was already promoted to ${candidate.promoted.recipe_file} at ${candidate.promoted.promoted_at}; refusing to promote twice`);
    return 1;
  }
  if (candidate.recipe.lifecycle !== "TESTED") {
    console.error(`✗ refusing to promote candidate "${candidateId}": recipe lifecycle is ${candidate.recipe.lifecycle}, promotion requires TESTED (independent verification first: rift verify ${candidateId}); promotion is never automatic`);
    return 1;
  }
  const recipe: Recipe = JSON.parse(JSON.stringify(candidate.recipe)) as Recipe;
  const promotedAt = new Date().toISOString();
  recipe.provenance = {
    ...(recipe.provenance ?? {}),
    promotion: {
      promoted_at: promotedAt,
      from_candidate: candidate.id,
      evidence: candidate.verification?.evidence_index ?? "",
    },
  };
  const rv = validate("recipe", recipe);
  if (!rv.valid) {
    console.error(`✗ refusing to promote candidate "${candidateId}": promoted recipe fails recipe schema (${rv.errors.join("; ")})`);
    return 1;
  }
  const existing = project.recipes.find((r) => r.data.id === recipe.id);
  const recipeFile = existing?.file ?? `recipes/${recipe.id}.yaml`;
  if (!existing && existsSync(join(project.root, recipeFile))) {
    console.error(`✗ refusing to promote candidate "${candidateId}": ${recipeFile} already exists but is not recipe "${recipe.id}"; resolve the collision first`);
    return 1;
  }
  mkdirSync(join(project.root, "recipes"), { recursive: true });
  writeFileSync(join(project.root, recipeFile), stringifyYaml(recipe));
  if (existing) {
    console.log(`  replaced ${existing.data.id}@${existing.data.version} (${existing.data.lifecycle}) in ${recipeFile}; prior version remains in git history`);
  }
  // Point the capability's implementation for this platform at the promoted
  // recipe so the compiler actually selects it.
  const capability = project.capabilities
    .find((c) => c.data.id === recipe.capabilityId);
  if (capability) {
    const cap: Capability = capability.data;
    const implementations = cap.implementations ?? [];
    const impl = implementations.find((i) => i.platform === recipe.platform);
    if (!impl) {
      cap.implementations = [...implementations, {
        recipeId: recipe.id, platform: recipe.platform, adapter: recipe.adapter,
      }];
      writeFileSync(join(project.root, capability.file), stringifyYaml(cap));
      console.log(`  capability ${cap.id}: added ${recipe.platform} implementation -> ${recipe.id} (${capability.file})`);
    } else if (impl.recipeId !== recipe.id) {
      impl.recipeId = recipe.id;
      impl.adapter = recipe.adapter;
      writeFileSync(join(project.root, capability.file), stringifyYaml(cap));
      console.log(`  capability ${cap.id}: ${recipe.platform} implementation now -> ${recipe.id} (${capability.file})`);
    }
  } else {
    console.log(`  ⚠ capability "${recipe.capabilityId}" not found in capabilities/; recipe promoted but unreferenced (rift validate will flag it)`);
  }
  candidate.promoted = {
    promoted_at: promotedAt, recipe_id: recipe.id, recipe_file: recipeFile,
  };
  writeFileSync(join(project.root, loaded.file), stringifyYaml(candidate));
  console.log(`✓ promoted candidate ${candidate.id} -> recipe ${recipe.id}@${recipe.version} (TESTED) in ${recipeFile}`);
  console.log(`  provenance.promotion: from_candidate=${candidate.id} evidence=${recipe.provenance.promotion?.evidence || "(none recorded)"} promoted_at=${promotedAt}`);
  console.log(`  candidate kept and marked promoted in ${loaded.file} (history preserved)`);
  const impact = registryFromProject(loadProject(project.root)).impact(recipe.id);
  console.log(`  affected scenarios: ${impact.scenarios.join(", ") || "-"}`);
  refreshKnowledgeIndexIfPresent(project);
  console.log("  next: rift compile --check (plans using this recipe will drift until recompiled)");
  return 0;
}

/** Explicit retirement (RFC §9.4): reason required, file and history kept. */
function cmdKnowledgeRetire(args: string[]): number {
  const { positional, flags } = parseOptions(args);
  const id = positional[0];
  if (!id) { console.error("✗ rift knowledge retire: missing <id>"); return 1; }
  const reason = flags.reason;
  if (!reason || reason === "true" || reason.trim() === "") {
    console.error("✗ rift knowledge retire: --reason <text> is required (retirement must record why, RFC §9.4)");
    return 1;
  }
  const project = loadProject(flags.project ?? ".");
  const registry = registryFromProject(project);
  const replacedBy = flags["replaced-by"];
  if (replacedBy && !registry.entries().some((e) => e.id === replacedBy)) {
    console.error(`✗ rift knowledge retire: --replaced-by "${replacedBy}" does not match any knowledge entry`);
    return 1;
  }
  const recipeLoaded = project.recipes.find((r) => r.data.id === id);
  const candidateLoaded = project.candidates.find((c) => c.data.id === id);
  if (recipeLoaded && candidateLoaded) {
    console.error(`✗ rift knowledge retire: "${id}" matches both a recipe (${recipeLoaded.file}) and a candidate (${candidateLoaded.file}); rename one to retire unambiguously`);
    return 1;
  }
  if (!recipeLoaded && !candidateLoaded) {
    console.error(`✗ rift knowledge retire: "${id}" is not a recipe or candidate id (recipes: ${project.recipes.map((r) => r.data.id).join(", ") || "none"}; candidates: ${project.candidates.map((c) => c.data.id).join(", ") || "none"})`);
    return 1;
  }
  const target = (recipeLoaded?.data ?? candidateLoaded?.data.recipe) as Recipe;
  if (target.lifecycle === "RETIRED") {
    console.error(`✗ rift knowledge retire: "${id}" is already RETIRED (${target.retirement?.reason ?? "no reason recorded"})`);
    return 1;
  }
  const affected = registry.impact(id).scenarios;
  const retiredAt = new Date().toISOString();
  target.lifecycle = "RETIRED";
  target.retirement = {
    retiredAt, reason, ...(replacedBy ? { replacedBy } : {}),
  };
  const file = (recipeLoaded ?? candidateLoaded)?.file as string;
  writeFileSync(
    join(project.root, file),
    stringifyYaml(recipeLoaded ? recipeLoaded.data : candidateLoaded?.data));
  console.log(`✓ retired ${recipeLoaded ? "recipe" : "candidate"} ${id} at ${retiredAt}: ${reason}${replacedBy ? ` (replaced by ${replacedBy})` : ""}`);
  console.log(`  file and history kept: ${file}; RETIRED recipes no longer resolve or compile`);
  console.log(`  affected scenarios: ${affected.join(", ") || "-"}`);
  refreshKnowledgeIndexIfPresent(project);
  return 0;
}

/** Phase 6 knowledge health governance (RFC §16/§9.3): aging double
 *  condition, SUSPECT/BROKEN queues, stale candidates, coverage gaps.
 *  Suitable for cron/CI with --fail-on-broken; history is recorded. */
function cmdKnowledgeHealth(args: string[]): number {
  const { flags } = parseOptions(args);
  const project = loadProject(flags.project ?? ".");
  const lifecycle = (project.profile.lifecycle ?? {}) as { agingDays?: number };
  const report = registryFromProject(project).healthReport({
    agingDays: flags["aging-days"] ? Number(flags["aging-days"])
      : lifecycle.agingDays ?? 14,
  });
  if (!flags["no-record"]) {
    const dir = join(project.root, "knowledge");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "health-history.json");
    const history = existsSync(path)
      ? JSON.parse(readFileSync(path, "utf8")) as unknown[] : [];
    history.push({
      generatedAt: report.generatedAt, agingDays: report.agingDays,
      distribution: report.distribution, queues: report.queues,
    });
    writeFileSync(path, `${JSON.stringify(history, null, 2)}\n`);
  }
  if (flags.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`knowledge health (agingDays=${report.agingDays}, double condition RFC §9.3)`);
    console.log(`  distribution: ${Object.entries(report.distribution)
      .map(([k, v]) => `${k}=${v}`).join(" ")}`);
    console.log(`  lifecycle: ${Object.entries(report.lifecycleDistribution)
      .map(([k, v]) => `${k}=${v}`).join(" ")}`);
    console.log(`  BROKEN queue: ${report.queues.broken.join(", ") || "-"}`);
    console.log(`  SUSPECT queue: ${report.queues.suspect.join(", ") || "-"}`);
    console.log(`  aging: ${report.queues.aging.join(", ") || "-"}`);
    console.log(`  stale candidates (never verified successfully): ${report.queues.staleCandidates.join(", ") || "-"}`);
    console.log(`  unverified: ${report.queues.unverified.join(", ") || "-"}`);
    console.log(`  coverage gaps: ${report.coverageGaps.length === 0 ? "-"
      : report.coverageGaps.map((g) => `${g.capabilityId}[${g.gapPlatforms.join(",")}]`).join(" ")}`);
    if (!flags["no-record"]) {
      console.log("  history recorded: knowledge/health-history.json");
    }
  }
  if (flags["fail-on-broken"] && report.queues.broken.length > 0) {
    console.error(`✗ knowledge health: ${report.queues.broken.length} BROKEN recipe(s) (--fail-on-broken)`);
    return 1;
  }
  return 0;
}

export function cmdKnowledge(args: string[]): number {
  const [sub, ...rest] = args;
  switch (sub) {
    case "index": return cmdKnowledgeIndex(rest);
    case "list": return cmdKnowledgeList(rest);
    case "inspect": return cmdKnowledgeInspect(rest);
    case "resolve": return cmdKnowledgeResolve(rest);
    case "impact": return cmdKnowledgeImpact(rest);
    case "promote": return cmdKnowledgePromote(rest);
    case "retire": return cmdKnowledgeRetire(rest);
    case "health": return cmdKnowledgeHealth(rest);
    default:
      console.error(`rift knowledge: unknown subcommand "${sub ?? ""}" (have: index, list, inspect, resolve, impact, promote, retire, health)`);
      return 2;
  }
}
