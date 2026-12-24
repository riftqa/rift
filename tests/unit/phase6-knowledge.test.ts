import { describe, expect, it } from "vitest";
import type {
  Capability, Recipe, Scenario,
} from "../../packages/contracts/src/index.js";
import {
  KnowledgeRegistry, type KnowledgeAssets,
} from "../../packages/knowledge/src/index.js";

function capability(id: string, extra: Partial<Capability> = {}): Capability {
  return {
    id, name: id, purpose: `Purpose of ${id}`,
    preconditions: [], postconditions: [], ...extra,
  };
}
function recipe(
  id: string, capabilityId: string,
  extra: Partial<Recipe> = {},
): Recipe {
  return {
    id, capabilityId, platform: "web", adapter: "web.agent-browser",
    version: "1.0.0", lifecycle: "STABLE", health: "HEALTHY",
    steps: [{
      step_key: capabilityId,
      scope: { app: "shop", page: "checkout", container: "summary" },
      semantic: { role: "button", accessible_name: "Submit", purpose: "Submit the order" },
      locator_candidates: [{ strategy: "role_name", role: "button", name: "Submit" }],
      assertions: [{ kind: "business_state", contract: "order.created" }],
    }],
    ...extra,
  };
}
function scenario(
  id: string, capabilities: string[], extra: Partial<Scenario> = {},
): Scenario {
  return { id, name: id, capabilities, assertions: ["order.created"], ...extra };
}

/** Evidence run index: PASSED run whose steps passed for the given recipes. */
function passedRun(runId: string, createdAt: string, recipeIds: string[]) {
  return {
    file: `evidence/${runId}.json`,
    data: {
      runId, scenarioId: "checkout.happy_path", status: "PASSED", createdAt,
      steps: recipeIds.map((recipeId) => ({
        step_key: recipeId, status: "PASSED", durationMs: 1, recipeId,
      })),
      evidence: [],
    },
  };
}

function assets(overrides: Partial<KnowledgeAssets> = {}): KnowledgeAssets {
  return {
    capabilities: [
      { file: "capabilities/identity.login.yaml", data: capability("identity.login", {
        implementations: [{ recipeId: "identity.login.web", platform: "web", adapter: "web.agent-browser" }],
      }) },
      { file: "capabilities/checkout.submit_order.yaml", data: capability("checkout.submit_order", {
        assertionContracts: ["order.created"],
        implementations: [{ recipeId: "checkout.submit_order.web", platform: "web", adapter: "web.agent-browser" }],
      }) },
    ],
    recipes: [
      { file: "recipes/identity.login.web.yaml", data: recipe("identity.login.web", "identity.login") },
      { file: "recipes/checkout.submit_order.web.yaml", data: recipe("checkout.submit_order.web", "checkout.submit_order") },
    ],
    scenarios: [
      { file: "scenarios/checkout.happy_path.yaml", data: scenario(
        "checkout.happy_path", ["identity.login", "checkout.submit_order"],
        { setup: ["order.seed"] }) },
      { file: "scenarios/account.view_orders.yaml", data: scenario(
        "account.view_orders", ["identity.login"]) },
    ],
    assertions: [{
      file: "assertions/order.created.yaml",
      data: {
        id: "order.created", kind: "business_state", description: "Order exists",
        expected: { entity: "order" }, evidence: { required: ["order_id"] },
        failure_policy: { on_missing_evidence: "fail" },
      },
    }],
    candidates: [],
    domain: [{
      file: "domain/checkout-rules.md", id: "domain.checkout-rules",
      title: "Checkout rules", text: "# Checkout rules\nSubmit creates an order.",
    }],
    evidence: [],
    ...overrides,
  };
}

