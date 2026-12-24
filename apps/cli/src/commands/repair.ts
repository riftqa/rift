import { buildRepairCandidate, confirmRepairCandidate, createRepairDraftSnapshot, rejectRepairCandidate } from "@rift/evolution";
import type { Candidate, ConfirmationRecord } from "@rift/contracts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { parseOptions } from "../lib/options.js";
import { diagnoseAll } from "../lib/runs.js";
import { VERSION } from "../lib/version.js";
import { loadProject } from "../project.js";

function repairDraftSnapshotPath(
  project: ReturnType<typeof loadProject>, candidateId: string,
): string {
  return join(project.root, ".rift", "candidate-drafts", `${candidateId}.json`);
}
function repairConfirmationPath(
  project: ReturnType<typeof loadProject>, candidateId: string,
): string {
  return join(project.root, ".rift", "confirmations", `${candidateId}.json`);
}

function cmdRepairConfirm(
  candidateId: string, flags: Record<string, string>,
): number {
  if (!candidateId || candidateId === "true") {
    console.error("✗ rift repair --confirm: missing <candidate-id>");
    return 1;
  }
  const project = loadProject(flags.project ?? ".");
  const loaded = project.candidates.find((c) => c.data.id === candidateId);
  if (!loaded) {
    console.error(`✗ candidate "${candidateId}" not found`);
    return 1;
  }
  const snapshotPath = repairDraftSnapshotPath(project, candidateId);
  if (!existsSync(snapshotPath)) {
    console.error(
      `✗ no immutable draft snapshot for "${candidateId}" (${snapshotPath}); `
      + "generate the candidate with rift repair <run-id> --candidate first");
    return 1;
  }
  let snapshot: ReturnType<typeof createRepairDraftSnapshot>;
  try {
    snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
  } catch {
    console.error(`✗ repair draft snapshot is not valid JSON: ${snapshotPath}`);
    return 1;
  }
  const by = flags.by ?? process.env.USER ?? "unknown";
  const at = new Date().toISOString();
  let result: ReturnType<typeof confirmRepairCandidate>;
  try {
    result = confirmRepairCandidate(loaded.data as Candidate, snapshot, { by, at });
  } catch (e) {
    console.error(`✗ repair confirm refused: ${(e as Error).message}`);
    return 1;
  }
  writeFileSync(join(project.root, loaded.file), stringifyYaml(result.candidate));
  const confirmation: ConfirmationRecord = {
    candidate_id: result.candidate.id,
    confirmed_content_sha256: result.candidate.review?.confirmed_content_sha256 ?? "",
    reviewed_by: by,
    reviewed_at: at,
    tool_version: VERSION,
  };
  const recordPath = repairConfirmationPath(project, candidateId);
  mkdirSync(dirname(recordPath), { recursive: true });
  writeFileSync(recordPath, `${JSON.stringify(confirmation, null, 2)}\n`);
  console.log(
    `✓ approved repair candidate ${candidateId} by ${by} `
    + `(${result.editLog.length} human edit(s), `
    + `hash ${confirmation.confirmed_content_sha256.slice(0, 12)}…)`);
  console.log(`  next: rift verify ${candidateId}`);
  return 0;
}

function cmdRepairReject(
  candidateId: string, flags: Record<string, string>,
): number {
  if (!candidateId || candidateId === "true") {
    console.error("✗ rift repair --reject: missing <candidate-id>");
    return 1;
  }
  const reason = flags.reason;
  if (!reason || reason === "true" || reason.trim() === "") {
    console.error("✗ rift repair --reject requires --reason <text>");
    return 1;
  }
  const project = loadProject(flags.project ?? ".");
  const loaded = project.candidates.find((c) => c.data.id === candidateId);
  if (!loaded) {
    console.error(`✗ candidate "${candidateId}" not found`);
    return 1;
  }
  const by = flags.by ?? process.env.USER ?? "unknown";
  let rejected: Candidate;
  try {
    rejected = rejectRepairCandidate(loaded.data as Candidate, {
      by, at: new Date().toISOString(), reason,
    });
  } catch (e) {
    console.error(`✗ repair reject refused: ${(e as Error).message}`);
    return 1;
  }
  writeFileSync(join(project.root, loaded.file), stringifyYaml(rejected));
  console.log(`✓ rejected repair candidate ${candidateId} (retained as history): ${reason}`);
  return 0;
}

