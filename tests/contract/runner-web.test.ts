import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { ExecutionPlan, PlanStep } from "../../packages/contracts/src/index.js";
import { AgentBrowserWebAdapter } from "../../packages/runner-web/src/index.js";
import { diagnoseRun } from "../../packages/evolution/src/index.js";

const FAKE = resolve("tests/fixtures/fake-agent-browser.mjs");
const FAKE_SCOPE = resolve("tests/fixtures/fake-scope-browser.mjs");

function step(partial: Partial<PlanStep> & { step_key: string }): PlanStep {
  return {
    index: 0, capabilityId: "identity.login", recipeId: "identity.login.web",
    recipeVersion: "1.0.0", scope: { app: "demo-shop" },
    semantic: { role: "button", purpose: "test" },
    locator_candidates: [], action: { kind: "click" },
    assertions: [{ kind: "step_visible" }], dependsOn: [], ...partial,
  };
}
function plan(steps: PlanStep[]): ExecutionPlan {
  return {
    scenarioId: "checkout.happy_path", platform: "web",
    capabilities: ["identity.login"], assertions: ["order.created"],
    steps: steps.map((s, i) => ({ ...s, index: i, dependsOn: i ? [i - 1] : [] })),
    requiredCapabilities: ["semantic_locator", "screenshot"],
    provenance: {
      scenario_hash: "sha256:x", recipe_versions: [],
      compiler_version: "0.1.0", adapter_version: "0.1.0",
      environment_profile_hash: "sha256:y", generated_at: "2026-12-19T00:00:00Z",
    },
  };
}
function adapter(stateDir: string) {
  return new AgentBrowserWebAdapter({
    binary: FAKE, locateTimeoutMs: 600,
    env: { FAKE_AGENT_BROWSER_STATE_DIR: stateDir },
  });
}
const loginSteps = (): PlanStep[] => [
  step({
    step_key: "identity.open_login", action: { kind: "open", path: "/" },
    semantic: { role: "heading", accessible_name: "登录", purpose: "open" },
    locator_candidates: [{ strategy: "role_name", role: "heading", name: "登录", exact: true }],
  }),
  step({
    step_key: "identity.fill_username", scope: { app: "demo-shop", container: "login-form" },
    semantic: { role: "textbox", accessible_name: "用户名", purpose: "fill" },
    locator_candidates: [{ strategy: "role_name", role: "textbox", name: "用户名", exact: true }],
    action: { kind: "fill", value_from: { secret: "demo-username" } },
  }),
  step({
    step_key: "identity.fill_password", scope: { app: "demo-shop", container: "login-form" },
    semantic: { role: "textbox", accessible_name: "密码", purpose: "fill" },
    locator_candidates: [{ strategy: "test_id", value: "password" }],
    action: { kind: "fill", value_from: { secret: "demo-password" } },
  }),
  step({
    step_key: "identity.submit_login", scope: { app: "demo-shop", container: "login-form" },
    semantic: { role: "button", accessible_name: "登录", purpose: "submit" },
    locator_candidates: [{ strategy: "role_name", role: "button", name: "登录", exact: true }],
    action: {
      kind: "click",
      extract: { session_user_id: { strategy: "test_id", value: "session-user" } },
    },
  }),
];

