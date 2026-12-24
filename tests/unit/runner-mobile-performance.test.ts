import { describe, expect, it } from "vitest";
import { compileScenario } from "../../packages/compiler/src/index.js";
import { evaluateAssertion } from "../../packages/assertion/src/index.js";
import {
  buildMobileSelector, countMatches, nodeMatches, parseSnapshotNodes,
} from "../../packages/runner-mobile/src/index.js";
import {
  evaluateThresholds, generateK6Script, parseK6Summary,
} from "../../packages/runner-performance/src/index.js";
import type {
  Capability, ExecutionPlan, Recipe, Scenario,
} from "../../packages/contracts/src/index.js";

const capability: Capability = {
  id: "checkout.submit_order", name: "Submit order",
  preconditions: [], postconditions: [],
  implementations: [
    { recipeId: "checkout.submit_order.ios", platform: "ios", adapter: "mobile.agent-device" },
    { recipeId: "checkout.submit_order.web", platform: "web", adapter: "web.agent-browser" },
  ],
};
function recipe(platform: Recipe["platform"]): Recipe {
  return {
    id: `checkout.submit_order.${platform}`,
    capabilityId: "checkout.submit_order", platform,
    adapter: platform === "ios" ? "mobile.agent-device" : "web.agent-browser",
    version: "0.1.0", lifecycle: "TESTED",
    steps: [{
      step_key: "checkout.submit_order",
      scope: { app: "demo-shop", page: "checkout", container: "order-summary" },
      semantic: { role: "button", accessible_name: "提交订单", purpose: "submit" },
      locator_candidates: [{ strategy: "role_name", role: "button", name: "提交订单", exact: true }],
      action: { kind: "click" },
      assertions: [{ kind: "business_state", contract: "order.created" }],
    }],
  };
}
const scenario: Scenario = {
  id: "checkout.happy_path", name: "Checkout",
  capabilities: ["checkout.submit_order"], assertions: ["order.created"],
};

describe("Phase 5 platform selection (compiler)", () => {
  it("selects the ios recipe and declares device capabilities", () => {
    const plan = compileScenario({
      scenario, capabilities: { [capability.id]: capability },
      recipes: [recipe("web"), recipe("ios")], platform: "ios",
      generatedAt: "2026-12-19T00:00:00Z",
    });
    expect(plan.platform).toBe("ios");
    expect(plan.steps[0]?.recipeId).toBe("checkout.submit_order.ios");
    expect(plan.requiredCapabilities).toContain("device");
  });

  it("aggregates performance load profile and thresholds", () => {
    const perfRecipe: Recipe = {
      id: "checkout.load_test.performance", capabilityId: "checkout.load_test",
      platform: "performance", adapter: "performance.k6",
      version: "0.1.0", lifecycle: "TESTED",
      steps: [{
        step_key: "checkout.load_create_order", scope: { app: "demo-shop-api" },
        semantic: { role: "endpoint", accessible_name: "POST /api/orders", purpose: "load" },
        locator_candidates: [{ strategy: "adapter_native", value: "POST /api/orders" }],
        action: {
          kind: "http",
          http: { method: "POST", path: "/api/orders", expect_status: 201 },
          load: { vus: 5, duration: "30s", thresholds: { p95_ms_max: 500, error_rate_max: 0.01 } },
        },
        assertions: [{ kind: "performance", contract: "checkout.performance" }],
      }],
    };
    const plan = compileScenario({
      scenario: { ...scenario, id: "checkout.performance", capabilities: ["checkout.load_test"], platform: "performance" },
      capabilities: { "checkout.load_test": { id: "checkout.load_test", name: "Load", preconditions: [], postconditions: [] } },
      recipes: [perfRecipe], generatedAt: "2026-12-19T00:00:00Z",
    });
    expect(plan.requiredCapabilities).toContain("load_test");
    expect(plan.performance?.load.vus).toBe(5);
    expect(plan.performance?.thresholds.p95_ms_max).toBe(500);
  });
});

