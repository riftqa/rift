import { stableStringify } from "@rift/compiler";
import type { ExecutionPlan } from "@rift/contracts";
import { remoteHealth, validateRemotePlan } from "@rift/runner-protocol";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { parseOptions } from "../lib/options.js";
import { secretValue } from "../lib/remote.js";
import { validatePlanRecipeHealth } from "../lib/remote-health.js";
import { executePlan, newRunId } from "../lib/run.js";
import { VERSION } from "../lib/version.js";
import { loadProject, resolveEnvironment } from "../project.js";

/** Phase 6 remote runner (RFC §16): health ping + serve (below). */
export async function cmdRunner(args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  if (sub === "serve") return cmdRunnerServe(rest);
  if (sub !== "health") {
    console.error(`rift runner: unknown subcommand "${sub ?? ""}" (have: health, serve)`);
    return 2;
  }
  const { flags } = parseOptions(rest);
  const project = loadProject(flags.project ?? ".");
  const env = resolveEnvironment(project, flags.env);
  if (!env.runner) {
    console.log(`runner health: environment "${env.name}" declares no remote runner endpoint (local execution)`);
    return 0;
  }
  const token = secretValue(env.runner.tokenSecret);
  const result = await remoteHealth(env.runner.endpoint, {
    ...(env.runner.healthPath ? { healthPath: env.runner.healthPath } : {}),
    ...(token ? { token } : {}),
  });
  console.log(result.ok
    ? `✓ runner health: ${env.runner.endpoint} responded HTTP ${result.status}`
    : `✗ runner health: ${env.runner.endpoint} ${result.status
      ? `responded HTTP ${result.status}`
      : `unreachable (${result.message ?? "fetch failed"})`}`);
  return result.ok ? 0 : 1;
}

/** Phase 6 remote runner server (RFC §16 + §12): executes compiled plans
 *  only (allowlist-validated, no arbitrary shell), binds localhost by
 *  default, and requires a token secret for non-localhost binds. */
