import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const CLI = "apps/cli/dist/main.js";
const FAKE_BROWSER = resolve("tests/fixtures/fake-agent-browser.mjs");
const EXAMPLE = resolve("examples/demo-shop/project");

function freshBase(): string {
  return mkdtempSync(join(tmpdir(), "rift-phase6-"));
}
function freshProject(base = freshBase()): string {
  const project = join(base, "project");
  cpSync(EXAMPLE, project, { recursive: true });
  return project;
}
const ENV = {
  ...process.env,
  RIFT_AGENT_BROWSER_BIN: FAKE_BROWSER,
  RIFT_SECRET_DEMO_USERNAME: "demo-user",
  RIFT_SECRET_DEMO_PASSWORD: "demo-pass",
  RIFT_SECRET_DEMO_TOKEN: "demo-token",
  RIFT_SECRET_RUNNER_TOKEN: "runner-secret-value",
};
function run(args: string[], env: Record<string, string> = ENV):
  { code: number; out: string } {
  try {
    return { code: 0, out: execFileSync("node", [CLI, ...args], { encoding: "utf8", env }) };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, out: `${err.stdout}${err.stderr}` };
  }
}

describe("Phase 6 scale governance", () => {
  let server: ChildProcess | undefined;
  afterAll(() => { server?.kill("SIGTERM"); });

  it("remote runner: serve + dispatch regression with token auth", async () => {
    const project = freshProject();
    server = spawn("node", [CLI, "runner", "serve", "--port", "0",
      "--token-secret", "runner-token", "--project", project],
    { env: ENV, stdio: ["ignore", "pipe", "pipe"] });
    const listening = await new Promise<string>((resolveWait, reject) => {
      let buf = "";
      server?.stdout?.on("data", (chunk: Buffer) => {
        buf += chunk.toString();
        if (buf.includes("listening at")) resolveWait(buf);
      });
      server?.once("error", reject);
      setTimeout(() => reject(new Error(`server did not start: ${buf}`)), 15_000);
    });
    const endpoint = /http:\/\/127\.0\.0\.1:\d+/.exec(listening)?.[0] as string;
    expect(endpoint).toBeTruthy();

    // Point the remote-example environment at the real server.
    const profilePath = join(project, "rift.yaml");
    const profile = readFileSync(profilePath, "utf8")
      .replace("endpoint: http://127.0.0.1:4173", `endpoint: ${endpoint}`)
      .replace("healthPath: /", "healthPath: /health\n      tokenSecret: runner-token\n      remote: true");
    writeFileSync(profilePath, profile);

    const health = run(["runner", "health", "--env", "remote-example",
      "--project", project]);
    expect(health.code, health.out).toBe(0);
    expect(health.out).toContain("responded HTTP 200");

    const regression = run(["regression", "checkout.happy_path",
      "--env", "remote-example", "--project", project]);
    expect(regression.code, regression.out).toBe(0);
    expect(regression.out).toContain("dispatching compiled plan to remote runner");
    expect(regression.out).toContain("regression PASSED");
    expect(regression.out).not.toContain("runner-secret-value");

    // Unauthenticated execute is rejected; shell plans are rejected.
    const unauth = await fetch(`${endpoint}/execute`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan: { scenarioId: "x", steps: [] } }),
    });
    expect(unauth.status).toBe(401);
    const shell = await fetch(`${endpoint}/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer runner-secret-value",
      },
      body: JSON.stringify({
        plan: {
          scenarioId: "evil",
          steps: [{
            step_key: "evil.step", platform: "web",
            action: { kind: "click", shell: "rm -rf /" },
          }],
        },
      }),
    });
    expect(shell.status).toBe(400);
    const shellBody = await shell.text();
    expect(shellBody).toContain("allowlist");

    const absolutePath = JSON.parse(readFileSync(
      join(project, "generated/checkout.api_happy_path.plan.json"), "utf8",
    )) as { steps: Array<Record<string, unknown>> };
    const httpStep = absolutePath.steps.find((step) => {
      const action = step.action as { http?: { path?: string } } | undefined;
      return action?.http?.path !== undefined;
    });
    expect(httpStep).toBeTruthy();
    const action = httpStep?.action as { http: { path: string } };
    action.http.path = "http://169.254.169.254/latest/meta-data";
    const ssrf = await fetch(`${endpoint}/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer runner-secret-value",
      },
      body: JSON.stringify({
        plan: absolutePath,
        environment: "remote-example",
        runId: "ssrf-rejection-test",
      }),
    });
    expect(ssrf.status).toBe(400);

    const replayPlan = JSON.parse(readFileSync(
      join(project, "generated/checkout.happy_path.plan.json"), "utf8",
    )) as { assertions: string[] };
    const idempotentRequest = {
      plan: replayPlan,
      environment: "remote-example",
      runId: "idempotency-replay-test",
      assertionIds: replayPlan.assertions,
      fields: {},
    };
    const first = await fetch(`${endpoint}/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer runner-secret-value",
      },
      body: JSON.stringify(idempotentRequest),
    });
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    const replay = await fetch(`${endpoint}/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer runner-secret-value",
      },
      body: JSON.stringify(idempotentRequest),
    });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(firstBody);

    const conflict = await fetch(`${endpoint}/execute`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer runner-secret-value",
      },
      body: JSON.stringify({
        ...idempotentRequest,
        fields: { different: "request" },
      }),
    });
    expect(conflict.status).toBe(409);
    server.kill("SIGTERM");
    server = undefined;
  }, 60_000);

  it("runner serve refuses non-localhost bind without token secret", () => {
    const project = freshProject();
    const refused = run(["runner", "serve", "--host", "0.0.0.0",
      "--port", "0", "--project", project]);
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("refusing non-localhost bind");
  }, 30_000);

  it("impact selects scenarios from changed files and git ref", () => {
    const project = freshProject();
    const byFiles = run(["impact", "--files",
      "recipes/checkout.submit_order.web.yaml,README.md",
      "--project", project]);
    expect(byFiles.code, byFiles.out).toBe(0);
    expect(byFiles.out).toContain("selected scenarios:");
    expect(byFiles.out).toContain("checkout.happy_path");
    expect(byFiles.out).toContain("unmapped");
    const lines = run(["impact", "--files", "rift.yaml",
      "--format", "lines", "--project", project]);
    expect(lines.code, lines.out).toBe(0);
    expect(lines.out).toContain("checkout.happy_path");
    expect(lines.out).toContain("account.view_orders");

    // Git mode: commit, modify a recipe, diff against HEAD.
    const git = (args: string[]) => execFileSync("git", args,
      { cwd: project, encoding: "utf8" });
    git(["init", "-q"]);
    git(["add", "-A"]);
    git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"]);
    const recipePath = join(project, "recipes/identity.login.web.yaml");
    writeFileSync(recipePath, `${readFileSync(recipePath, "utf8")}\n# touched\n`);
    const byRef = run(["impact", "--since", "HEAD", "--project", project]);
    expect(byRef.code, byRef.out).toBe(0);
    expect(byRef.out).toContain("identity.login.web.yaml");
    expect(byRef.out).toContain("checkout.happy_path");
  }, 60_000);

  it("knowledge health, dashboard, junit/markdown reports", () => {
    const project = freshProject();
    const regression = run(["regression", "checkout.happy_path",
      "--project", project]);
    expect(regression.code, regression.out).toBe(0);

    const health = run(["knowledge", "health", "--project", project]);
    expect(health.code, health.out).toBe(0);
    expect(health.out).toContain("knowledge health");
    expect(health.out).toContain("distribution:");
    expect(existsSync(join(project, "knowledge/health-history.json"))).toBe(true);
    const healthJson = run(["knowledge", "health", "--json",
      "--no-record", "--project", project]);
    const parsed = JSON.parse(healthJson.out) as {
      queues: Record<string, string[]>; coverageGaps: unknown[];
    };
    expect(parsed.queues).toHaveProperty("broken");
    expect(Array.isArray(parsed.coverageGaps)).toBe(true);

    const junitPath = join(project, "junit.xml");
    const junit = run(["report", "--format", "junit",
      "--out", junitPath, "--project", project]);
    expect(junit.code, junit.out).toBe(0);
    const xml = readFileSync(junitPath, "utf8");
    expect(xml).toContain("<testsuites");
    expect(xml).toContain("checkout.happy_path");
    expect(xml).toContain('failures="0"');

    const mdPath = join(project, "summary.md");
    const md = run(["report", "--format", "markdown",
      "--out", mdPath, "--project", project]);
    expect(md.code, md.out).toBe(0);
    const markdown = readFileSync(mdPath, "utf8");
    expect(markdown).toContain("RIFT report");
    expect(markdown).toContain("knowledgeReuseRate");

    const dash = run(["dashboard", "--project", project]);
    expect(dash.code, dash.out).toBe(0);
    const html = readFileSync(join(project, "dashboard.html"), "utf8");
    expect(html).toContain("RIFT dashboard");
    expect(html).not.toContain("<script");
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toContain("checkout.submit_order");
  }, 60_000);

  it("workspace aggregates two projects read-only", () => {
    const base = freshBase();
    const first = freshProject(base);
    const second = join(base, "second");
    cpSync(EXAMPLE, second, { recursive: true });
    const workspaceFile = join(base, "rift-workspace.yaml");
    writeFileSync(workspaceFile,
      `projects:\n  - name: demo-a\n    path: ${first}\n`
      + `  - name: demo-b\n    path: ${second}\n`);
    const list = run(["workspace", "list", "--workspace", workspaceFile]);
    expect(list.code, list.out).toBe(0);
    expect(list.out).toContain("2 project(s)");
    const validate = run(["workspace", "validate",
      "--workspace", workspaceFile]);
    expect(validate.code, validate.out).toBe(0);
    expect(validate.out).toContain("demo-a");
    expect(validate.out).toContain("demo-b");
    const metrics = run(["workspace", "metrics", "--json",
      "--workspace", workspaceFile]);
    expect(metrics.code, metrics.out).toBe(0);
    const parsed = JSON.parse(metrics.out) as {
      aggregate: { projects: number; scenarios: number; regressionLlmCalls: number };
    };
    expect(parsed.aggregate.projects).toBe(2);
    expect(parsed.aggregate.scenarios).toBeGreaterThan(0);
    expect(parsed.aggregate.regressionLlmCalls).toBe(0);
  }, 60_000);

  it("CI composite action yaml is structurally valid", () => {
    const action = readFileSync(
      resolve(".github/actions/rift/action.yml"), "utf8");
    expect(action).toContain("using: composite");
    expect(action).toContain("compile --check");
    expect(action).toContain("impact --since");
    expect(action).toContain("upload-artifact");
    expect(action).toContain("GITHUB_STEP_SUMMARY");
    expect(action).not.toMatch(/--project\s+"\$\{\{\s*inputs\.project\s*\}\}"/);
    expect(action).not.toMatch(/--since\s+"\$\{\{\s*inputs\.base-ref\s*\}\}"/);
    expect(action).not.toMatch(/for scenario in \$\{\{\s*steps\.impact\.outputs\.selected\s*\}\}/);
  });
});
