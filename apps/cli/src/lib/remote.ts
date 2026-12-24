import type { ExecutionPlan } from "@rift/contracts";
import { executeRemotePlan } from "@rift/runner-protocol";
import type { Project, resolveEnvironment } from "../project.js";
import type { RunOutcome } from "./run.js";

/** Phase 6 remote dispatch (RFC §16): send the compiled plan — never a
 *  shell command — to the environment's runner endpoint. The auth token is
 *  resolved from a secret reference and never logged (§12.2). */
export function secretValue(ref: string | undefined): string | undefined {
  if (!ref) return undefined;
  const envName = `RIFT_SECRET_${ref.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
  return process.env[envName];
}

export async function executeRemoteOutcome(
  project: Project, plan: ExecutionPlan,
  env: ReturnType<typeof resolveEnvironment>, runId: string,
  assertionIds: string[], fields: Record<string, string>,
  flags: Record<string, string>,
): Promise<RunOutcome> {
  if (!env.runner?.endpoint) {
    throw new Error(
      `remote regression requested but environment "${env.name}" declares no runner.endpoint in rift.yaml`);
  }
  const token = secretValue(env.runner.tokenSecret);
  if (env.runner.tokenSecret && !token) {
    throw new Error(
      `runner token secret reference "${env.runner.tokenSecret}" is not set in the environment (value never logged)`);
  }
  console.log(`  ⇢ dispatching compiled plan to remote runner ${env.runner.endpoint} (token ${token ? "via secret reference" : "none"})`);
  const response = await executeRemotePlan(env.runner.endpoint, {
    plan, environment: env.name, runId, assertionIds, fields,
  }, {
    ...(token ? { token } : {}),
    ...(env.runner.executePath ? { executePath: env.runner.executePath } : {}),
    ...(flags.timeout ? { timeoutMs: Number(flags.timeout) } : {}),
  });
  void project;
  return {
    result: response.result,
    assertions: response.assertions.map((a) => ({
      id: a.id, kind: a.kind, status: a.status as "PASSED" | "FAILED",
      message: a.message, missingEvidence: a.missingEvidence ?? [],
    })),
    evidenceIndex: `${response.evidenceIndex} (on remote runner)`,
    passed: response.passed,
  };
}
