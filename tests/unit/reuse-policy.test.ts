import { describe, expect, it } from "vitest";
import type {
  Capability, Health, Lifecycle, Recipe, Scenario,
} from "../../packages/contracts/src/index.js";
import {
  KnowledgeRegistry, evaluateReusePolicy,
} from "../../packages/knowledge/src/index.js";
import { validatePlanRecipeHealth } from "../../apps/cli/src/lib/remote-health.js";
import type { ExecutionPlan } from "../../packages/contracts/src/index.js";

function capability(id: string, extra: Partial<Capability> = {}): Capability {
  return { id, name: id, preconditions: [], postconditions: [], ...extra };
}
function recipe(
  lifecycle: Lifecycle, health?: Health, extra: Partial<Recipe> = {},
): Recipe {
  return {
    id: "identity.login.web", capabilityId: "identity.login",
    platform: "web", adapter: "web.agent-browser", version: "1.0.0",
    lifecycle, ...(health ? { health } : {}),
    steps: [{
      step_key: "identity.login",
      scope: { app: "shop" },
      semantic: { role: "button", accessible_name: "登录", purpose: "登录" },
      locator_candidates: [{ strategy: "role_name", role: "button", name: "登录" }],
      assertions: [],
    }],
    ...extra,
  };
}
const cap = capability("identity.login", {
  implementations: [{ recipeId: "identity.login.web", platform: "web", adapter: "web.agent-browser" }],
});
const scenario: Scenario = {
  id: "s.login", name: "s.login", capabilities: ["identity.login"], assertions: [],
};
function registry(r: Recipe, c: Capability = cap) {
  return new KnowledgeRegistry({
    capabilities: [{ file: "capabilities/identity.login.yaml", data: c }],
    recipes: [{ file: "recipes/identity.login.web.yaml", data: r }],
    scenarios: [{ file: "scenarios/s.yaml", data: scenario }],
    assertions: [],
  });
}

describe("RFC-0002 §3.6 reuse policy matrix", () => {
  const matrix: Array<[Lifecycle, Health, boolean]> = [
    ["STABLE", "HEALTHY", true], ["STABLE", "AGING", true],
    ["STABLE", "SUSPECT", false], ["STABLE", "BROKEN", false],
    ["TESTED", "HEALTHY", true], ["TESTED", "AGING", true],
    ["TESTED", "SUSPECT", false], ["TESTED", "BROKEN", false],
    ["UNVERIFIED", "HEALTHY", false], ["RETIRED", "HEALTHY", false],
  ];
  for (const [lifecycle, health, reused] of matrix) {
    it(`${lifecycle}+${health} -> ${reused ? "reused" : "rejected"} with provenance`, () => {
      const result = registry(recipe(lifecycle, health)).resolveScenario("s.login");
      expect(result.resolved.length).toBe(reused ? 1 : 0);
      expect(result.reuseDecisions).toHaveLength(1);
      expect(result.reuseDecisions[0]?.decision).toBe(reused ? "reused" : "rejected");
      expect(result.reuseDecisions[0]?.lifecycle).toBe(lifecycle);
      expect(result.reuseDecisions[0]?.health).toBe(health);
      if (!reused) expect(result.gaps).toHaveLength(1);
    });
  }

  it("TESTED+AGING annotates both reminders; allowTested=false rejects", () => {
    const r = recipe("TESTED", "AGING");
    const ok = evaluateReusePolicy(r, cap, "web");
    expect(ok.decision.reason).toContain("aging reminder");
    expect(ok.decision.reason).toContain("TESTED");
    const denied = registry(r).resolveScenario("s.login", "web", { allowTested: false });
    expect(denied.gaps[0]?.reason).toBe("tested_not_allowed");
  });

  it("platform, version, assertion-contract and precondition checks", () => {
    expect(evaluateReusePolicy(recipe("STABLE", "HEALTHY"), cap, "ios").gapReason)
      .toBe("platform_mismatch");
    expect(evaluateReusePolicy(recipe("STABLE", "HEALTHY"), cap, "web", {
      expectedRecipeVersions: { "identity.login": "2.0.0" },
    }).gapReason).toBe("version_mismatch");
    const withContract = capability("identity.login", {
      assertionContracts: ["missing.contract"],
    });
    expect(evaluateReusePolicy(
      recipe("STABLE", "HEALTHY"), withContract, "web", {}, () => false,
    ).gapReason).toBe("invalid_assertion_contract");
    const withPre = capability("identity.login", { preconditions: ["user exists"] });
    expect(evaluateReusePolicy(recipe("STABLE", "HEALTHY"), withPre, "web", {
      satisfiedPreconditions: [],
    }).gapReason).toBe("precondition_unmet");
    expect(evaluateReusePolicy(recipe("STABLE", "HEALTHY"), withPre, "web", {
      satisfiedPreconditions: ["user exists"],
    }).gapReason).toBeUndefined();
  });

  it("fails closed for assertion contracts without an existence checker", () => {
    const withContract = capability("identity.login", {
      assertionContracts: ["missing.contract"],
    });
    const result = evaluateReusePolicy(
      recipe("STABLE", "HEALTHY"), withContract, "web");
    expect(result.gapReason).toBe("invalid_assertion_contract");
    expect(result.decision.checks?.assertion_contracts).toBe("incompatible");
  });

  it("rejects a recipe that belongs to a different capability", () => {
    const mismatched = recipe("STABLE", "HEALTHY", {
      capabilityId: "checkout.submit_order",
    });
    const result = evaluateReusePolicy(mismatched, cap, "web");
    expect(result.gapReason).toBe("recipe_capability_mismatch");
    expect(result.decision.checks?.capability).toBe("incompatible");

    const registryResult = registry(mismatched).resolveScenario("s.login");
    expect(registryResult.gaps[0]?.reason).toBe("recipe_capability_mismatch");
    expect(registryResult.resolved).toHaveLength(0);
  });

  it("honest unchecked notes for environment/version/preconditions", () => {
    const result = evaluateReusePolicy(
      recipe("STABLE", undefined),
      capability("identity.login", { preconditions: ["user exists"] }),
      "web", { environment: "staging" });
    expect(result.decision.decision).toBe("reused");
    expect(result.decision.reason).toContain("unchecked");
    expect(result.decision.reason).toContain("health undeclared");
  });
});