async function cmdRunnerServe(args: string[]): Promise<number> {
  const { flags } = parseOptions(args);
  const project = loadProject(flags.project ?? ".");
  const host = flags.host ?? "127.0.0.1";
  const port = flags.port ? Number(flags.port) : 7438;
  const isLocal = ["127.0.0.1", "localhost", "::1"].includes(host);
  const token = secretValue(flags["token-secret"]);
  if (flags["token-secret"] && !token) {
    console.error(`✗ rift runner serve: token secret reference "${flags["token-secret"]}" is not set in the environment`);
    return 1;
  }
  if (!isLocal && !token) {
    console.error(`✗ rift runner serve: refusing non-localhost bind ${host} without --token-secret <reference> (RFC §12)`);
    return 1;
  }
  const running = new Set<string>();
  const cancelled = new Set<string>();
  // Idempotent completed-run cache (PR #1 hardening): a repeated request
  // with the same runId + request hash returns the recorded response;
  // same runId with a different request is a 409. Persisted under
  // .rift/remote-runs so idempotency survives server restarts.
  const completed = new Map<string, { planHash: string; response: unknown }>();
  const completedDir = join(project.root, ".rift", "remote-runs");
  mkdirSync(completedDir, { recursive: true });
  for (const entry of readdirSync(completedDir).sort()) {
    if (!entry.endsWith(".json")) continue;
    try {
      const record = JSON.parse(readFileSync(join(completedDir, entry), "utf8")) as {
        runId?: string; planHash?: string; response?: unknown;
      };
      if (record.runId && record.planHash && record.response) {
        completed.set(record.runId, {
          planHash: record.planHash,
          response: record.response,
        });
      }
    } catch (e) {
      console.error(`✗ corrupt remote-run state file ${entry}: ${(e as Error).message}`);
    }
  }
  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const authorized = !token
      || req.headers.authorization === `Bearer ${token}`;
    if (req.method === "GET" && (req.url === "/health" || req.url === "/")) {
      send(200, { ok: true, service: "rift-runner", version: VERSION });
      return;
    }
    if (!authorized) { send(401, { error: "unauthorized" }); return; }
    if (req.method === "POST" && req.url === "/cancel") {
      let raw = "";
      req.on("data", (chunk) => { raw += chunk; });
      req.on("end", () => {
        try {
          const body = JSON.parse(raw || "{}") as { runId?: string };
          if (body.runId) cancelled.add(body.runId);
          send(202, {
            runId: body.runId ?? null,
            running: body.runId ? running.has(body.runId) : false,
            note: "cancellation is cooperative: a plan already executing finishes its current adapter segment",
          });
        } catch { send(400, { error: "invalid JSON" }); }
      });
      return;
    }
    if (req.method !== "POST" || req.url !== "/execute") {
      send(404, { error: "not found (have: GET /health, POST /execute, POST /cancel)" });
      return;
    }
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 5_000_000) req.destroy();
    });
    req.on("end", () => {
      void (async () => {
        let body: {
          plan?: ExecutionPlan; environment?: string; runId?: string;
          assertionIds?: string[]; fields?: Record<string, string>;
        };
        try { body = JSON.parse(raw) as typeof body; }
        catch { send(400, { error: "invalid JSON" }); return; }
        let allowedHttpOrigins: string[] | undefined;
        try {
          const envProfile = resolveEnvironment(project, body.environment);
          allowedHttpOrigins = envProfile.runner?.allowedHttpOrigins;
          if (!allowedHttpOrigins?.length) {
            allowedHttpOrigins = [new URL(envProfile.baseUrl).origin];
          }
        } catch (e) {
          send(400, { error: (e as Error).message });
          return;
        }
        const validation = validateRemotePlan(body.plan, { allowedHttpOrigins });
        if (!validation.ok) {
          send(400, {
            error: "plan rejected by remote allowlist (compiled plans only, no shell)",
            problems: validation.problems,
          });
          return;
        }
        const plan = body.plan as ExecutionPlan;
        // Stale-plan health recheck against CURRENT project knowledge
        // (reloaded per request: health may have degraded since serve
        // started or since the plan was compiled).
        const healthCheck = validatePlanRecipeHealth(
          plan, loadProject(project.root).recipes);
        if (!healthCheck.ok) {
          send(400, {
            error: "plan rejected by recipe health recheck (stale or unhealthy knowledge)",
            problems: healthCheck.problems,
          });
          return;
        }
        const runId = body.runId ?? newRunId({}, plan.scenarioId);
        const requestHash = createHash("sha256")
          .update(stableStringify({
            plan, environment: body.environment,
            assertionIds: body.assertionIds, fields: body.fields,
          }))
          .digest("hex");
        if (running.has(runId)) {
          send(409, { error: `run ${runId} is already in progress` });
          return;
        }
        const previous = completed.get(runId);
        if (previous) {
          if (previous.planHash !== requestHash) {
            send(409, { error: `run ${runId} is already associated with a different request` });
            return;
          }
          send(200, previous.response);
          return;
        }
        if (cancelled.has(runId)) {
          send(409, { error: `run ${runId} was cancelled before execution` });
          return;
        }
        running.add(runId);
        try {
          const outcome = await executePlan(
            project, plan, body.environment, runId,
            body.assertionIds ?? plan.assertions ?? [], body.fields ?? {});
          const response = {
            runId, passed: outcome.passed, result: outcome.result,
            assertions: outcome.assertions,
            evidenceIndex: outcome.evidenceIndex.slice(project.root.length + 1),
          };
          completed.set(runId, { planHash: requestHash, response });
          const statePath = join(
            completedDir,
            `${createHash("sha256").update(runId).digest("hex")}.json`,
          );
          writeFileSync(statePath, `${JSON.stringify({
            runId, planHash: requestHash, response,
          }, null, 2)}\n`);
          send(200, response);
        } catch (e) {
          send(500, { error: (e as Error).message });
        } finally {
          running.delete(runId);
        }
      })();
    });
  });
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolveListen);
  });
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  console.log(`▶ rift runner serve listening at http://${host}:${actualPort} `
    + `(project ${project.root}, auth ${token ? "bearer via secret reference" : "none (localhost only)"}); Ctrl-C to stop`);
  await new Promise<void>((resolveWait) => {
    const stop = () => { server.close(() => resolveWait()); };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  console.log("✓ rift runner serve stopped");
  return 0;
}
