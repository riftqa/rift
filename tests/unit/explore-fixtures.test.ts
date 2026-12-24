import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const CLI = resolve("apps/cli/dist/main.js");
const FAKE_BROWSER = resolve("tests/fixtures/fake-agent-browser.mjs");
const requireFromCli = createRequire(resolve("apps/cli/package.json"));
const { parse: parseYaml, stringify: stringifyYaml } = requireFromCli("yaml") as {
  parse: (text: string) => Record<string, unknown>;
  stringify: (value: unknown) => string;
};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody) => {
    let body = "";
    req.on("data", (chunk: Buffer) => { body += chunk.toString(); });
    req.on("end", () => resolveBody(body));
  });
}

describe("explore scenario fixture lifecycle", () => {
  it("creates setup fixtures before exploration and cleans them up after", async () => {
    const requests: string[] = [];
    const server = createServer(async (req, res: ServerResponse) => {
      const url = req.url ?? "";
      requests.push(`${req.method} ${url}`);
      if (req.method === "POST" && url === "/api/fixture") {
        res.writeHead(201, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: "FIX-1" }));
        return;
      }
      if (req.method === "DELETE" && url === "/api/fixture/FIX-1") {
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === "POST" && url === "/v1/chat/completions") {
        await readBody(req);
        const content = JSON.stringify({
          status: "blocked", gap: "probe.fixture_gap", reason: "stop",
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({
          choices: [{
            message: { content }, finish_reason: "stop",
          }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", resolveListen);
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("test server did not bind");
    }
    const base = `http://127.0.0.1:${address.port}`;
    const work = mkdtempSync(join(tmpdir(), "rift-explore-fixture-"));
    const project = join(work, "project");
    cpSync(resolve("examples/demo-shop/project"), project, { recursive: true });
    const profilePath = join(project, "rift.yaml");
    const profile = parseYaml(readFileSync(profilePath, "utf8")) as {
      environments: { local: Record<string, unknown> };
      framework: Record<string, unknown>;
      credentials: Record<string, unknown>;
    };
    profile.environments.local.baseUrl = base;
    profile.environments.local.exploration = { allowed: true };
    profile.framework.ai = {
      enabled: true, provider: "openai-compatible", model: "fake-model",
      api_key_secret: "provider-key", base_url: `${base}/v1`,
    };
    profile.credentials.provider_key = { secret: "provider-key" };
    writeFileSync(profilePath, stringifyYaml(profile));
    writeFileSync(join(project, "fixtures/test.fixture.yaml"), `id: test.fixture
version: 1.0.0
description: explore fixture lifecycle probe
kind: data_factory
create:
  method: POST
  path: /api/fixture
  expect_status: 201
  extract_json:
    fixture_id: $.id
cleanup:
  - method: DELETE
    path: /api/fixture/{{fields.fixture_id}}
    expect_status: 204
required_fields:
  - fixture_id
isolation: per-run fixture, deleted in teardown
`);
    writeFileSync(join(project, "capabilities/probe.fixture_gap.yaml"), `id: probe.fixture_gap
name: Fixture probe gap
purpose: Declaration without a recipe; exploration gap
preconditions: [test_user_exists]
postconditions: [probe_done]
`);
    writeFileSync(join(project, "scenarios/explore.fixture_flow.yaml"), `id: explore.fixture_flow
name: Explore fixture lifecycle probe
preconditions: [test_user_exists]
capabilities: [probe.fixture_gap]
assertions: [identity.authenticated]
setup: [test.fixture]
`);

    const stateDir = join(work, "fake-browser");
    try {
      let failed = false;
      let output = "";
      try {
        const result = await execFileAsync("node", [
          CLI, "explore", "explore.fixture_flow", "--project", project,
          "--execute", "--unguided", "--budget-tokens", "5000",
          "--budget-steps", "5", "--intent", "Fixture lifecycle probe",
        ], {
          encoding: "utf8",
          env: {
            ...process.env,
            RIFT_AGENT_BROWSER_BIN: FAKE_BROWSER,
            FAKE_AGENT_BROWSER_STATE_DIR: stateDir,
            RIFT_SECRET_PROVIDER_KEY: "test-key",
          },
        });
        output = `${result.stdout}${result.stderr}`;
      } catch (e) {
        failed = true;
        const err = e as { stdout?: string; stderr?: string };
        output = `${err.stdout ?? ""}${err.stderr ?? ""}`;
      }
      expect(failed).toBe(true);
      expect(output).toContain("setup fixture test.fixture@1.0.0");
      expect(output).toContain("fixture_id=FIX-1");
      expect(output).toContain("teardown fixture test.fixture");
      expect(output).toContain("cleanup HTTP 204");
      expect(output).toContain("exploration blocked: stop");
      const fixtureOps = requests.filter((r) => r.startsWith("/api/fixture")
        || r.includes("/api/fixture"));
      expect(fixtureOps).toEqual([
        "POST /api/fixture",
        "DELETE /api/fixture/FIX-1",
      ]);
    } finally {
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      });
    }
  }, 60_000);
});