describe("remote runner stale-plan health recheck", () => {
  const plan = {
    scenarioId: "s.login", platform: "web", capabilities: ["identity.login"],
    assertions: [], requiredCapabilities: [],
    steps: [{
      index: 0, step_key: "identity.login", capabilityId: "identity.login",
      recipeId: "identity.login.web", recipeVersion: "1.0.0",
      platform: "web", adapter: "web.agent-browser",
      scope: { app: "shop" },
      semantic: { role: "button", purpose: "登录" },
      locator_candidates: [], action: { kind: "click" },
      assertions: [], dependsOn: [],
    }],
    provenance: {
      scenario_hash: "x", compiler_version: "x", adapter_version: "x",
      environment_profile_hash: "x", generated_at: "t",
      recipe_versions: [{ id: "identity.login.web", version: "1.0.0" }],
    },
  } as unknown as ExecutionPlan;

  it("accepts healthy current recipe, rejects SUSPECT/BROKEN/unknown/stale", () => {
    const wrap = (r: Recipe) => [{ data: r }];
    expect(validatePlanRecipeHealth(plan, wrap(recipe("STABLE", "HEALTHY"))).ok).toBe(true);
    expect(validatePlanRecipeHealth(plan, wrap(recipe("STABLE", "AGING"))).ok).toBe(true);
    for (const health of ["SUSPECT", "BROKEN"] as const) {
      const result = validatePlanRecipeHealth(plan, wrap(recipe("STABLE", health)));
      expect(result.ok).toBe(false);
      expect(result.problems[0]).toContain(health);
    }
    expect(validatePlanRecipeHealth(plan, []).ok).toBe(false);
    expect(validatePlanRecipeHealth(
      plan, wrap(recipe("STABLE", "HEALTHY", { version: "2.0.0" }))).ok).toBe(false);
    expect(validatePlanRecipeHealth(
      plan, wrap(recipe("RETIRED", "HEALTHY"))).ok).toBe(false);
    const noProvenance = { ...plan, provenance: { ...plan.provenance, recipe_versions: [] } };
    expect(validatePlanRecipeHealth(noProvenance, wrap(recipe("STABLE", "HEALTHY"))).ok).toBe(false);
  });
});
