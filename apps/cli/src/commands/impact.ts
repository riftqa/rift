import { execFileSync } from "node:child_process";
import { registryFromProject } from "../lib/knowledge.js";
import { parseOptions } from "../lib/options.js";
import { loadProject } from "../project.js";

/** Phase 6 impact analysis enhancement (RFC §16/§5.5): changed files ->
 *  affected knowledge -> selected regression set. --files is the
 *  deterministic CI mode; --since diffs a git ref against the worktree. */
export function cmdImpact(args: string[]): number {
  const { flags } = parseOptions(args);
  const project = loadProject(flags.project ?? ".");
  const registry = registryFromProject(project);
  let files: string[];
  if (flags.all) {
    const selected = project.scenarios.map((s) => s.data.id).sort();
    if (flags.format === "lines") console.log(selected.join(" "));
    else if (flags.json) {
      console.log(JSON.stringify({ selectedScenarios: selected }, null, 2));
    } else {
      console.log(`impact --all: selected scenarios: ${selected.join(", ") || "-"}`);
    }
    return 0;
  }
  if (flags.files && flags.files !== "true") {
    files = flags.files.split(",").map((f) => f.trim()).filter(Boolean);
  } else if (flags.since && flags.since !== "true") {
    try {
      const out = execFileSync(
        "git", ["-C", project.root, "diff", "--name-only", flags.since],
        { encoding: "utf8" });
      const untracked = execFileSync(
        "git", ["-C", project.root, "ls-files", "--others", "--exclude-standard"],
        { encoding: "utf8" });
      files = [...new Set([...out.split("\n"), ...untracked.split("\n")]
        .map((f) => f.trim()).filter(Boolean))].sort();
    } catch (e) {
      console.error(`✗ rift impact: git diff against "${flags.since}" failed in ${project.root} (${(e as Error).message.split("\n")[0]})`);
      return 1;
    }
  } else {
    console.error("✗ rift impact: use --since <git-ref>, --files a,b,c, or --all");
    return 1;
  }
  const result = registry.impactFiles(files);
  if (flags.format === "lines") {
    console.log(result.selectedScenarios.join(" "));
    return 0;
  }
  if (flags.json) { console.log(JSON.stringify(result, null, 2)); return 0; }
  console.log(`impact: ${result.changedFiles.length} changed file(s)`);
  for (const m of result.mapped) {
    console.log(`  ${m.file} -> ${m.kind} ${m.id}`
      + ` (scenarios: ${m.scenarios.join(", ") || "-"})`);
  }
  for (const f of result.unmappedFiles) {
    console.log(`  ${f} -> unmapped (no knowledge asset; selects nothing)`);
  }
  console.log(`  affected capabilities: ${result.capabilities.join(", ") || "-"}`);
  console.log(`  affected recipes: ${result.recipes.join(", ") || "-"}`);
  console.log(`  selected scenarios: ${result.selectedScenarios.join(", ") || "-"}`);
  return 0;
}