describe("impactFiles: file-level impact selection (Phase 6, RFC §5.5)", () => {
  it("a recipe file change selects the scenarios reusing that recipe", () => {
    const registry = new KnowledgeRegistry(assets());
    const result = registry.impactFiles([
      "./recipes/checkout.submit_order.web.yaml",
    ]);
    expect(result.changedFiles).toEqual(["recipes/checkout.submit_order.web.yaml"]);
    expect(result.mapped).toEqual([{
      file: "recipes/checkout.submit_order.web.yaml", kind: "recipe",
      id: "checkout.submit_order.web", scenarios: ["checkout.happy_path"],
    }]);
    expect(result.selectedScenarios).toEqual(["checkout.happy_path"]);
    expect(result.scenarios).toEqual(result.selectedScenarios);
    expect(result.recipes).toEqual(["checkout.submit_order.web"]);
    expect(result.capabilities).toEqual(["checkout.submit_order"]);
    expect(result.assertions).toEqual(["order.created"]);
    expect(result.unmappedFiles).toEqual([]);
  });

  it("a capability file change selects every scenario using the capability", () => {
    const result = new KnowledgeRegistry(assets())
      .impactFiles(["capabilities/identity.login.yaml"]);
    expect(result.selectedScenarios)
      .toEqual(["account.view_orders", "checkout.happy_path"]);
  });

  it("rift.yaml is a config change selecting all scenarios", () => {
    const result = new KnowledgeRegistry(assets()).impactFiles(["rift.yaml"]);
    expect(result.mapped).toEqual([{
      file: "rift.yaml", kind: "config", id: "rift.yaml",
      scenarios: ["account.view_orders", "checkout.happy_path"],
    }]);
    expect(result.selectedScenarios)
      .toEqual(["account.view_orders", "checkout.happy_path"]);
    expect(result.unmappedFiles).toEqual([]);
  });

  it("generated plans map back to their scenario (with or without platform)", () => {
    const result = new KnowledgeRegistry(assets()).impactFiles([
      "generated/checkout.happy_path.web.plan.json",
      "generated/account.view_orders.k6.js",
    ]);
    expect(result.mapped).toEqual([
      {
        file: "generated/account.view_orders.k6.js", kind: "generated",
        id: "account.view_orders", scenarios: ["account.view_orders"],
      },
      {
        file: "generated/checkout.happy_path.web.plan.json", kind: "generated",
        id: "checkout.happy_path", scenarios: ["checkout.happy_path"],
      },
    ]);
    expect(result.selectedScenarios)
      .toEqual(["account.view_orders", "checkout.happy_path"]);
    expect(result.unmappedFiles).toEqual([]);
  });

  it("fixtures map via scenario setup references; domain/index select nothing", () => {
    const result = new KnowledgeRegistry(assets()).impactFiles([
      "fixtures/order.seed.yaml",
      "domain/checkout-rules.md",
      "knowledge/index.json",
    ]);
    expect(result.mapped).toEqual([
      { file: "domain/checkout-rules.md", kind: "domain", id: "domain.checkout-rules", scenarios: [] },
      { file: "fixtures/order.seed.yaml", kind: "fixture", id: "order.seed", scenarios: ["checkout.happy_path"] },
      { file: "knowledge/index.json", kind: "index", id: "knowledge/index.json", scenarios: [] },
    ]);
    expect(result.selectedScenarios).toEqual(["checkout.happy_path"]);
    expect(result.unmappedFiles).toEqual([]);
  });

  it("unmapped files are reported, never silently dropped", () => {
    const result = new KnowledgeRegistry(assets()).impactFiles([
      "src/app.ts", "generated/unknown.scenario.plan.json",
      "recipes/identity.login.web.yaml", "src/app.ts",
    ]);
    expect(result.unmappedFiles)
      .toEqual(["generated/unknown.scenario.plan.json", "src/app.ts"]);
    expect(result.selectedScenarios)
      .toEqual(["account.view_orders", "checkout.happy_path"]);
  });
});

