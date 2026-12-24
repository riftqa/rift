import { describe, expect, it } from "vitest";
import type {
  Capability, Recipe, Scenario, SemanticStep,
} from "../../packages/contracts/src/index.js";
import {
  checkAssertionStrength, evaluateAssertion, STRONG_ASSERTION_KINDS,
} from "../../packages/assertion/src/index.js";
import { compileScenario } from "../../packages/compiler/src/index.js";
import {
  isCssSelector, scopedNativeSelector,
} from "../../packages/runner-web/src/index.js";
import { validate } from "../../packages/schema/src/index.js";

const base = {
  evidence: { required: [] as string[] },
  failure_policy: { on_missing_evidence: "fail" as const },
};

describe("hardening P0-2: G6 whitelist", () => {
  it("step_visible-only fails G6 (weak)", () => {
    const r = checkAssertionStrength([{ id: "a", kind: "step_visible" }]);
    expect(r.ok).toBe(false);
    expect(r.weakOnly).toBe(true);
    expect(r.weakIds).toEqual(["a"]);
    expect(r.strongIds).toEqual([]);
  });
  it("unknown kinds are not strong and are reported", () => {
    for (const kind of ["totally_made_up", "metric_threshold", "businessstate"]) {
      const r = checkAssertionStrength([{ id: "a", kind }]);
      expect(r.ok, kind).toBe(false);
      expect(r.unknownIds, kind).toEqual(["a"]);
      expect(r.strongIds, kind).toEqual([]);
    }
  });
  it("strong + weak passes; every strong kind passes alone; empty fails", () => {
    expect(checkAssertionStrength([
      { id: "a", kind: "step_visible" }, { id: "b", kind: "business_state" },
    ]).ok).toBe(true);
    for (const kind of STRONG_ASSERTION_KINDS) {
      expect(checkAssertionStrength([{ id: "a", kind }]).ok, kind).toBe(true);
    }
    expect(checkAssertionStrength([]).ok).toBe(false);
    // Unknown alongside strong: ok, but the unknown is still reported.
    const mixed = checkAssertionStrength([
      { id: "a", kind: "nope" }, { id: "b", kind: "text_equals" },
    ]);
    expect(mixed.ok).toBe(true);
    expect(mixed.unknownIds).toEqual(["a"]);
  });
});

