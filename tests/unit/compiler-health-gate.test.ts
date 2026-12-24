import { describe, expect, it } from "vitest";
import type {
  AssertionContract, Capability, Health, Lifecycle, Recipe, Scenario,
} from "../../packages/contracts/src/index.js";
import { compileScenario } from "../../packages/compiler/src/index.js";
import {
  KnowledgeRegistry, type KnowledgeAssets,
} from "../../packages/knowledge/src/index.js";

/**
 * PR #8 review P1: the reuse-policy health gate must hold end to end.
 * KnowledgeRegistry.resolve refusing SUSPECT/BROKEN is not enough if
 * compileScenario() still lets the same recipe into an Execution Plan.
 * Both selection paths (explicit implementations, auto-select) and the
 * direct compiler API are covered; resolve/compile must agree.
 */

function makeRecipe(lifecycle: Lifecycle, health?: Health): Recipe {
  return {
    id: "checkout.submit_order.web", capabilityId: "checkout.submit_order",
    platform: "web", adapter: "web.agent-browser", version: "1.0.0",
    lifecycle, ...(health ? { health } : {}),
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
function capability(explicit: boolean): Capability {
  return {
    id: "checkout.submit_order", name: "Submit order",
    preconditions: [], postconditions: [],
    ...(explicit ? {
      implementations: [{
        recipeId: "checkout.submit_order.web", platform: "web" as const,
        adapter: "web.agent-browser",
      }],
    } : {}),
  };
}
function compile(lifecycle: Lifecycle, health: Health | undefined, explicit: boolean) {
  return compileScenario({
    scenario,
    capabilities: { "checkout.submit_order": capability(explicit) },
    recipes: [makeRecipe(lifecycle, health)],
    generatedAt: "2026-12-19T00:00:00Z",
  });
}

const MATRIX: Array<[Lifecycle, Health, boolean]> = [
  ["STABLE", "HEALTHY", true],
  ["TESTED", "HEALTHY", true],
  ["STABLE", "AGING", true],
  ["TESTED", "AGING", true],
  ["STABLE", "SUSPECT", false],
  ["TESTED", "SUSPECT", false],
  ["STABLE", "BROKEN", false],
  ["TESTED", "BROKEN", false],
];

describe("compiler health gate (PR #8 P1)", () => {
  for (const explicit of [true, false]) {
    const path = explicit ? "explicit implementations" : "auto-select";
    for (const [lifecycle, health, allowed] of MATRIX) {
      it(`${path}: ${lifecycle}+${health} ${allowed ? "compiles" : "is rejected"}`, () => {
        if (allowed) {
          expect(compile(lifecycle, health, explicit).steps).toHaveLength(1);
        } else {
          expect(() => compile(lifecycle, health, explicit)).toThrow(
            new RegExp(`checkout\\.submit_order\\.web.*${lifecycle}.*health ${health}`));
        }
      });
    }
  }

  it("missing health is HEALTHY by documented compat policy", () => {
    expect(compile("STABLE", undefined, true).steps).toHaveLength(1);
    expect(compile("STABLE", undefined, false).steps).toHaveLength(1);
  });

  it("verify exemption still compiles the candidate's own SUSPECT recipe", () => {
    const plan = compileScenario({
      scenario,
      capabilities: { "checkout.submit_order": capability(true) },
      recipes: [makeRecipe("UNVERIFIED", "SUSPECT")],
      lifecycleExemptRecipeIds: ["checkout.submit_order.web"],
      generatedAt: "2026-12-19T00:00:00Z",
    });
    expect(plan.steps).toHaveLength(1);
  });

  it("resolve and compile agree on the same recipe's health verdict", () => {
    const assertion: AssertionContract = {
      id: "order.created", kind: "business_state", description: "Order exists",
      expected: { entity: "order" }, evidence: { required: ["order_id"] },
      failure_policy: { on_missing_evidence: "fail" },
    };
    for (const [lifecycle, health, allowed] of MATRIX) {
      for (const explicit of [true, false]) {
        const assets: KnowledgeAssets = {
          capabilities: [{ file: "c.yaml", data: capability(explicit) }],
          recipes: [{ file: "r.yaml", data: makeRecipe(lifecycle, health) }],
          scenarios: [{ file: "s.yaml", data: scenario }],
          assertions: [{ file: "a.yaml", data: assertion }],
          candidates: [], domain: [], evidence: [],
        };
        const resolved = new KnowledgeRegistry(assets)
          .resolveScenario("checkout.happy_path");
        const resolveOk = resolved.gaps.length === 0;
        let compileOk = true;
        try { compile(lifecycle, health, explicit); } catch { compileOk = false; }
        expect(resolveOk, `${lifecycle}+${health} explicit=${explicit}`)
          .toBe(allowed);
        expect(compileOk, `${lifecycle}+${health} explicit=${explicit}`)
          .toBe(resolveOk);
      }
    }
  });
});
