import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type {
  ExecutionPlan, LocatorCandidate, PlanStep,
} from "../../packages/contracts/src/index.js";
import {
  AgentDeviceMobileAdapter, countMatches, nodeMatches,
  parseSnapshotNodes, resolveMobileSemanticScope,
  type MobileSnapshotNode,
} from "../../packages/runner-mobile/src/index.js";

const FAKE_DEVICE = resolve("tests/fixtures/fake-agent-device.mjs");

const candidate: LocatorCandidate = {
  strategy: "scope_semantic", role: "button", name: "加入购物车",
  description: "香蕉",
};

describe("mobile scope_semantic alignment (anchor semantics)", () => {
  it("flat container groups: anchor title selects its item's button", () => {
    const nodes = parseSnapshotNodes({
      nodes: [
        { ref: "@e1", role: "static-text", label: "苹果", container: "product-apple" },
        { ref: "@e2", role: "button", label: "加入购物车", id: "add-apple", container: "product-apple" },
        { ref: "@e3", role: "static-text", label: "香蕉", container: "product-banana" },
        { ref: "@e4", role: "button", label: "加入购物车", id: "add-banana", container: "product-banana" },
      ],
    });
    const r = resolveMobileSemanticScope(nodes, candidate);
    expect(r).toMatchObject({ matches: 1, via: "container", anchorMatches: 1 });
    expect(r.node?.id).toBe("add-banana");
    expect(countMatches(nodes, candidate)).toBe(1);
    // Contextual strategy: no node matches standalone (old own-text
    // substring semantics would have matched the anchor itself).
    expect(nodes.some((n) => nodeMatches(n, candidate))).toBe(false);
  });

  it("anchor is exact, never substring; role is required", () => {
    const nodes = parseSnapshotNodes({
      nodes: [
        { ref: "@e1", role: "static-text", label: "香蕉牛奶", container: "a" },
        { ref: "@e2", role: "button", label: "加入购物车", container: "a" },
      ],
    });
    expect(resolveMobileSemanticScope(nodes, candidate).matches).toBe(0);
    expect(resolveMobileSemanticScope(nodes, {
      strategy: "scope_semantic", description: "香蕉牛奶",
    }).matches).toBe(0);
  });

  it("duplicate anchors are ambiguous, never first-match", () => {
    const nodes = parseSnapshotNodes({
      nodes: [
        { ref: "@e1", role: "static-text", label: "香蕉", container: "a" },
        { ref: "@e2", role: "button", label: "加入购物车", id: "b1", container: "a" },
        { ref: "@e3", role: "static-text", label: "香蕉", container: "b" },
        { ref: "@e4", role: "button", label: "加入购物车", id: "b2", container: "b" },
      ],
    });
    const r = resolveMobileSemanticScope(nodes, candidate);
    expect(r.matches).toBeGreaterThan(1);
    expect(r.node).toBeUndefined();
  });

  it("two targets in the anchor block are ambiguous", () => {
    const nodes = parseSnapshotNodes({
      nodes: [
        { ref: "@e1", role: "static-text", label: "香蕉", container: "a" },
        { ref: "@e2", role: "button", label: "加入购物车", container: "a" },
        { ref: "@e3", role: "button", label: "加入购物车", container: "a" },
      ],
    });
    expect(resolveMobileSemanticScope(nodes, candidate).matches).toBe(2);
  });

  it("nested tree uses the shared container/repeating-unit resolver", () => {
    const nodes = parseSnapshotNodes({
      nodes: [{
        ref: "@root", role: "list", label: "",
        children: [
          {
            ref: "@c1", role: "cell", label: "",
            children: [
              { ref: "@t1", role: "static-text", label: "苹果" },
              { ref: "@b1", role: "button", label: "加入购物车", id: "add-apple" },
            ],
          },
          {
            ref: "@c2", role: "cell", label: "",
            children: [
              { ref: "@t2", role: "static-text", label: "香蕉" },
              { ref: "@b2", role: "button", label: "加入购物车", id: "add-banana" },
            ],
          },
        ],
      }],
    });
    const r = resolveMobileSemanticScope(nodes, candidate);
    expect(r).toMatchObject({ matches: 1, via: "container" });
    expect(r.node?.id).toBe("add-banana");
  });

  it("flat sequence without containers needs repetition evidence", () => {
    const seq = (items: Array<[string, string]>): MobileSnapshotNode[] =>
      parseSnapshotNodes({
        nodes: items.flatMap(([title, id], i) => [
          { ref: `@t${i}`, role: "static-text", label: title },
          { ref: `@b${i}`, role: "button", label: "加入购物车", id },
        ]),
      });
    const two = seq([["苹果", "add-apple"], ["香蕉", "add-banana"]]);
    const r = resolveMobileSemanticScope(two, candidate);
    expect(r).toMatchObject({ matches: 1, via: "repeating-unit" });
    expect(r.node?.id).toBe("add-banana");
    // Lone pair: no repetition, no container — belonging unproven.
    const one = seq([["香蕉", "add-banana"]]);
    expect(resolveMobileSemanticScope(one, candidate).matches).toBe(0);
  });

  it("mobile role vocabulary normalizes (heading anchor, btn target)", () => {
    const nodes = parseSnapshotNodes({
      nodes: [
        { ref: "@e1", role: "heading", label: "香蕉", container: "a" },
        { ref: "@e2", role: "btn", label: "加入购物车", id: "b", container: "a" },
      ],
    });
    expect(resolveMobileSemanticScope(nodes, candidate).node?.id).toBe("b");
  });
});