export function cmdRepair(args: string[]): number {
  const { positional, flags } = parseOptions(args);
  if (flags.confirm !== undefined && flags.reject !== undefined) {
    console.error("✗ rift repair: --confirm and --reject are mutually exclusive");
    return 1;
  }
  if (flags.confirm !== undefined) {
    if (positional.length > 0) {
      console.error("✗ rift repair --confirm: unexpected positional argument (pass the candidate id to --confirm)");
      return 1;
    }
    return cmdRepairConfirm(flags.confirm, flags);
  }
  if (flags.reject !== undefined) {
    if (positional.length > 0) {
      console.error("✗ rift repair --reject: unexpected positional argument (pass the candidate id to --reject)");
      return 1;
    }
    return cmdRepairReject(flags.reject, flags);
  }
  const runId = positional[0];
  if (!runId) { console.error("✗ rift repair: missing <run-id>"); return 1; }
  if (!flags.candidate) {
    console.error("✗ rift repair: --candidate is required (repair only ever produces a candidate, RFC §11.4)");
    return 1;
  }
  const project = loadProject(flags.project ?? ".");
  const all = diagnoseAll(project);
  const found = all.find((x) => x.run.runId === runId);
  if (!found) {
    console.error(`✗ run "${runId}" not found in evidence/ (have: ${all.map((x) => x.run.runId).join(", ") || "none"})`);
    return 1;
  }
  const diagnosis = found.diagnoses[0];
  if (!diagnosis) {
    console.error(`✗ run "${runId}" passed; nothing to repair`);
    return 1;
  }
  if (!diagnosis.recipeId || !found.run.scenarioId) {
    console.error(`✗ cannot build repair candidate: diagnosis ${diagnosis.category} has no attributed recipe/scenario (human review first)`);
    return 1;
  }
  const recipe = project.recipes.find((r) => r.data.id === diagnosis.recipeId)?.data;
  if (!recipe) {
    console.error(`✗ recipe "${diagnosis.recipeId}" not found in recipes/`);
    return 1;
  }
  const candidate = buildRepairCandidate({
    diagnosis, recipe, scenarioId: found.run.scenarioId,
    knowledgeRecipes: [
      ...project.recipes.map((r) => r.data),
      ...project.candidates.map((c) => c.data.recipe),
    ],
  });
  const dir = join(project.root, "candidates");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${candidate.id}.yaml`);
  if (existsSync(path)) {
    console.error(`✗ repair candidate already exists: ${path} (review or remove it first; refusing to overwrite)`);
    return 1;
  }
  const snapshotPath = repairDraftSnapshotPath(project, candidate.id);
  if (existsSync(snapshotPath)) {
    console.error(`✗ repair draft snapshot already exists: ${snapshotPath} (refusing to overwrite)`);
    return 1;
  }
  const generatedAt = new Date().toISOString();
  const snapshot = createRepairDraftSnapshot(candidate, generatedAt);
  writeFileSync(path, stringifyYaml(candidate));
  mkdirSync(dirname(snapshotPath), { recursive: true });
  writeFileSync(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, { flag: "wx" });
  console.log(`✓ repair candidate written: ${path}`);
  console.log(`  id=${candidate.id} kind=repair repair_of=${recipe.id}@${recipe.version} category=${diagnosis.category}`);
  console.log(`  immutable draft snapshot: ${snapshotPath}`);
  for (const s of candidate.review?.suggestions ?? []) console.log(`  suggestion: ${s}`);
  console.log("  review: required (pending); STABLE knowledge untouched");
  console.log(`  next: human review, then rift repair --confirm ${candidate.id} --by <name>, then rift verify ${candidate.id}`);
  return 0;
}
