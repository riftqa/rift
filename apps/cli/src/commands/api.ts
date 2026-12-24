import { checkEndpointAgainstSpec } from "@rift/runner-api";
import { parseOptions } from "../lib/options.js";
import { loadProject } from "../project.js";

/** Phase 4: validate API recipe/fixture endpoints against OpenAPI. */
export function cmdApi(args: string[]): number {
  const [sub, ...rest] = args;
  if (sub !== "check") {
    console.error(`rift api: unknown subcommand "${sub ?? ""}" (have: check)`);
    return 2;
  }
  const { flags } = parseOptions(rest);
  const project = loadProject(flags.project ?? ".");
  if (!project.openapi) {
    console.error("✗ rift api check: no api/openapi.yaml (or .json) in project");
    return 1;
  }
  let problems = 0;
  let checked = 0;
  const check = (label: string, http: unknown) => {
    if (!http || typeof http !== "object") return;
    checked++;
    const result = checkEndpointAgainstSpec(
      project.openapi?.spec ?? {},
      http as Parameters<typeof checkEndpointAgainstSpec>[1], label);
    if (result.ok) console.log(`✓ ${label}: endpoint declared in ${project.openapi?.file}`);
    for (const problem of result.problems) { problems++; console.log(`✗ ${problem}`); }
  };
  for (const r of project.recipes) {
    if (r.data.platform !== "api") continue;
    for (const step of r.data.steps) {
      check(`${r.file} step ${step.step_key}`, step.action?.http);
    }
  }
  for (const f of project.fixtures) {
    check(`${f.file} create`, f.data.create);
    check(`${f.file} cleanup`, f.data.cleanup);
  }
  console.log(problems === 0
    ? `\nAPI check PASSED: ${checked} endpoint(s) match ${project.openapi.file}`
    : `\nAPI check FAILED (${problems} problem${problems === 1 ? "" : "s"})`);
  return problems === 0 ? 0 : 1;
}