describe("runner-web adapter vs fake agent-browser (contract)", () => {
  it("healthcheck + capabilities + semantic fill/click + evidence", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-web-"));
    process.env.RIFT_TEST_DEMO_USERNAME = "demo-user";
    process.env.RIFT_TEST_DEMO_PASSWORD = "demo-pass";
    const a = adapter(dir);
    const ctx = {
      runId: "contract-1", environment: "local", baseUrl: "http://127.0.0.1:4173",
      secretRefs: {
        "demo-username": "RIFT_TEST_DEMO_USERNAME",
        "demo-password": "RIFT_TEST_DEMO_PASSWORD",
      },
      artifactsDir: join(dir, "artifacts"),
    };
    await a.initialize(ctx);
    expect((await a.healthcheck()).ok).toBe(true);
    expect((await a.getCapabilities()).semantic_locator).toBe(true);
    const result = await a.execute(plan(loginSteps()), ctx);
    await a.cleanup(ctx);
    expect(result.status).toBe("PASSED");
    expect(result.fields?.session_user_id).toBe("demo-user");
    expect(result.evidence.map((e) => e.kind).sort())
      .toEqual(["dom_snapshot", "screenshot"]);
    expect(result.evidence[0]?.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await a.collectEvidence("contract-1")).toHaveLength(2);
    // Secret values never reach the fake's click/fill log.
    const log = readFileSync(join(dir, "rift-contract-1.log.jsonl"), "utf8");
    expect(log).not.toContain("demo-pass");
  }, 30_000);

  it("ambiguous locator fails and never clicks the first match (G1)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-web-amb-"));
    process.env.RIFT_TEST_DEMO_USERNAME = "demo-user";
    process.env.RIFT_TEST_DEMO_PASSWORD = "demo-pass";
    const a = adapter(dir);
    const ctx = {
      runId: "contract-amb", environment: "local", baseUrl: "http://127.0.0.1:4173",
      secretRefs: {
        "demo-username": "RIFT_TEST_DEMO_USERNAME",
        "demo-password": "RIFT_TEST_DEMO_PASSWORD",
      },
      artifactsDir: join(dir, "artifacts"),
    };
    await a.initialize(ctx);
    const steps = [
      ...loginSteps(),
      step({
        step_key: "cart.add_apple", scope: { app: "demo-shop", container: "product-apple" },
        semantic: { role: "button", accessible_name: "加入购物车", purpose: "add" },
        locator_candidates: [{ strategy: "role_name", role: "button", name: "加入购物车", exact: true }],
      }),
      step({
        step_key: "cart.go_checkout",
        semantic: { role: "button", accessible_name: "去结算", purpose: "checkout" },
        locator_candidates: [{ strategy: "role_name", role: "button", name: "去结算", exact: true }],
      }),
      // No scope container: two 提交订单 buttons exist. Must fail, not click.
      step({
        step_key: "checkout.submit_order",
        semantic: { role: "button", accessible_name: "提交订单", purpose: "submit" },
        locator_candidates: [{ strategy: "role_name", role: "button", name: "提交订单", exact: true }],
      }),
    ];
    const result = await a.execute(plan(steps), ctx);
    await a.cleanup(ctx);
    expect(result.status).toBe("FAILED");
    const failed = result.steps.find((s) => s.step_key === "checkout.submit_order");
    expect(failed?.error?.code).toBe("AMBIGUOUS_LOCATOR");
    expect(failed?.error?.message).toContain("matched 2 elements");
    const logPath = join(dir, "rift-contract-amb.log.jsonl");
    const log = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
    expect(log).not.toContain("checkout-submit");
    expect(log).not.toContain("footer-submit");
  }, 30_000);

  it("scoped locator disambiguates the two submit buttons", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-web-scope-"));
    process.env.RIFT_TEST_DEMO_USERNAME = "demo-user";
    process.env.RIFT_TEST_DEMO_PASSWORD = "demo-pass";
    const a = adapter(dir);
    const ctx = {
      runId: "contract-scope", environment: "local", baseUrl: "http://127.0.0.1:4173",
      secretRefs: {
        "demo-username": "RIFT_TEST_DEMO_USERNAME",
        "demo-password": "RIFT_TEST_DEMO_PASSWORD",
      },
      artifactsDir: join(dir, "artifacts"),
    };
    await a.initialize(ctx);
    const steps = [
      ...loginSteps(),
      step({
        step_key: "cart.add_apple", scope: { app: "demo-shop", container: "product-apple" },
        semantic: { role: "button", accessible_name: "加入购物车", purpose: "add" },
        locator_candidates: [{ strategy: "role_name", role: "button", name: "加入购物车", exact: true }],
      }),
      step({
        step_key: "cart.go_checkout",
        semantic: { role: "button", accessible_name: "去结算", purpose: "checkout" },
        locator_candidates: [{ strategy: "test_id", value: "go-checkout" }],
      }),
      step({
        step_key: "checkout.submit_order",
        scope: { app: "demo-shop", page: "checkout", container: "order-summary" },
        semantic: { role: "button", accessible_name: "提交订单", purpose: "submit" },
        locator_candidates: [{ strategy: "role_name", role: "button", name: "提交订单", exact: true }],
        action: {
          kind: "click",
          extract: {
            order_id: { strategy: "test_id", value: "order-id" },
            order_status: { strategy: "test_id", value: "order-status" },
          },
        },
      }),
    ];
    const result = await a.execute(plan(steps), ctx);
    await a.cleanup(ctx);
    expect(result.status).toBe("PASSED");
    expect(result.fields).toMatchObject({
      order_id: "ORD-20261219-001", order_status: "待支付",
    });
    const log = readFileSync(join(dir, "rift-contract-scope.log.jsonl"), "utf8");
    expect(log).toContain("checkout-submit");
    expect(log).not.toContain("footer-submit");
  }, 30_000);

  it("matches and extracts role_name targets when CDN icon glyphs prefix accessible names", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-web-glyph-"));
    process.env.RIFT_TEST_DEMO_USERNAME = "demo-user";
    process.env.RIFT_TEST_DEMO_PASSWORD = "demo-pass";
    const a = new AgentBrowserWebAdapter({
      binary: FAKE, locateTimeoutMs: 600,
      env: {
        FAKE_AGENT_BROWSER_STATE_DIR: dir,
        FAKE_AGENT_BROWSER_ICON_GLYPHS: "1",
      },
    });
    const ctx = {
      runId: "contract-glyph", environment: "local", baseUrl: "http://127.0.0.1:4173",
      secretRefs: {
        "demo-username": "RIFT_TEST_DEMO_USERNAME",
        "demo-password": "RIFT_TEST_DEMO_PASSWORD",
      },
      artifactsDir: join(dir, "artifacts"),
    };
    await a.initialize(ctx);
    const steps = loginSteps();
    // Candidate role_name itself can carry the icon glyph; probe must
    // strip it as snapshotRefs strips the observed name.
    const fillUser = steps[1] as PlanStep;
    fillUser.locator_candidates = [{
      strategy: "role_name", role: "textbox",
      name: "\uf12c用户名", exact: true,
    }];
    const open = steps[0] as PlanStep;
    steps[0] = {
      ...open,
      action: {
        kind: "open", path: "/",
        extract: {
          login_heading: {
            strategy: "role_name", role: "heading", name: "登录", exact: true,
          },
        },
      },
    };
    const result = await a.execute(plan(steps), ctx);
    await a.cleanup(ctx);
    expect(result.status, JSON.stringify(result.steps)).toBe("PASSED");
    expect(result.fields?.login_heading).toBe("登录");
    expect(result.fields?.session_user_id).toBe("demo-user");
  }, 30_000);

  it("captures the last failing fetch response body as redacted http error evidence", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-web-net-"));
    process.env.RIFT_TEST_DEMO_USERNAME = "demo-user";
    process.env.RIFT_TEST_DEMO_PASSWORD = "demo-pass";
    const network = [
      {
        requestId: "net-1", method: "GET", url: "http://127.0.0.1:4173/favicon.ico",
        status: 404, resourceType: "Other", responseBody: "not found",
      },
      {
        requestId: "net-2", method: "POST", url: "http://127.0.0.1:4173/api/old",
        status: 400, resourceType: "Fetch", responseBody: '{"error":"old failure"}',
      },
      {
        requestId: "net-3", method: "POST", url: "http://127.0.0.1:4173/api/orders",
        status: 422, resourceType: "Fetch",
        responseBody: '{"errors":{"title":["must be unique"]},"password":"demo-pass"}',
      },
    ];
    const a = new AgentBrowserWebAdapter({
      binary: FAKE, locateTimeoutMs: 600,
      env: {
        FAKE_AGENT_BROWSER_STATE_DIR: dir,
        FAKE_AGENT_BROWSER_NETWORK_JSON: JSON.stringify(network),
      },
    });
    const ctx = {
      runId: "contract-net", environment: "local", baseUrl: "http://127.0.0.1:4173",
      secretRefs: {
        "demo-username": "RIFT_TEST_DEMO_USERNAME",
        "demo-password": "RIFT_TEST_DEMO_PASSWORD",
      },
      artifactsDir: join(dir, "artifacts"),
    };
    await a.initialize(ctx);
    expect((await a.getCapabilities()).network_capture).toBe(true);
    const result = await a.execute(plan(loginSteps()), ctx);
    await a.cleanup(ctx);
    expect(result.status).toBe("PASSED");
    expect(result.fields?.http_error_status).toBe("422");
    expect(result.fields?.http_error_body).toContain('"must be unique"');
    expect(result.fields?.http_error_body).not.toContain("demo-pass");
    expect(result.fields?.http_error_body).toContain("[redacted]");
    const diagnosis = diagnoseRun({ run: {
      runId: "contract-net", scenarioId: "checkout.happy_path", status: "FAILED",
      fields: result.fields,
      steps: [{ step_key: "checkout.submit_order", status: "PASSED" }],
      assertions: [{
        id: "order.created", kind: "business_state", status: "FAILED",
        message: "missing required evidence: order_id",
      }],
    } });
    expect(diagnosis.primary).toBe("DATA_ISSUE");
  }, 30_000);

  it("scope_semantic clicks the anchored item target and extracts post-click value", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-web-semantic-"));
    const a = new AgentBrowserWebAdapter({
      binary: FAKE_SCOPE, locateTimeoutMs: 600,
      env: { FAKE_SCOPE_STATE_DIR: dir },
    });
    const ctx = {
      runId: "contract-semantic", environment: "local",
      baseUrl: "http://127.0.0.1:4100",
    };
    await a.initialize(ctx);
    const result = await a.execute(plan([step({
      step_key: "article.favorite_seeded",
      scope: { app: "conduit", page: "home" },
      semantic: {
        role: "button", accessible_name: "Favorite seeded article",
        purpose: "favorite the anchored article",
      },
      locator_candidates: [{
        strategy: "scope_semantic", role: "button",
        description: "Alpha article anchor",
      }],
      action: {
        kind: "click",
        extract: {
          favorites_count: {
            strategy: "scope_semantic", role: "button", name: "( 1 )",
            description: "Alpha article anchor",
          },
        },
      },
    })]), ctx);
    await a.cleanup(ctx);
    expect(result.status, result.error?.message).toBe("PASSED");
    expect(result.fields?.favorites_count).toBe("( 1 )");
    expect(result.steps[0]?.locator).toMatchObject({
      strategy: "scope_semantic", matches: 1,
    });
    const log = readFileSync(join(dir, "commands.jsonl"), "utf8");
    expect(log).toContain('"cmd":"click","target":"@e17"');
  }, 30_000);

  it("scope_semantic ambiguous duplicate anchors name the anchor and never click", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-web-semantic-amb-"));
    const a = new AgentBrowserWebAdapter({
      binary: FAKE_SCOPE, locateTimeoutMs: 300,
      env: { FAKE_SCOPE_STATE_DIR: dir, FAKE_SCOPE_DUPLICATE: "1" },
    });
    const ctx = {
      runId: "contract-semantic-amb", environment: "local",
      baseUrl: "http://127.0.0.1:4100",
    };
    await a.initialize(ctx);
    const result = await a.execute(plan([step({
      step_key: "article.favorite_seeded",
      scope: { app: "conduit", page: "home" },
      semantic: {
        role: "button", accessible_name: "Favorite seeded article",
        purpose: "favorite the anchored article",
      },
      locator_candidates: [{
        strategy: "scope_semantic", role: "button",
        description: "Alpha article anchor",
      }],
      action: { kind: "click" },
    })]), ctx);
    await a.cleanup(ctx);
    expect(result.status).toBe("FAILED");
    expect(result.error?.code).toBe("AMBIGUOUS_LOCATOR");
    expect(result.error?.message).toContain(
      'scope_semantic description="Alpha article anchor" role=button matched 2 elements');
    const log = readFileSync(join(dir, "commands.jsonl"), "utf8");
    expect(log).not.toContain('"cmd":"click"');
  }, 30_000);
});
