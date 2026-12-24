import { type Diagnosis, type RunRecord, clusterDiagnoses, diagnoseRun } from "@rift/evolution";
import type { Ratio } from "@rift/knowledge";
import type { Project } from "../project.js";

/** Load persisted runs (evidence/*.json) as normalized RunRecords. */
export function loadRuns(project: Project): RunRecord[] {
  return project.evidence.map(({ data }) => ({
    runId: String(data.runId),
    scenarioId: typeof data.scenarioId === "string" ? data.scenarioId : undefined,
    status: String(data.status ?? "UNKNOWN"),
    createdAt: typeof data.createdAt === "string" ? data.createdAt : undefined,
    environment: typeof data.environment === "string" ? data.environment : undefined,
    adapter: typeof data.adapter === "string" ? data.adapter : undefined,
    fields: (data.fields ?? {}) as Record<string, string>,
    steps: Array.isArray(data.steps) ? data.steps as RunRecord["steps"] : [],
    assertions: Array.isArray(data.assertions)
      ? data.assertions as RunRecord["assertions"] : [],
    evidence: Array.isArray(data.evidence)
      ? data.evidence as RunRecord["evidence"] : [],
    recipeVersions: Array.isArray(data.recipeVersions)
      ? data.recipeVersions as RunRecord["recipeVersions"] : undefined,
    markers: (data.markers ?? undefined) as Record<string, unknown> | undefined,
  })).sort((a, b) => (a.createdAt ?? a.runId) < (b.createdAt ?? b.runId) ? -1 : 1);
}

export function diagnoseAll(project: Project): Array<{
  run: RunRecord; diagnoses: Diagnosis[]; primary: string;
}> {
  const runs = loadRuns(project);
  return runs.map((run, i) => {
    const result = diagnoseRun({ run, history: runs.slice(0, i) });
    return { run, diagnoses: result.diagnoses, primary: result.primary };
  });
}

export function evolutionMetrics(project: Project): {
  failureClusters: ReturnType<typeof clusterDiagnoses>;
  failureClusterCount: number;
  diagnosesByCategory: Record<string, number>;
  healthDistribution: Record<string, number>;
  repairSuccessRate: Ratio & { repairedCandidates: number; verifiedRepairs: number };
} {
  const all = diagnoseAll(project);
  const clusters = clusterDiagnoses(all.flatMap(({ run, diagnoses }) =>
    diagnoses.map((diagnosis) => ({
      diagnosis, adapter: run.adapter, environment: run.environment,
    }))));
  const byCategory: Record<string, number> = {};
  for (const { diagnoses } of all) {
    for (const d of diagnoses) byCategory[d.category] = (byCategory[d.category] ?? 0) + 1;
  }
  const healthDistribution: Record<string, number> = {
    HEALTHY: 0, AGING: 0, SUSPECT: 0, BROKEN: 0,
  };
  for (const r of project.recipes) {
    const h = r.data.health ?? "HEALTHY";
    healthDistribution[h] = (healthDistribution[h] ?? 0) + 1;
  }
  const repairs = project.candidates.filter(
    (c) => c.data.kind === "repair" || c.data.repair_of);
  const verifiedRepairs = repairs.filter((c) =>
    c.data.verification
    && Object.values(c.data.verification.gates).every(Boolean)).length;
  return {
    failureClusters: clusters,
    failureClusterCount: clusters.length,
    diagnosesByCategory: byCategory,
    healthDistribution,
    repairSuccessRate: {
      value: repairs.length === 0 ? null : verifiedRepairs / repairs.length,
      numerator: verifiedRepairs, denominator: repairs.length,
      repairedCandidates: repairs.length, verifiedRepairs,
    },
  };
}

export function reportRuns(project: Project) {
  return loadRuns(project).map((run) => ({
    runId: run.runId, scenarioId: run.scenarioId, status: run.status,
    createdAt: run.createdAt, environment: run.environment,
    adapter: run.adapter,
    steps: run.steps.map((s) => ({
      step_key: s.step_key, status: s.status, durationMs: s.durationMs,
      ...(s.error ? { error: s.error } : {}),
    })),
    assertions: run.assertions,
  }));
}

export function projectName(project: Project): string {
  const name = (project.profile.project as { name?: string } | undefined)?.name;
  return name ?? project.root.split("/").filter(Boolean).pop() ?? "rift-project";
}