describe("healthReport: health governance (Phase 6, RFC §9.3)", () => {
  const now = new Date("2026-12-20T00:00:00Z");

  function healthAssets(): KnowledgeAssets {
    return assets({
      recipes: [
        // Last (only) success 30d ago: aging double condition holds.
        { file: "recipes/identity.login.web.yaml", data: recipe("identity.login.web", "identity.login") },
        // Old success but also a recent one: NOT aging (§9.3).
        { file: "recipes/checkout.submit_order.web.yaml", data: recipe("checkout.submit_order.web", "checkout.submit_order") },
        // No success ever: stale candidate, not aging.
        { file: "recipes/report.export.web.yaml", data: recipe("report.export.web", "report.export") },
        { file: "recipes/search.query.web.yaml", data: recipe("search.query.web", "search.query", { health: "SUSPECT" }) },
        { file: "recipes/payment.pay.web.yaml", data: recipe("payment.pay.web", "payment.pay", { health: "BROKEN" }) },
        { file: "recipes/draft.new.web.yaml", data: recipe("draft.new.web", "draft.new", { lifecycle: "UNVERIFIED", health: undefined }) },
        // RETIRED + BROKEN: listed with reason, excluded from queues/distribution.
        { file: "recipes/legacy.old.web.yaml", data: recipe("legacy.old.web", "legacy.old", {
          lifecycle: "RETIRED", health: "BROKEN",
          retirement: { retiredAt: "2026-11-01T00:00:00Z", reason: "replaced" },
        }) },
      ],
      evidence: [
        passedRun("run-old-login", "2026-11-20T00:00:00Z", ["identity.login.web"]),
        passedRun("run-old-checkout", "2026-11-20T00:00:00Z", ["checkout.submit_order.web"]),
        passedRun("run-recent", "2026-12-19T00:00:00Z",
          ["checkout.submit_order.web", "search.query.web", "payment.pay.web"]),
        // A FAILED run and a failed step never count as success.
        {
          file: "evidence/run-failed.json",
          data: {
            runId: "run-failed", status: "FAILED",
            createdAt: "2026-12-19T12:00:00Z",
            steps: [{ step_key: "x", status: "PASSED", recipeId: "identity.login.web" }],
            evidence: [],
          },
        },
      ],
    });
  }

  it("aging requires BOTH an old last success AND no success in the window", () => {
    const report = new KnowledgeRegistry(healthAssets()).healthReport({ now });
    expect(report.generatedAt).toBe("2026-12-20T00:00:00.000Z");
    expect(report.agingDays).toBe(14);

    const login = report.recipes.find((r) => r.id === "identity.login.web");
    expect(login).toMatchObject({
      lastSuccessAt: "2026-11-20T00:00:00.000Z",
      daysSinceLastSuccess: 30, successfulRunsInWindow: 0,
      aging: true, staleCandidate: false, health: "AGING",
    });
    expect(login?.reasons.join(" ")).toContain("aging");

    const checkout = report.recipes
      .find((r) => r.id === "checkout.submit_order.web");
    expect(checkout).toMatchObject({
      lastSuccessAt: "2026-12-19T00:00:00.000Z",
      daysSinceLastSuccess: 1, successfulRunsInWindow: 1,
      aging: false, staleCandidate: false, health: "HEALTHY",
    });
    expect(report.queues.aging).toEqual(["identity.login.web"]);
  });

  it("no success ever is a stale candidate (not aging); verifiedAt is the fallback", () => {
    const report = new KnowledgeRegistry(healthAssets()).healthReport({ now });
    const stale = report.recipes.find((r) => r.id === "report.export.web");
    expect(stale).toMatchObject({
      lastSuccessAt: null, daysSinceLastSuccess: null,
      successfulRunsInWindow: 0, aging: false, staleCandidate: true,
    });
    expect(report.queues.staleCandidates).toContain("report.export.web");

    const withVerifiedAt = new KnowledgeRegistry(assets({
      recipes: [{
        file: "recipes/identity.login.web.yaml",
        data: recipe("identity.login.web", "identity.login", {
          provenance: { verifiedAt: "2026-12-18T00:00:00Z" },
        }),
      }],
      evidence: [],
    })).healthReport({ now });
    expect(withVerifiedAt.recipes[0]).toMatchObject({
      lastSuccessAt: "2026-12-18T00:00:00.000Z",
      daysSinceLastSuccess: 2, aging: false, staleCandidate: false,
    });
  });

  it("suspect/broken/unverified queues; RETIRED excluded from queues and distribution", () => {
    const report = new KnowledgeRegistry(healthAssets()).healthReport({ now });
    expect(report.queues.suspect).toEqual(["search.query.web"]);
    expect(report.queues.broken).toEqual(["payment.pay.web"]);
    expect(report.queues.unverified).toEqual(["draft.new.web"]);

    const retired = report.recipes.find((r) => r.id === "legacy.old.web");
    expect(retired).toMatchObject({ lifecycle: "RETIRED", aging: false, staleCandidate: false });
    expect(retired?.reasons).toContain("retired");
    for (const queue of Object.values(report.queues)) {
      expect(queue).not.toContain("legacy.old.web");
    }
    // Distribution counts non-RETIRED effective health (aging -> AGING).
    expect(report.distribution)
      .toEqual({ HEALTHY: 3, AGING: 1, SUSPECT: 1, BROKEN: 1 });
    expect(report.lifecycleDistribution)
      .toEqual({ UNVERIFIED: 1, TESTED: 0, STABLE: 5, RETIRED: 1 });
  });

  it("coverage gaps come from platformCoverage", () => {
    const report = new KnowledgeRegistry(assets()).healthReport({ now });
    expect(report.coverageGaps).toEqual([
      { capabilityId: "checkout.submit_order", gapPlatforms: ["ios", "android", "api", "performance"] },
      { capabilityId: "identity.login", gapPlatforms: ["ios", "android", "api", "performance"] },
    ]);
  });
});
