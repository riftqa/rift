import { describe, expect, it } from "vitest";
import { diagnoseRun } from "../../packages/evolution/src/index.js";
import {
  cleanupFixtureData, executeHttpStep,
} from "../../packages/runner-api/src/index.js";
import { capEvidenceText } from "../../packages/evidence/src/index.js";
import type { DataFixture } from "../../packages/contracts/src/index.js";

const body422 = JSON.stringify({ errors: { title: ["must be unique"] }, token: "abc123" });

describe("evidence error fields", () => {
  it("422 body reaches step/run fields redacted+capped, diagnose DATA_ISSUE", async () => {
    const fetchFn = (async () => new Response(body422, { status: 422 })) as typeof fetch;
    const err = await executeHttpStep(
      { method: "POST", path: "/api/articles" },
      { baseUrl: "http://127.0.0.1:9", fetchFn }).catch((e: unknown) => e) as
      Error & { httpStatus?: number; httpErrorBody?: string };
    expect(err.httpStatus).toBe(422);
    expect(err.httpErrorBody).toContain("must be unique");
    expect(err.httpErrorBody).not.toContain("abc123");
    const d = diagnoseRun({ run: {
      runId: "r1", scenarioId: "s", status: "FAILED",
      fields: { http_error_body: err.httpErrorBody ?? "" },
      steps: [{ step_key: "publish", status: "PASSED" }],
      assertions: [{ id: "a", kind: "business_state", status: "FAILED", message: "no article" }],
    } });
    expect(d.primary).toBe("DATA_ISSUE");
  });
  it("capEvidenceText caps and redacts", () => {
    const out = capEvidenceText(`password=hunter2 ${"x".repeat(2000)}`, [], 100);
    expect(out).not.toContain("hunter2");
    expect(out.length).toBeLessThan(130);
  });
  it("capEvidenceText redacts auth schemes and api keys without leaking tokens", () => {
    const out = capEvidenceText([
      "authorization: Bearer secret-token-123",
      "Authorization: Basic dXNlcjpwYXNz",
      JSON.stringify({ authorization: "Bearer json-token-456", api_key: "key-789" }),
    ].join("\n"));
    expect(out).not.toContain("secret-token-123");
    expect(out).not.toContain("dXNlcjpwYXNz");
    expect(out).not.toContain("json-token-456");
    expect(out).not.toContain("key-789");
    expect(out).toContain("[redacted]");
    expect(out).not.toMatch(/Bearer secret-token/);
  });
});

