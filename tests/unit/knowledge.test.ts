import { describe, expect, it } from "vitest";
import type {
  AssertionContract, Candidate, Capability, NegativeKnowledge, Recipe,
  Scenario,
} from "../../packages/contracts/src/index.js";
import {
  KnowledgeRegistry, semanticScore, tokenize, type KnowledgeAssets,
} from "../../packages/knowledge/src/index.js";

function capability(id: string, extra: Partial<Capability> = {}): Capability {
  return {
    id, name: id, purpose: `Purpose of ${id}`,
    preconditions: [], postconditions: [], ...extra,
  };
}
function recipe(
  id: string, capabilityId: string,
  lifecycle: Recipe["lifecycle"] = "STABLE",
  extra: Partial<Recipe> = {},
): Recipe {
  return {
    id, capabilityId, platform: "web", adapter: "web.agent-browser",
    version: "1.0.0", lifecycle, health: "HEALTHY",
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
function scenario(id: string, capabilities: string[]): Scenario {
  return { id, name: id, capabilities, assertions: ["order.created"] };
}
const assertion: AssertionContract = {
  id: "order.created", kind: "business_state", description: "Order exists",
  expected: { entity: "order" }, evidence: { required: ["order_id"] },
  failure_policy: { on_missing_evidence: "fail" },
};
function assets(overrides: Partial<KnowledgeAssets> = {}): KnowledgeAssets {
  return {
    capabilities: [
      { file: "capabilities/identity.login.yaml", data: capability("identity.login", {
        name: "User login", purpose: "Authenticate a test user",
        tags: ["authentication"],
        implementations: [{ recipeId: "identity.login.web", platform: "web", adapter: "web.agent-browser" }],
      }) },
      { file: "capabilities/checkout.submit_order.yaml", data: capability("checkout.submit_order", {
        name: "Submit order", purpose: "Submit the current order",
        tags: ["checkout"],
        assertionContracts: ["order.created"],
        implementations: [{ recipeId: "checkout.submit_order.web", platform: "web", adapter: "web.agent-browser" }],
      }) },
    ],
    recipes: [
      { file: "recipes/identity.login.web.yaml", data: recipe("identity.login.web", "identity.login") },
      { file: "recipes/checkout.submit_order.web.yaml", data: recipe("checkout.submit_order.web", "checkout.submit_order") },
    ],
    scenarios: [
      { file: "scenarios/checkout.happy_path.yaml", data: scenario("checkout.happy_path", ["identity.login", "checkout.submit_order"]) },
      { file: "scenarios/account.view_orders.yaml", data: scenario("account.view_orders", ["identity.login"]) },
    ],
    assertions: [{ file: "assertions/order.created.yaml", data: assertion }],
    candidates: [],
    domain: [{
      file: "domain/checkout-rules.md", id: "domain.checkout-rules",
      title: "Checkout rules", text: "# Checkout rules\nSubmit creates an order.",
    }],
    evidence: [{
      file: "evidence/run-1.json",
      data: {
        runId: "run-1", scenarioId: "checkout.happy_path", status: "PASSED",
        createdAt: "2026-12-19T00:00:00Z", llmCalls: 0,
        evidence: [{ id: "run-1:screenshot:a.png", kind: "screenshot", uri: ".rift/runs/run-1/a.png", sha256: "abc" }],
      },
    }],
    ...overrides,
  };
}

describe("knowledge registry indexing (Phase 2)", () => {
  it("indexes all kinds into deterministic L0 entries", () => {
    const registry = new KnowledgeRegistry(assets());
    const entries = registry.entries();
    expect(entries.map((e) => `${e.kind}:${e.id}`)).toEqual([
      "capability:checkout.submit_order", "capability:identity.login",
      "recipe:checkout.submit_order.web", "recipe:identity.login.web",
      "scenario:account.view_orders", "scenario:checkout.happy_path",
      "assertion:order.created", "domain:domain.checkout-rules",
    ]);
    const recipeEntry = entries.find((e) => e.id === "identity.login.web");
    expect(recipeEntry).toMatchObject({
      kind: "recipe", lifecycle: "STABLE", health: "HEALTHY",
      capabilityId: "identity.login", platform: "web",
      scope: ["shop/checkout/summary"], file: "recipes/identity.login.web.yaml",
    });
    // Index is deterministic: rebuilding yields identical JSON, no timestamps.
    const a = JSON.stringify(registry.toIndex());
    const b = JSON.stringify(new KnowledgeRegistry(assets()).toIndex());
    expect(a).toBe(b);
    expect(a).not.toContain("generated_at");
    expect(registry.toIndex().counts).toMatchObject({ capability: 2, recipe: 2 });
  });

  it("capability and recipe registry views carry reuse counts", () => {
    const registry = new KnowledgeRegistry(assets());
    const login = registry.capabilityRegistry()
      .find((c) => c.id === "identity.login");
    expect(login?.recipes).toEqual([expect.objectContaining({
      id: "identity.login.web", platform: "web", reuseCount: 2,
    })]);
    expect(login?.usedByScenarios).toEqual(
      ["account.view_orders", "checkout.happy_path"]);
    const recipes = registry.recipeRegistry();
    expect(recipes.find((r) => r.id === "identity.login.web")?.reuseCount).toBe(2);
    expect(recipes.find((r) => r.id === "checkout.submit_order.web")?.reuseCount).toBe(1);
  });
});

describe("L0-L3 progressive retrieval", () => {
  it("exact ID and exact tag rank before semantic matches", () => {
    const registry = new KnowledgeRegistry(assets());
    const byId = registry.search("identity.login");
    expect(byId[0]).toMatchObject({ id: "identity.login", match: "exact-id" });
    expect(byId[1]).toMatchObject({ id: "identity.login.web", match: "capability" });
    const byTag = registry.search("checkout");
    expect(byTag[0]).toMatchObject({ id: "checkout.submit_order", match: "exact-tag" });
    expect(byTag.some((r) => r.match === "semantic")).toBe(true);
    expect(byTag.findIndex((r) => r.match === "semantic"))
      .toBeGreaterThan(byTag.findIndex((r) => r.match === "exact-tag"));
  });

  it("scope and kind/tag filters narrow the pool before ranking", () => {
    const registry = new KnowledgeRegistry(assets());
    expect(registry.list({ scope: "summary" }).map((e) => e.id).sort())
      .toEqual(["checkout.submit_order.web", "identity.login.web"]);
    expect(registry.list({ scope: "shop/checkout" })).toHaveLength(2);
    expect(registry.list({ scope: "login" })).toHaveLength(0);
    expect(registry.list({ kind: "scenario" })).toHaveLength(2);
    expect(registry.list({ tag: "authentication" }).map((e) => e.id))
      .toEqual(["identity.login"]);
    expect(registry.search("order", { kind: "assertion" })
      .map((e) => e.id)).toEqual(["order.created"]);
  });

  it("semantic similarity is token coverage, CJK-aware, no vector DB", () => {
    expect(tokenize("Submit 提交订单 now")).toContain("提");
    expect(semanticScore("submit order", "Submit the current order")).toBe(1);
    expect(semanticScore("submit payment", "Submit the current order")).toBe(0.5);
    expect(semanticScore("refund", "Submit the current order")).toBe(0);
    const registry = new KnowledgeRegistry(assets());
    const results = registry.search("authenticate user");
    expect(results[0]?.id).toBe("identity.login");
    expect(results[0]).toMatchObject({ match: "semantic" });
  });

  it("inspect levels L0-L3 grow progressively; L3 carries evidence history", () => {
    const registry = new KnowledgeRegistry(assets());
    const l0 = registry.inspect("checkout.submit_order.web", 0);
    expect(l0).toEqual({
      level: 0,
      entry: expect.objectContaining({ id: "checkout.submit_order.web", kind: "recipe" }),
    });
    const l1 = registry.inspect("checkout.submit_order.web", 1);
    expect(l1).toMatchObject({ level: 1, stepCount: 1, reuseCount: 1 });
    expect(l1.recipe).toBeUndefined();
    const l2 = registry.inspect("checkout.submit_order.web", 2) as {
      recipe: { steps: unknown[] }; assertionContracts: Array<{ id: string }>;
    };
    expect(l2.recipe.steps).toHaveLength(1);
    expect(l2.assertionContracts.map((c) => c.id)).toEqual(["order.created"]);
    const l3 = registry.inspect("checkout.happy_path", 3) as {
      asset: Scenario;
      history: { evidence: Array<{ runId: string }>; related: { recipes: string[] } };
    };
    expect(l3.asset.id).toBe("checkout.happy_path");
    expect(l3.history.evidence.map((e) => e.runId)).toEqual(["run-1"]);
    expect(l3.history.related.recipes).toContain("identity.login.web");
  });

  it("inspect refuses ambiguous ids without --kind", () => {
    const registry = new KnowledgeRegistry(assets({
      scenarios: [{
        file: "scenarios/identity.login.yaml",
        data: scenario("identity.login", ["identity.login"]),
      }],
    }));
    expect(() => registry.inspect("identity.login", 1)).toThrow(/ambiguous/);
    expect(registry.inspect("identity.login", 1, "capability"))
      .toMatchObject({ kind: "capability" });
    expect(() => registry.inspect("nope", 1)).toThrow(/not found/);
  });
});

describe("resolve, impact, dependency graph", () => {
  it("resolve reuses known steps and reports every gap kind explicitly", () => {
    const registry = new KnowledgeRegistry(assets({
      scenarios: [
        { file: "scenarios/a.yaml", data: scenario("a.ok", ["identity.login", "checkout.submit_order"]) },
        { file: "scenarios/b.yaml", data: scenario("b.gaps", ["identity.login", "payment.pay", "cart.add_item", "profile.edit"]) },
      ],
      capabilities: [
        ...assets().capabilities ?? [],
        { file: "capabilities/cart.add_item.yaml", data: capability("cart.add_item") },
        { file: "capabilities/profile.edit.yaml", data: capability("profile.edit", {
          implementations: [{ recipeId: "profile.edit.web", platform: "web", adapter: "web.agent-browser" }],
        }) },
      ],
      recipes: [
        ...assets().recipes ?? [],
        { file: "recipes/profile.edit.web.yaml", data: recipe("profile.edit.web", "profile.edit", "UNVERIFIED") },
      ],
    }));
    const ok = registry.resolveScenario("a.ok");
    expect(ok.gaps).toEqual([]);
    expect(ok.resolved.map((r) => r.recipeId))
      .toEqual(["identity.login.web", "checkout.submit_order.web"]);
    const gaps = registry.resolveScenario("b.gaps");
    expect(gaps.resolved).toHaveLength(1);
    expect(gaps.gaps.map((g) => `${g.capabilityId}:${g.reason}`)).toEqual([
      "payment.pay:missing_capability",
      "cart.add_item:missing_recipe",
      "profile.edit:only_unverified_recipe",
    ]);
  });

  it("reuse policy: SUSPECT/BROKEN knowledge is never reused as trusted", () => {
    for (const health of ["SUSPECT", "BROKEN"] as const) {
      const registry = new KnowledgeRegistry(assets({
        recipes: [
          { file: "recipes/identity.login.web.yaml", data: recipe("identity.login.web", "identity.login", "STABLE", { health }) },
          { file: "recipes/checkout.submit_order.web.yaml", data: recipe("checkout.submit_order.web", "checkout.submit_order") },
        ],
      }));
      const r = registry.resolveScenario("checkout.happy_path");
      expect(r.resolved.map((x) => x.capabilityId)).toEqual(["checkout.submit_order"]);
      expect(r.gaps.map((g) => `${g.capabilityId}:${g.reason}`))
        .toEqual(["identity.login:unhealthy_recipe"]);
    }
    // AGING still resolves (policy matrix: only SUSPECT/BROKEN blocked).
    const aging = new KnowledgeRegistry(assets({
      recipes: [
        { file: "recipes/identity.login.web.yaml", data: recipe("identity.login.web", "identity.login", "STABLE", { health: "AGING" }) },
        { file: "recipes/checkout.submit_order.web.yaml", data: recipe("checkout.submit_order.web", "checkout.submit_order") },
      ],
    }));
    expect(aging.resolveScenario("checkout.happy_path").gaps).toEqual([]);
  });

  it("impact walks Scenario -> Capability -> Recipe transitively", () => {
    const registry = new KnowledgeRegistry(assets());
    expect(registry.impact("identity.login.web").scenarios)
      .toEqual(["account.view_orders", "checkout.happy_path"]);
    expect(registry.impact("checkout.submit_order").scenarios)
      .toEqual(["checkout.happy_path"]);
    expect(registry.impact("checkout.submit_order").recipes)
      .toEqual(["checkout.submit_order.web"]);
    const graph = registry.dependencyGraph();
    expect(graph.scenarioToCapabilities["checkout.happy_path"])
      .toEqual(["identity.login", "checkout.submit_order"]);
    expect(graph.recipeToScenarios["identity.login.web"])
      .toEqual(["account.view_orders", "checkout.happy_path"]);
    expect(() => registry.impact("missing.id")).toThrow(/not found/);
  });
});

describe("metrics math (never fabricated)", () => {
  it("computes reuse/exploration/cache/coverage from references", () => {
    const m = new KnowledgeRegistry(assets()).metrics();
    // refs: happy_path 2 + view_orders 1 = 3, all resolved.
    expect(m.totalCapabilityRefs).toBe(3);
    expect(m.cacheHitRate).toEqual({ value: 1, numerator: 3, denominator: 3 });
    expect(m.explorationRatio).toEqual({ value: 0, numerator: 0, denominator: 3 });
    // identity.login is used by 2 scenarios -> its 2 refs are reuse.
    expect(m.knowledgeReuseRate.numerator).toBe(2);
    expect(m.knowledgeReuseRate.value).toBeCloseTo(2 / 3);
    expect(m.knowledgeCoverage).toEqual({ value: 1, numerator: 2, denominator: 2 });
    expect(m.regressionLlmCalls.value).toBe(0);
    expect(m.regressionLlmCalls.recordedInEvidence).toBe(0);
    // No token records, no verification attempts: n/a, not invented.
    expect(m.tokenPerScenario.value).toBeNull();
    expect(m.tokenPerScenario.successfulExplorationTokens).toBeNull();
    expect(m.tokenPerScenario.failedExplorationTokens).toBeNull();
    expect(m.tokenPerScenario.totalExplorationTokens).toBeNull();
    expect(m.verificationSuccessRate.value).toBeNull();
  });

  it("gaps raise exploration ratio; recorded tokens/attempts are used as-is", () => {
    const candidate: Candidate = {
      id: "cand-1", scenario: "checkout.happy_path",
      recipe: recipe("checkout.submit_order.web", "checkout.submit_order", "TESTED"),
      explorationTokens: 900,
      verification: {
        verifier: "rift verify", verified_at: "2026-12-19T00:00:00Z",
        run_id: "run-v", evidence_index: "evidence/run-v.json",
        gates: { G1: true, G2: true, G4: true, G6: true },
      },
      verification_attempts: [
        { verified_at: "2026-12-18T00:00:00Z", passed: false, gates: { G1: false } },
        { verified_at: "2026-12-19T00:00:00Z", passed: true, gates: { G1: true } },
      ],
    };
    const failedOnly: Candidate = {
      id: "cand-2", scenario: "checkout.happy_path",
      recipe: recipe("identity.login.web", "identity.login", "UNVERIFIED"),
      verification_attempts: [
        { verified_at: "2026-12-19T00:00:00Z", passed: false, gates: { G6: false } },
      ],
    };
    const m = new KnowledgeRegistry(assets({
      scenarios: [{
        file: "scenarios/x.yaml",
        data: scenario("x.mixed", ["identity.login", "payment.pay"]),
      }],
      candidates: [
        { file: "candidates/cand-1.yaml", data: candidate },
        { file: "candidates/cand-2.yaml", data: failedOnly },
      ],
    })).metrics();
    expect(m.explorationRatio).toEqual({ value: 0.5, numerator: 1, denominator: 2 });
    expect(m.cacheHitRate.value).toBe(0.5);
    expect(m.tokenPerScenario.value).toBe(900); // 900 recorded / 1 scenario
    expect(m.tokenPerScenario.successfulExplorationTokens).toBe(900);
    // No failure records: failed stays n/a, never silently zero.
    expect(m.tokenPerScenario.failedExplorationTokens).toBeNull();
    expect(m.tokenPerScenario.totalExplorationTokens).toBe(900);
    expect(m.tokenPerScenario.sources).toEqual(["candidates/cand-1.yaml"]);
    expect(m.verificationSuccessRate).toMatchObject({
      value: 0.5, passedCandidates: 1, candidatesWithAttempts: 2,
      totalAttempts: 3, passedAttempts: 1,
    });
  });

  it("failed exploration cost from negative knowledge enters the total", () => {
    const nk = (id: string, tokensUsed?: number): NegativeKnowledge => ({
      id, scenario: "checkout.happy_path", gap: "checkout.submit_order",
      reason: "BUDGET_EXHAUSTED",
      ...(tokensUsed !== undefined ? { tokens_used: tokensUsed } : {}),
      first_seen_at: "2026-12-20T00:00:00Z",
      last_seen_at: "2026-12-20T00:00:00Z",
      // tokens_used is already cumulative across occurrences; metrics
      // must sum records as stored, not multiply by occurrence_count.
      occurrence_count: 3,
      trace: { storage: "local", manifest: "trace/manifest.json",
        manifest_sha256: "0".repeat(64) },
      status: "open",
    });
    const candidate: Candidate = {
      id: "cand-1", scenario: "checkout.happy_path",
      recipe: recipe("checkout.submit_order.web", "checkout.submit_order", "TESTED"),
      explorationTokens: 5955,
    };
    const m = new KnowledgeRegistry(assets({
      scenarios: [{
        file: "scenarios/x.yaml",
        data: scenario("x.mixed", ["identity.login"]),
      }],
      candidates: [{ file: "candidates/cand-1.yaml", data: candidate }],
      negativeKnowledge: [
        { file: "knowledge/negative/nk-a.yaml", data: nk("nk-a", 9394) },
        { file: "knowledge/negative/nk-b.yaml", data: nk("nk-b", 2179) },
        // A record without a token count contributes nothing and does
        // not turn the failed figure into an estimate.
        { file: "knowledge/negative/nk-c.yaml", data: nk("nk-c") },
      ],
    })).metrics();
    expect(m.tokenPerScenario.successfulExplorationTokens).toBe(5955);
    expect(m.tokenPerScenario.failedExplorationTokens).toBe(9394 + 2179);
    expect(m.tokenPerScenario.totalExplorationTokens).toBe(17528);
    expect(m.tokenPerScenario.recordedExplorationTokens).toBe(17528);
    expect(m.tokenPerScenario.value).toBe(17528); // / 1 scenario
    expect(m.tokenPerScenario.sources).toEqual([
      "candidates/cand-1.yaml",
      "knowledge/negative/nk-a.yaml",
      "knowledge/negative/nk-b.yaml",
    ]);
  });

  it("failure-only cost is reported even with no candidate", () => {
    const m = new KnowledgeRegistry(assets({
      negativeKnowledge: [{
        file: "knowledge/negative/nk-a.yaml",
        data: {
          id: "nk-a", scenario: "checkout.happy_path",
          gap: "checkout.submit_order", reason: "SAFETY_BLOCKED",
          tokens_used: 400,
          first_seen_at: "2026-12-20T00:00:00Z",
          last_seen_at: "2026-12-20T00:00:00Z", occurrence_count: 1,
          trace: { storage: "local", manifest: "trace/manifest.json",
            manifest_sha256: "0".repeat(64) },
          status: "open",
        },
      }],
    })).metrics();
    expect(m.tokenPerScenario.successfulExplorationTokens).toBeNull();
    expect(m.tokenPerScenario.failedExplorationTokens).toBe(400);
    expect(m.tokenPerScenario.totalExplorationTokens).toBe(400);
  });
});