describe("hardening P0-2: business/api/data state runtime", () => {
  it("empty-evidence business_state fails (empty contract cannot pass)", () => {
    const r = evaluateAssertion(
      { id: "a", kind: "business_state", expected: {}, ...base }, { fields: {} });
    expect(r.status).toBe("FAILED");
    // entity without state/fields/required is equally empty.
    expect(evaluateAssertion(
      { id: "a", kind: "business_state", expected: { entity: "order" }, ...base },
      { fields: { order_id: "ORD-1" } }).status).toBe("FAILED");
  });
  it("entity+state requires <entity>_status present and equal", () => {
    const contract = {
      id: "order.created", kind: "business_state",
      expected: { entity: "order", state: "待支付" },
      evidence: { required: ["order_id"] },
      failure_policy: { on_missing_evidence: "fail" as const },
    };
    const missing = evaluateAssertion(contract, { fields: { order_id: "ORD-1" } });
    expect(missing.status).toBe("FAILED");
    expect(missing.missingEvidence).toEqual(["order_status"]);
    expect(evaluateAssertion(contract, {
      fields: { order_id: "ORD-1", order_status: "" },
    }).status).toBe("FAILED");
    expect(evaluateAssertion(contract, {
      fields: { order_id: "ORD-1", order_status: "已取消" },
    }).status).toBe("FAILED");
    expect(evaluateAssertion(contract, {
      fields: { order_id: "ORD-1", order_status: "待支付" },
    }).status).toBe("PASSED");
  });
  it("fields do not suppress the entity+state check; inconsistency fails", () => {
    const contract = {
      id: "order.created", kind: "api_state",
      expected: {
        entity: "order", state: "待支付", fields: { order_id: "ORD-1" },
      },
      evidence: { required: ["order_id"] },
      failure_policy: { on_missing_evidence: "fail" as const },
    };
    // fields satisfied but status evidence absent -> fail.
    const missing = evaluateAssertion(contract, { fields: { order_id: "ORD-1" } });
    expect(missing.status).toBe("FAILED");
    expect(missing.missingEvidence).toEqual(["order_status"]);
    expect(evaluateAssertion(contract, {
      fields: { order_id: "ORD-1", order_status: "待支付" },
    }).status).toBe("PASSED");
    // fields declaring the status key must agree with state.
    const inconsistent = {
      ...contract,
      expected: {
        entity: "order", state: "待支付",
        fields: { order_status: "已取消" },
      },
    };
    expect(evaluateAssertion(inconsistent, {
      fields: { order_id: "ORD-1", order_status: "已取消" },
    }).status).toBe("FAILED");
    const consistent = {
      ...contract,
      expected: {
        entity: "order", state: "待支付",
        fields: { order_status: "待支付" },
      },
    };
    expect(evaluateAssertion(consistent, {
      fields: { order_id: "ORD-1", order_status: "待支付" },
    }).status).toBe("PASSED");
  });
  it("data_state follows the same rule; required-evidence-only still works", () => {
    expect(evaluateAssertion({
      id: "a", kind: "data_state",
      expected: { entity: "cart", state: "ready" },
      evidence: { required: ["cart_status"] },
      failure_policy: { on_missing_evidence: "fail" as const },
    }, { fields: {} }).status).toBe("FAILED");
    const requiredOnly = {
      id: "a", kind: "business_state", expected: { entity: "session" },
      evidence: { required: ["session_user_id"] },
      failure_policy: { on_missing_evidence: "fail" as const },
    };
    expect(evaluateAssertion(requiredOnly,
      { fields: { session_user_id: "demo-user" } }).status).toBe("PASSED");
    expect(evaluateAssertion(requiredOnly, { fields: {} }).status).toBe("FAILED");
  });
});

describe("hardening P0-2: assertion schema", () => {
  const contract = (kind: string, required: string[]) => ({
    id: "order.created", kind, expected: { entity: "order" },
    evidence: { required },
    failure_policy: { on_missing_evidence: "fail" },
  });
  it("business/api/data state require evidence.required minItems 1", () => {
    for (const kind of ["business_state", "api_state", "data_state"]) {
      expect(validate("assertion", contract(kind, [])).valid, kind).toBe(false);
      expect(validate("assertion", contract(kind, ["order_id"])).valid, kind)
        .toBe(true);
    }
  });
  it("step_visible stays in the enum (weak, not schema-invalid)", () => {
    expect(validate("assertion", contract("step_visible", [])).valid).toBe(true);
    expect(validate("assertion", contract("made_up_kind", ["x"])).valid).toBe(false);
  });
});

const capability: Capability = {
  id: "checkout.submit_order", name: "Submit order",
  preconditions: [], postconditions: [],
  implementations: [{
    recipeId: "checkout.submit_order.web", platform: "web",
    adapter: "web.agent-browser",
  }],
};
const scenario: Scenario = {
  id: "checkout.happy_path", name: "Checkout",
  capabilities: ["checkout.submit_order"], assertions: ["order.created"],
};
function step(partial: Partial<SemanticStep> & { step_key: string }): SemanticStep {
  return {
    scope: { app: "shop-web", container: "order-summary" },
    semantic: { role: "button", accessible_name: "提交订单", purpose: "Submit" },
    locator_candidates: [{
      strategy: "role_name", role: "button", name: "提交订单", exact: true,
    }],
    assertions: [{ kind: "business_state", contract: "order.created" }],
    ...partial,
  };
}
function compile(steps: SemanticStep[]) {
  const recipe: Recipe = {
    id: "checkout.submit_order.web", capabilityId: "checkout.submit_order",
    platform: "web", adapter: "web.agent-browser", version: "1.0.0",
    lifecycle: "STABLE", steps,
  };
  return compileScenario({
    scenario, capabilities: { "checkout.submit_order": capability },
    recipes: [recipe], generatedAt: "2026-12-19T00:00:00Z",
  });
}