function step(partial: Partial<PlanStep> & { step_key: string }): PlanStep {
  return {
    index: 0, capabilityId: "cart.add_item", recipeId: "cart.add_item.ios",
    recipeVersion: "1.0.0", platform: "ios", adapter: "mobile.agent-device",
    scope: { app: "demo-shop" },
    semantic: { role: "button", purpose: "test" },
    locator_candidates: [], action: { kind: "click" },
    assertions: [{ kind: "step_visible" }], dependsOn: [], ...partial,
  };
}

describe("mobile scope_semantic vs fake agent-device", () => {
  it("presses only the anchored item's button and extracts via ref", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-mobile-scope-"));
    const adapter = new AgentDeviceMobileAdapter({
      binary: FAKE_DEVICE, locateTimeoutMs: 2_000,
      env: { FAKE_AGENT_DEVICE_STATE_DIR: dir },
    });
    const ctx = {
      runId: "mobile-scope", environment: "local",
      artifactsDir: join(dir, "artifacts"),
      secretRefs: { "demo-username": "RIFT_TEST_USER", "demo-password": "RIFT_TEST_PASS" },
    };
    process.env.RIFT_TEST_USER = "demo-user";
    process.env.RIFT_TEST_PASS = "demo-pass";
    const steps = [
      step({
        step_key: "identity.open_app", action: { kind: "open", app: "demo-shop" },
        semantic: { role: "heading", accessible_name: "登录", purpose: "open" },
      }),
      step({
        step_key: "identity.fill_username",
        scope: { app: "demo-shop", container: "login-form" },
        semantic: { role: "textbox", accessible_name: "用户名", purpose: "fill" },
        locator_candidates: [{ strategy: "test_id", value: "username" }],
        action: { kind: "fill", value_from: { secret: "demo-username" } },
      }),
      step({
        step_key: "identity.fill_password",
        scope: { app: "demo-shop", container: "login-form" },
        semantic: { role: "textbox", accessible_name: "密码", purpose: "fill" },
        locator_candidates: [{ strategy: "test_id", value: "password" }],
        action: { kind: "fill", value_from: { secret: "demo-password" } },
      }),
      step({
        step_key: "identity.submit_login",
        scope: { app: "demo-shop", container: "login-form" },
        semantic: { role: "button", accessible_name: "登录", purpose: "submit" },
        locator_candidates: [{ strategy: "test_id", value: "login-submit" }],
      }),
      step({
        step_key: "cart.add_banana",
        semantic: { role: "button", accessible_name: "加入购物车", purpose: "add" },
        locator_candidates: [candidate],
        action: {
          kind: "click",
          extract: { cart_count: { strategy: "test_id", value: "cart-count" } },
        },
      }),
    ];
    const plan: ExecutionPlan = {
      scenarioId: "cart.add_banana", platform: "ios",
      capabilities: ["cart.add_item"], assertions: [],
      steps: steps.map((s, i) => ({ ...s, index: i, dependsOn: i ? [i - 1] : [] })),
      requiredCapabilities: ["semantic_locator", "screenshot", "device"],
      provenance: {
        scenario_hash: "sha256:x", recipe_versions: [],
        compiler_version: "0.1.0", adapter_version: "0.1.0",
        environment_profile_hash: "sha256:y",
        generated_at: "2026-12-21T00:00:00Z",
      },
    };
    await adapter.initialize(ctx);
    const result = await adapter.execute(plan, ctx);
    await adapter.cleanup(ctx);
    expect(result.status, JSON.stringify(result.steps)).toBe("PASSED");
    expect(result.steps[4]?.locator).toMatchObject({
      strategy: "scope_semantic", matches: 1,
    });
    expect(result.fields?.cart_count).toBe("1");
    const logPath = join(dir, "rift-mobile-scope.log.jsonl");
    const log = existsSync(logPath) ? readFileSync(logPath, "utf8") : "";
    expect(log).toContain('"target":"add-banana"');
    expect(log).not.toContain('"target":"add-apple"');
    expect(log).not.toContain('"ambiguous":true');
  }, 30_000);
});
