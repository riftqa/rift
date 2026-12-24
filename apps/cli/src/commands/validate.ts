import { checkEndpointAgainstSpec } from "@rift/runner-api";
import { type SchemaName, validate } from "@rift/schema";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import { loadDir, loadProject, validateByokSecret } from "../project.js";

export function cmdValidate(args: string[]): number {
  const root = resolve(args.find((a) => !a.startsWith("--")) ?? ".");
  const quiet = args.includes("--quiet");
  let failures = 0;
  const ok = (msg: string) => { if (!quiet) console.log(`✓ ${msg}`); };
  const bad = (msg: string) => { failures++; console.log(`✗ ${msg}`); };

  const profilePath = join(root, "rift.yaml");
  if (!existsSync(profilePath)) {
    bad(`rift.yaml not found in ${root}`);
    console.log(`\nValidation FAILED (${failures} problem)`);
    return 1;
  }
  const profile = parseYaml(readFileSync(profilePath, "utf8")) as Record<string, unknown>;
  const pv = validate("project", profile);
  if (pv.valid) ok("rift.yaml matches project schema");
  else for (const e of pv.errors) bad(`rift.yaml ${e}`);

  const creds = (profile.credentials ?? {}) as Record<string, Record<string, unknown>>;
  for (const [key, value] of Object.entries(creds)) {
    for (const field of Object.keys(value ?? {})) {
      if (["value", "password", "plaintext", "token"].includes(field)) {
        bad(`rift.yaml credentials.${key}.${field}: plaintext secrets are forbidden; use { secret: <reference> }`);
      }
    }
  }
  if (Object.keys(creds).length > 0 && failures === 0) ok("credentials use secret references only");
  for (const problem of validateByokSecret(profile)) bad(`rift.yaml ${problem}`);

  const kinds: Array<[string, SchemaName]> = [
    ["capabilities", "capability"], ["scenarios", "scenario"],
    ["recipes", "recipe"], ["assertions", "assertion"], ["candidates", "candidate"],
    ["fixtures", "fixture"],
  ];
  const ids: Record<string, Map<string, string>> = {};
  const loaded: Record<string, Array<{ file: string; data: Record<string, unknown> }>> = {};
  for (const [sub, schemaName] of kinds) {
    loaded[sub] = loadDir(root, sub);
    ids[sub] = new Map();
    for (const item of loaded[sub]) {
      const v = validate(schemaName, item.data);
      if (v.valid) ok(`${item.file} matches ${schemaName} schema`);
      else for (const e of v.errors) bad(`${item.file} ${e}`);
      if (sub === "candidates") {
        const rv = validate("recipe", (item.data as { recipe?: unknown }).recipe);
        if (rv.valid) ok(`${item.file} embedded recipe matches recipe schema`);
        else for (const e of rv.errors) bad(`${item.file} recipe ${e}`);
      }
      const id = item.data.id;
      if (typeof id === "string") {
        const prev = ids[sub].get(id);
        if (prev) bad(`duplicate ${schemaName} id "${id}" in ${item.file} (already in ${prev})`);
        else ids[sub].set(id, item.file);
      }
    }
  }
  const capIds = ids.capabilities as Map<string, string>;
  const assertionIds = ids.assertions as Map<string, string>;
  const scenarioIds = ids.scenarios as Map<string, string>;
  for (const s of loaded.scenarios ?? []) {
    const caps = (s.data.capabilities ?? []) as Array<string | { id: string }>;
    for (const c of caps) {
      const cid = typeof c === "string" ? c : c.id;
      if (!capIds.has(cid)) bad(`${s.file} references missing capability "${cid}"`);
    }
    for (const a of (s.data.assertions ?? []) as string[]) {
      if (!assertionIds.has(a)) bad(`${s.file} references missing assertion "${a}"`);
    }
  }
  for (const r of loaded.recipes ?? []) {
    const cid = r.data.capabilityId;
    if (typeof cid === "string" && !capIds.has(cid)) {
      bad(`${r.file} references missing capability "${cid}"`);
    }
  }
  const recipeIds = ids.recipes as Map<string, string>;
  for (const c of loaded.capabilities ?? []) {
    const implementations = c.data.implementations;
    if (!Array.isArray(implementations)) continue;
    for (const implementation of implementations) {
      if (!implementation || typeof implementation !== "object") continue;
      const impl = implementation as { recipeId?: unknown; platform?: unknown };
      if (typeof impl.recipeId !== "string") continue;
      const recipeFile = recipeIds.get(impl.recipeId);
      if (!recipeFile) {
        bad(`${c.file} implementation references missing recipe "${impl.recipeId}"`);
        continue;
      }
      const recipe = (loaded.recipes ?? []).find((r) => r.file === recipeFile)?.data;
      if (recipe && recipe.capabilityId !== c.data.id) {
        bad(`${c.file} implementation "${impl.recipeId}" belongs to capability "${recipe.capabilityId}", not "${c.data.id}"`);
      }
      if (recipe && typeof impl.platform === "string" && recipe.platform !== impl.platform) {
        bad(`${c.file} implementation "${impl.recipeId}" declares platform "${impl.platform}", but recipe platform is "${recipe.platform}"`);
      }
    }
  }
  const fixtureIds = ids.fixtures as Map<string, string>;
  for (const s of loaded.scenarios ?? []) {
    for (const key of ["setup", "teardown"] as const) {
      for (const f of ((s.data[key] ?? []) as string[])) {
        if (!fixtureIds.has(f)) bad(`${s.file} ${key} references missing fixture "${f}"`);
      }
    }
  }
  // Phase 4: API recipe/fixture endpoints must exist in api/openapi.yaml.
  const projectForApi = loadProject(root);
  if (projectForApi.openapi) {
    let endpointProblems = 0;
    const checkHttp = (label: string, http: unknown) => {
      if (!http || typeof http !== "object") return;
      const result = checkEndpointAgainstSpec(
        projectForApi.openapi?.spec ?? {},
        http as Parameters<typeof checkEndpointAgainstSpec>[1], label);
      for (const problem of result.problems) { endpointProblems++; bad(problem); }
    };
    for (const r of loaded.recipes ?? []) {
      if (r.data.platform !== "api") continue;
      for (const step of (r.data.steps ?? []) as Array<Record<string, unknown>>) {
        const action = step.action as Record<string, unknown> | undefined;
        checkHttp(`${r.file} step ${String(step.step_key)}`, action?.http);
      }
    }
    for (const f of loaded.fixtures ?? []) {
      checkHttp(`${f.file} create`, f.data.create);
      const cleanupSteps = Array.isArray(f.data.cleanup)
        ? f.data.cleanup : [f.data.cleanup];
      cleanupSteps.forEach((step: unknown, i: number) => {
        checkHttp(`${f.file} cleanup[${i}]`, step);
      });
    }
    if (endpointProblems === 0) {
      ok(`api endpoints match ${projectForApi.openapi.file} (OpenAPI)`);
    }
  }
  for (const c of loaded.candidates ?? []) {
    const sid = c.data.scenario;
    if (typeof sid === "string" && !scenarioIds.has(sid)) {
      bad(`${c.file} references missing scenario "${sid}"`);
    }
  }
  if (failures === 0) {
    ok("all cross-references resolve");
    console.log("\nValidation PASSED");
    return 0;
  }
  console.log(`\nValidation FAILED (${failures} problem${failures === 1 ? "" : "s"})`);
  return 1;
}
