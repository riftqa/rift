import { describe, expect, it } from "vitest";
import type { Capability, Recipe, Scenario } from "../../packages/contracts/src/index.js";
import {
  checkDynamicValueAnchors, compileScenario, stableStringify,
} from "../../packages/compiler/src/index.js";
import {
  checkAssertionStrength, evaluateAssertion,
} from "../../packages/assertion/src/index.js";

const capability: Capability = {
  id: "checkout.submit_order", name: "Submit order",
  preconditions: ["cart_has_items"], postconditions: ["order_created"],
  implementations: [{ recipeId: "checkout.submit_order.web", platform: "web", adapter: "web.agent-browser" }],
};
function recipe(lifecycle: Recipe["lifecycle"] = "STABLE"): Recipe {
  return {
    id: "checkout.submit_order.web", capabilityId: "checkout.submit_order",
    platform: "web", adapter: "web.agent-browser", version: "1.0.0", lifecycle,
    steps: [{
      step_key: "checkout.submit_order",
      scope: { app: "shop-web", page: "checkout", container: "order-summary" },
      semantic: { role: "button", accessible_name: "提交订单", purpose: "Submit" },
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
function compile(r: Recipe = recipe()) {
  return compileScenario({
    scenario, capabilities: { "checkout.submit_order": capability }, recipes: [r],
    environment: "local", environmentProfile: { name: "local", baseUrl: "http://127.0.0.1:4173" },
    baseUrl: "http://127.0.0.1:4173", generatedAt: "2026-12-19T00:00:00Z",
  });
}

describe("compiler (RFC §5)", () => {
  it("is deterministic and carries provenance", () => {
    const a = compile(); const b = compile();
    expect(stableStringify(a)).toBe(stableStringify(b));
    expect(a.provenance.scenario_hash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(a.provenance.recipe_versions).toEqual([{ id: "checkout.submit_order.web", version: "1.0.0" }]);
    expect(a.provenance.compiler_version).toBeTruthy();
    expect(a.provenance.generated_at).toBe("2026-12-19T00:00:00Z");
    expect(a.steps[0]?.dependsOn).toEqual([]);
    expect(a.requiredCapabilities).toContain("semantic_locator");
  });
  it("refuses UNVERIFIED recipes for unattended regression (§9.1)", () => {
    expect(() => compile(recipe("UNVERIFIED"))).toThrow(/UNVERIFIED/);
    const plan = compileScenario({
      scenario, capabilities: { "checkout.submit_order": capability },
      recipes: [recipe("UNVERIFIED")], generatedAt: "2026-12-19T00:00:00Z",
      lifecycleExemptRecipeIds: ["checkout.submit_order.web"],
    });
    expect(plan.steps).toHaveLength(1);
  });
  it("fails on missing capability / recipe instead of guessing", () => {
    expect(() => compileScenario({
      scenario, capabilities: {}, recipes: [recipe()],
    })).toThrow(/missing capability/);
    expect(() => compileScenario({
      scenario, capabilities: { "checkout.submit_order": capability }, recipes: [],
    })).toThrow(/missing recipe/);
  });
});

describe("G4 dynamic-value anchors (§10.5)", () => {
  it("rejects price/percent/time anchors", () => {
    for (const name of ["¥99.00", "折扣 20%", "12:30 截止", "余额 100", "( 0 )", "( 1 )", "Favorite ( 12 )"]) {
      const r = recipe();
      const step = r.steps[0] as Recipe["steps"][number];
      step.semantic.accessible_name = name;
      step.locator_candidates = [{ strategy: "role_name", role: "button", name, exact: true }];
      expect(checkDynamicValueAnchors(r).ok, name).toBe(false);
    }
  });
  it("accepts semantic names and declared business anchors", () => {
    expect(checkDynamicValueAnchors(recipe()).ok).toBe(true);
    // Non-numeric parentheses are ordinary text, not a mutable count.
    const plain = recipe();
    (plain.steps[0] as Recipe["steps"][number]).semantic.accessible_name = "帮助 (FAQ)";
    expect(checkDynamicValueAnchors(plain).ok).toBe(true);
    const r = recipe();
    const step = r.steps[0] as Recipe["steps"][number];
    step.semantic.accessible_name = "提交订单";
    step.locator_candidates = [{
      strategy: "role_name", role: "button", name: "¥99.00 提交", exact: true,
      business_anchor: { meaning: "fixed-price bundle", scope: "checkout", validation: "price frozen by fixture" },
    }];
    expect(checkDynamicValueAnchors(r).ok).toBe(true);
  });
});

describe("assertion engine (RFC §7)", () => {
  const orderCreated = {
    id: "order.created", kind: "business_state",
    expected: { entity: "order", fields: { order_status: "待支付" } },
    evidence: { required: ["order_id", "order_status"] },
    failure_policy: { on_missing_evidence: "fail" as const },
  };
  it("business_state passes only with required evidence fields", () => {
    expect(evaluateAssertion(orderCreated, {
      fields: { order_id: "ORD-1", order_status: "待支付" },
    }).status).toBe("PASSED");
    const missing = evaluateAssertion(orderCreated, { fields: { order_status: "待支付" } });
    expect(missing.status).toBe("FAILED");
    expect(missing.missingEvidence).toEqual(["order_id"]);
    expect(evaluateAssertion(orderCreated, {
      fields: { order_id: "ORD-1", order_status: "已取消" },
    }).status).toBe("FAILED");
  });
  it("url_contains / visible / text kinds", () => {
    const base = { evidence: { required: [] }, failure_policy: { on_missing_evidence: "fail" as const } };
    expect(evaluateAssertion(
      { id: "a", kind: "url_contains", expected: { contains: "/orders" }, ...base },
      { url: "http://x/orders/1" }).status).toBe("PASSED");
    expect(evaluateAssertion(
      { id: "a", kind: "visible", expected: { target: "summary" }, ...base },
      { visible: { summary: true } }).status).toBe("PASSED");
    expect(evaluateAssertion(
      { id: "a", kind: "text_equals", expected: { field: "order_status", equals: "待支付" }, ...base },
      { fields: { order_status: "待支付" } }).status).toBe("PASSED");
    expect(evaluateAssertion(
      { id: "a", kind: "text_contains", expected: { field: "msg", contains: "成功" }, ...base },
      { fields: { msg: "提交成功" } }).status).toBe("PASSED");
    expect(evaluateAssertion(
      { id: "a", kind: "nope", expected: {}, ...base }, {}).status).toBe("FAILED");
  });
  it("G6: weak-only contract sets are rejected (§7.3)", () => {
    expect(checkAssertionStrength([
      { id: "a", kind: "element_visible" }, { id: "b", kind: "url_contains" },
    ]).ok).toBe(false);
    expect(checkAssertionStrength([
      { id: "a", kind: "element_visible" }, { id: "b", kind: "business_state" },
    ]).ok).toBe(true);
    expect(checkAssertionStrength([]).ok).toBe(false);
  });
});