describe("Phase 5 mobile selector/count helpers", () => {
  it("builds agent-device selectors and counts ambiguity before acting", () => {
    expect(buildMobileSelector({ strategy: "role_name", role: "button", name: "提交订单" }))
      .toBe('role=button label="提交订单"');
    expect(buildMobileSelector({ strategy: "test_id", value: "checkout-submit" }))
      .toBe('id="checkout-submit"');
    const nodes = parseSnapshotNodes({
      nodes: [
        { ref: "@e1", role: "button", label: "提交订单", id: "checkout-submit", container: "order-summary" },
        { ref: "@e2", role: "button", label: "提交订单", id: "footer-submit", container: "checkout-footer" },
      ],
    });
    const candidate = { strategy: "role_name" as const, role: "button", name: "提交订单", exact: true };
    expect(countMatches(nodes, candidate)).toBe(2);
    expect(countMatches(nodes, candidate, "order-summary")).toBe(1);
  });

  it("maps real agent-device Android snapshot kind/type shapes to recipe roles", () => {
    // Recorded Meizu MX6 / Android 7.1.1 node subset from
    // `agent-device snapshot -i --json` (agent-device 0.22.6): flat
    // `data.nodes` with Android widget classes in `type` and semantic
    // roles in `kind`; OEM widgets (SearchEditText, ImageButton) must
    // match recipe roles through `kind`.
    const nodes = parseSnapshotNodes({
      success: true,
      data: {
        appBundleId: "com.android.settings",
        nodes: [
          {
            index: 0, type: "android.widget.TextView", kind: "text",
            label: "显示和亮度", ref: "e19",
            identifier: "com.android.settings:id/title",
          },
          {
            index: 1, type: "android.widget.ImageButton", kind: "button",
            label: "转到上一层级", ref: "e1",
          },
          {
            index: 2,
            type: "com.meizu.common.widget.SearchEditText",
            kind: "text-field", label: "搜索", value: "搜索",
            identifier: "com.android.settings:id/mc_search_edit",
            ref: "e9",
          },
        ],
      },
    });
    expect(nodes.map((n) => n.role)).toEqual(["text", "button", "text-field"]);
    expect(nodes.map((n) => n.ref)).toEqual(["e19", "e1", "e9"]);
    expect(countMatches(nodes, {
      strategy: "role_name", role: "static-text", name: "显示和亮度", exact: true,
    })).toBe(1);
    expect(countMatches(nodes, {
      strategy: "role_name", role: "button", name: "转到上一层级", exact: true,
    })).toBe(1);
    expect(countMatches(nodes, {
      strategy: "role_name", role: "text-field", name: "搜索", exact: true,
    })).toBe(1);
    expect(countMatches(nodes, {
      strategy: "test_id", value: "com.android.settings:id/search",
    })).toBe(0);
    expect(countMatches(nodes, {
      strategy: "test_id", value: "com.android.settings:id/mc_search_edit",
    })).toBe(1);
    // Recipes author the unqualified Android resource name; real
    // identifiers are package-qualified `pkg:id/name`.
    expect(countMatches(nodes, {
      strategy: "test_id", value: "mc_search_edit",
    })).toBe(1);
    expect(countMatches(nodes, {
      strategy: "test_id", value: "search_edit",
    })).toBe(0);
    expect(nodeMatches(nodes[2] as (typeof nodes)[number], {
      strategy: "adapter_native", value: 'id="mc_search_edit"',
    })).toBe(true);
  });
});

function perfPlan(): ExecutionPlan {
  return compileScenario({
    scenario: { ...scenario, id: "checkout.performance", capabilities: ["checkout.load_test"], platform: "performance" },
    capabilities: { "checkout.load_test": { id: "checkout.load_test", name: "Load", preconditions: [], postconditions: [] } },
    recipes: [{
      id: "checkout.load_test.performance", capabilityId: "checkout.load_test",
      platform: "performance", adapter: "performance.k6",
      version: "0.1.0", lifecycle: "TESTED",
      steps: [{
        step_key: "checkout.load_create_order", scope: { app: "demo-shop-api" },
        semantic: { role: "endpoint", accessible_name: "POST /api/orders", purpose: "load" },
        locator_candidates: [{ strategy: "adapter_native", value: "POST /api/orders" }],
        action: {
          kind: "http",
          http: {
            method: "POST", path: "/api/orders", expect_status: 201,
            headers: { authorization: "Bearer {{secret:demo-token}}" },
            body: { items: ["apple"] },
          },
          load: {
            stages: [{ duration: "10s", target: 5 }, { duration: "10s", target: 0 }],
            thresholds: { p95_ms_max: 500, error_rate_max: 0.01, min_requests: 100 },
          },
        },
        assertions: [{ kind: "performance", contract: "checkout.performance" }],
      }],
    }],
    baseUrl: "http://127.0.0.1:4173", generatedAt: "2026-12-19T00:00:00Z",
  });
}