describe("cleanup optional/idempotent", () => {
  const fixture: DataFixture = {
    id: "test.x", version: "1", kind: "data_factory",
    create: { method: "POST", path: "/x" }, required_fields: ["id"],
    cleanup: [
      { method: "DELETE", path: "/x/1", idempotent_statuses: [404] },
      { method: "DELETE", path: "/y/1", optional: true },
      { method: "DELETE", path: "/z/1", expect_status: 204 },
    ],
  };
  it("404 idempotent + optional failure continue chain", async () => {
    const fetchFn = (async (url: string) => {
      const p = new URL(url).pathname;
      const st = p === "/z/1" ? 204 : p === "/x/1" ? 404 : 500;
      return new Response(st === 204 ? null : "{}", { status: st });
    }) as typeof fetch;
    await expect(cleanupFixtureData(fixture, {
      baseUrl: "http://127.0.0.1:9", fetchFn,
    })).resolves.toBe(204);
  });
  it("non-optional failure still fails", async () => {
    const fetchFn = (async () => new Response("{}", { status: 500 })) as typeof fetch;
    await expect(cleanupFixtureData(
      { ...fixture, cleanup: [{ method: "DELETE", path: "/x/1" }] },
      { baseUrl: "http://127.0.0.1:9", fetchFn })).rejects.toThrow(/cleanup step/);
  });
});

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AgentBrowserWebAdapter } from "../../packages/runner-web/src/index.js";
import type { ExecutionPlan as EP, PlanStep } from "../../packages/contracts/src/index.js";
describe("web fill fixture templating", () => {
  it("value template and value_from.field resolve fixture fields", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-fill-"));
    const a = new AgentBrowserWebAdapter({
      binary: resolve("tests/fixtures/fake-agent-browser.mjs"),
      locateTimeoutMs: 600, env: { FAKE_AGENT_BROWSER_STATE_DIR: dir },
    });
    const mk = (key: string, action: PlanStep["action"]): PlanStep => ({
      index: 0, step_key: key, capabilityId: "c", recipeId: "r", recipeVersion: "1",
      platform: "web", adapter: "web.agent-browser",
      scope: { app: "demo-shop", container: "login-form" },
      semantic: { role: "textbox", accessible_name: "用户名", purpose: "fill" },
      locator_candidates: [{ strategy: "role_name", role: "textbox", name: "用户名", exact: true }],
      action, assertions: [], dependsOn: [],
    });
    const plan = {
      scenarioId: "s", platform: "web", capabilities: [], assertions: [],
      requiredCapabilities: ["semantic_locator"],
      provenance: { scenario_hash: "x", recipe_versions: [], compiler_version: "0",
        adapter_version: "0", environment_profile_hash: "y", generated_at: "2026-01-01T00:00:00Z" },
      steps: [
        { ...mk("open", { kind: "open", path: "/" }), scope: { app: "demo-shop" } },
        mk("fill1", { kind: "fill", value: "Title {{fields.unique_suffix}}" }),
        mk("fill2", { kind: "fill", value_from: { field: "unique_suffix" } }),
      ].map((s, i) => ({ ...s, index: i })),
    } as EP;
    const ctx = { runId: "fill-1", environment: "local",
      baseUrl: "http://127.0.0.1:4173", fields: { unique_suffix: "run-42" } };
    await a.initialize(ctx);
    const result = await a.execute(plan, ctx);
    await a.cleanup(ctx);
    expect(result.status).toBe("PASSED");
    const state = JSON.parse(readFileSync(join(dir, "rift-fill-1.json"), "utf8"));
    expect(state.values.username).toBe("run-42");
  }, 30_000);

  it("missing template or value_from.field fails the step closed", async () => {
    const runFill = async (
      key: string, action: PlanStep["action"],
    ): Promise<string> => {
      const dir = mkdtempSync(join(tmpdir(), "rift-fill-missing-"));
      const a = new AgentBrowserWebAdapter({
        binary: resolve("tests/fixtures/fake-agent-browser.mjs"),
        locateTimeoutMs: 300, env: { FAKE_AGENT_BROWSER_STATE_DIR: dir },
      });
      const plan = {
        scenarioId: "s", platform: "web", capabilities: [], assertions: [],
        requiredCapabilities: ["semantic_locator"],
        provenance: {
          scenario_hash: "x", recipe_versions: [], compiler_version: "0",
          adapter_version: "0", environment_profile_hash: "y",
          generated_at: "2026-01-01T00:00:00Z",
        },
        steps: [
          {
            index: 0, step_key: "open", capabilityId: "c", recipeId: "r",
            recipeVersion: "1", platform: "web", adapter: "web.agent-browser",
            scope: { app: "demo-shop" },
            semantic: { role: "button", accessible_name: "open", purpose: "open" },
            locator_candidates: [], action: { kind: "open", path: "/" },
            assertions: [], dependsOn: [],
          },
          {
            index: 1, step_key: key, capabilityId: "c", recipeId: "r",
            recipeVersion: "1", platform: "web", adapter: "web.agent-browser",
            scope: { app: "demo-shop", container: "login-form" },
            semantic: { role: "textbox", accessible_name: "用户名", purpose: "fill" },
            locator_candidates: [{
              strategy: "role_name", role: "textbox", name: "用户名", exact: true,
            }],
            action, assertions: [], dependsOn: [],
          },
        ],
      } as EP;
      const ctx = {
        runId: key, environment: "local",
        baseUrl: "http://127.0.0.1:4173", fields: {},
      };
      await a.initialize(ctx);
      const result = await a.execute(plan, ctx);
      await a.cleanup(ctx);
      expect(result.status).toBe("FAILED");
      return result.error?.message ?? "";
    };
    expect(await runFill("fill-template-missing", {
      kind: "fill", value: "Title {{fields.missing}}",
    })).toContain("has no value in run context");
    expect(await runFill("fill-field-missing", {
      kind: "fill", value_from: { field: "missing" },
    })).toContain("was not provided by fixture/extract");
  }, 30_000);
});