describe("hardening P1-2: no implicit action inference", () => {
  it("executable step without action is a compile error naming recipe/step", () => {
    expect(() => compile([step({ step_key: "checkout.submit_order" })]))
      .toThrow(/recipe "checkout\.submit_order\.web" step "checkout\.submit_order" has no explicit action/);
    // A heading (previously inferred wait_visible) is equally rejected.
    expect(() => compile([step({
      step_key: "checkout.heading",
      semantic: { role: "heading", accessible_name: "确认订单", purpose: "see" },
    })])).toThrow(/no explicit action/);
  });
  it("draft / executable:false steps are skipped and plan re-indexes", () => {
    const plan = compile([
      step({ step_key: "checkout.draft_note", draft: true }),
      step({ step_key: "checkout.submit_order", action: { kind: "click" } }),
      step({ step_key: "checkout.later", executable: false }),
      step({ step_key: "checkout.confirm", action: { kind: "wait_visible" } }),
    ]);
    expect(plan.steps.map((s) => s.step_key))
      .toEqual(["checkout.submit_order", "checkout.confirm"]);
    expect(plan.steps.map((s) => [s.index, s.dependsOn]))
      .toEqual([[0, []], [1, [0]]]);
  });
  it("a recipe with only draft steps is a compile error, not an empty plan", () => {
    expect(() => compile([step({ step_key: "checkout.only", draft: true })]))
      .toThrow(/contributes no executable steps/);
  });
  it("recipe/candidate schemas accept draft/executable booleans only", () => {
    const recipe = {
      id: "identity.login.web", capabilityId: "identity.login",
      platform: "web", adapter: "web.agent-browser", version: "0.1.0",
      lifecycle: "UNVERIFIED",
      steps: [{
        step_key: "identity.submit_login", draft: true, executable: false,
        scope: { app: "example-web" },
        semantic: { role: "button", purpose: "Submit" },
        locator_candidates: [{ strategy: "test_id", value: "login-submit" }],
        assertions: [{ kind: "step_visible" }],
      }],
    };
    expect(validate("recipe", recipe).valid).toBe(true);
    const bad = structuredClone(recipe) as { steps: Array<{ draft: unknown }> };
    if (bad.steps[0]) bad.steps[0].draft = "yes";
    expect(validate("recipe", bad).valid).toBe(false);
    const candidate = {
      id: "cand-1", scenario: "checkout.happy_path",
      recipe: { steps: [{ step_key: "x.y", draft: true }] },
    };
    expect(validate("candidate", candidate).valid).toBe(true);
    const badCandidate = structuredClone(candidate) as {
      recipe: { steps: Array<{ draft: unknown }> };
    };
    if (badCandidate.recipe.steps[0]) badCandidate.recipe.steps[0].draft = "yes";
    expect(validate("candidate", badCandidate).valid).toBe(false);
  });
});

describe("hardening P0-1: scoped adapter_native selector composition", () => {
  it("composes a container-descendant selector for CSS values", () => {
    expect(scopedNativeSelector('[data-testid="dup-submit"]', "login-form"))
      .toBe('[data-testid="login-form"] [data-testid="dup-submit"]');
    expect(scopedNativeSelector("button.submit", "login-form"))
      .toBe('[data-testid="login-form"] button.submit');
    expect(scopedNativeSelector("button.submit")).toBe("button.submit");
  });
  it("non-CSS native values cannot honor scope and throw explicitly", () => {
    for (const value of [
      "text=Submit", "role=button", "//button[1]", "@e3",
      "button.a, button.b",
    ]) {
      expect(isCssSelector(value), value).toBe(false);
      expect(() => scopedNativeSelector(value, "login-form"), value)
        .toThrow(/cannot honor scope\.container/);
      // Unscoped use is unchanged.
      expect(scopedNativeSelector(value)).toBe(value);
    }
  });
});