describe("Phase 5 k6 script generation and thresholds", () => {
  it("generates a deterministic script with env secret refs, never values", () => {
    const a = generateK6Script(perfPlan(), { baseUrl: "http://127.0.0.1:4173" });
    const b = generateK6Script(perfPlan(), { baseUrl: "http://127.0.0.1:4173" });
    expect(a).toBe(b);
    expect(a).toContain("http://127.0.0.1:4173/api/orders");
    expect(a).toContain("__ENV.RIFT_SECRET_DEMO_TOKEN");
    expect(a).toContain("p(95)<500");
    expect(a).not.toContain("{{secret:");
  });

  it("rejects secret references embedded in k6 URLs", () => {
    const plan = perfPlan();
    const step = plan.steps[0];
    if (!step) throw new Error("performance plan missing its first step");
    step.action.http = {
      method: "POST",
      path: "/api/orders/{{secret:demo-token}}",
    };
    expect(() => generateK6Script(plan, {
      baseUrl: "http://127.0.0.1:4173",
    })).toThrow(/secret references are forbidden in HTTP URLs/);
  });

  it("parses summary metrics and evaluates thresholds honestly", () => {
    const metrics = parseK6Summary({
      metrics: {
        http_req_duration: { avg: 60, "p(95)": 120, "p(99)": 240 },
        http_req_failed: { rate: 0.001 },
        http_reqs: { count: 500 },
      },
    });
    expect(metrics.p95Ms).toBe(120);
    expect(metrics.errorRate).toBe(0.001);
    expect(metrics.requests).toBe(500);
    const ok = evaluateThresholds(metrics, { p95_ms_max: 500, error_rate_max: 0.01, min_requests: 100 });
    expect(ok.every((c) => c.passed)).toBe(true);
    const bad = evaluateThresholds(metrics, { p95_ms_max: 100 });
    expect(bad[0]?.passed).toBe(false);
    const missing = evaluateThresholds({}, { p95_ms_max: 500 });
    expect(missing[0]?.passed).toBe(false);
  });

  it("parses real k6 v2 summary shape (rate metrics as value)", () => {
    // Shape captured from real k6 v2.4.0 --summary-export, 2026-12-21.
    const metrics = parseK6Summary({
      metrics: {
        http_req_duration: { avg: 0.73, "p(95)": 1.07, "p(99)": 2.5 },
        http_req_failed: { fails: 267111, passes: 0, value: 0 },
        http_reqs: { count: 267111, rate: 6676.9 },
        checks: { passes: 267111, fails: 0, value: 1 },
      },
    });
    expect(metrics.errorRate).toBe(0);
    expect(metrics.checksRate).toBe(1);
    expect(metrics.p99Ms).toBe(2.5);
    const script = generateK6Script(perfPlan(), {
      baseUrl: "http://127.0.0.1:4173",
    });
    expect(script).toContain('"summaryTrendStats"');
    expect(script).toContain('"p(99)"');
  });

  it("performance assertion contract fails on breach or missing metric", () => {
    const contract = {
      id: "checkout.performance", kind: "performance",
      expected: { p95_ms_max: 500, error_rate_max: 0.01, min_requests: 100 },
      evidence: { required: ["perf_p95_ms", "perf_error_rate", "perf_requests"] },
      failure_policy: { on_missing_evidence: "fail" as const },
    };
    expect(evaluateAssertion(contract, {
      fields: { perf_p95_ms: "120", perf_error_rate: "0.001", perf_requests: "500" },
    }).status).toBe("PASSED");
    expect(evaluateAssertion(contract, {
      fields: { perf_p95_ms: "900", perf_error_rate: "0.001", perf_requests: "500" },
    }).status).toBe("FAILED");
    const missing = evaluateAssertion(contract, { fields: {} });
    expect(missing.status).toBe("FAILED");
    expect(missing.missingEvidence).toContain("perf_p95_ms");
  });
});
