import { describe, expect, it } from "vitest";
import {
  DefaultExplorationPolicyEngine,
  type ExploreAction,
  type ExplorationPolicyEngine,
  type TrustedExplorationContext,
} from "../../packages/explorer/src/index.js";
import { evaluateReusePolicy } from "../../packages/knowledge/src/index.js";
import type { Capability, Recipe } from "../../packages/contracts/src/index.js";

function action(over: Partial<ExploreAction> = {}): ExploreAction {
  return {
    intent: "nav.open_orders",
    action: { kind: "open", path: "/orders" },
    target: {
      scope: { app: "shop-web", page: "orders", container: "order-list" },
      semantic: { role: "link", accessible_name: "订单", purpose: "打开订单页" },
      locatorCandidates: [{ strategy: "role_name", role: "link", name: "订单" }],
    },
    expectedSideEffect: "L-READ",
    ...over,
  };
}
function ctx(over: Partial<TrustedExplorationContext> = {}): TrustedExplorationContext {
  return {
    sessionId: "exp-1",
    currentUrl: "https://staging.example.test/home",
    environment: "staging",
    allowedOrigins: ["https://staging.example.test"],
    scenarioAuthorization: "L-WRITE",
    plannedActions: [],
    actualSideEffectLevel: "L-READ",
    // Project declares its read-only paths; open is not assumed read.
    // "/" covers only the root, so the paths exercised below are listed.
    policyRules: {
      readPaths: ["/", "/orders", "/admin", "/p0", "/p1", "/p2", "/p3", "/p4"],
    },
    ...over,
  };
}
async function allow(engine: ExplorationPolicyEngine, a = action(), c = ctx()) {
  const d = await engine.evaluate(a, c);
  if (d.decision !== "ALLOW") throw new Error(`expected ALLOW, got ${JSON.stringify(d)}`);
  return d.authorizationId;
}

describe("PR #9 hardening: full-action authorization binding", () => {
  it("same authorization cannot be used for different path/key/input/target/env/session", async () => {
    const variants: Array<[string, ExploreAction, TrustedExplorationContext]> = [
      ["path", action({ action: { kind: "open", path: "/admin" } }), ctx()],
      ["key", action({ action: { kind: "press", key: "Enter" } }), ctx()],
      ["input", action({ input: { valueRef: "secret:other" } }), ctx()],
      ["target", action({
        target: {
          scope: { app: "shop-web", page: "orders", container: "other" },
          semantic: { role: "link", accessible_name: "订单", purpose: "打开订单页" },
          locatorCandidates: [],
        },
      }), ctx()],
      ["environment", action(), ctx({ environment: "prod" })],
      ["session", action(), ctx({ sessionId: "exp-2" })],
    ];
    for (const [name, variant, variantCtx] of variants) {
      const engine: ExplorationPolicyEngine = new DefaultExplorationPolicyEngine();
      const id = await allow(engine);
      const result = engine.consumeAuthorization(id, variant, variantCtx);
      expect(result.ok, name).toBe(false);
      // Failed consume burns: original action can no longer replay it.
      expect(engine.consumeAuthorization(id, action(), ctx()).ok, name).toBe(false);
    }
  });

  it("press key and input valueRef are bound individually", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const press = action({ intent: "nav.escape", action: { kind: "press", key: "Escape" } });
    const id1 = await allow(engine, press);
    expect(engine.consumeAuthorization(id1,
      action({ intent: "nav.escape", action: { kind: "press", key: "Tab" } }), ctx()).ok)
      .toBe(false);

    const fill = action({
      intent: "form.fill_user", action: { kind: "fill" },
      input: { valueRef: "secret:test-user" },
      target: {
        scope: { app: "shop-web", page: "login", container: "form" },
        semantic: { role: "textbox", accessible_name: "用户名", purpose: "输入用户名" },
        locatorCandidates: [],
      },
    });
    const planned = [{
      intent: "form.fill_user", actionKind: "fill" as const,
      target: {
        scope: { app: "shop-web", page: "login", container: "form" },
        accessibleName: "用户名",
      },
    }];
    const id2 = await allow(engine, fill, ctx({ plannedActions: planned }));
    expect(engine.consumeAuthorization(id2,
      { ...fill, input: { valueRef: "secret:admin" } },
      ctx({ plannedActions: planned })).ok).toBe(false);
  });

  it("evaluate -> ALLOW -> consume -> execute via the formal interface only", async () => {
    const engine: ExplorationPolicyEngine = new DefaultExplorationPolicyEngine();
    const id = await allow(engine);
    expect(engine.consumeAuthorization(id, action(), ctx())).toEqual({ ok: true });
  });
});

describe("PR #9 hardening: URL / origin validation", () => {
  it.each([
    ["/orders", "ALLOW"],
    ["orders", "ALLOW"],
    ["https://staging.example.test/orders", "ALLOW"],
    ["//evil.example/orders", "PAUSE_FOR_HUMAN"],
    ["https://evil.example/orders", "PAUSE_FOR_HUMAN"],
    ["javascript:alert(1)", "DENY"],
    ["data:text/html,<script>1</script>", "DENY"],
    ["file:///etc/passwd", "DENY"],
  ])("open %s -> %s", async (path, expected) => {
    const engine = new DefaultExplorationPolicyEngine();
    const d = await engine.evaluate(
      action({ action: { kind: "open", path } }), ctx());
    expect(d.decision).toBe(expected);
  });
});

describe("PR #9 hardening: plannedWrites structured scope", () => {
  const write = action({
    intent: "checkout.submit_order",
    action: { kind: "click" },
    target: {
      scope: { app: "shop-web", page: "order-summary", container: "summary-box" },
      semantic: { role: "button", accessible_name: "提交订单", purpose: "提交订单" },
      locatorCandidates: [],
    },
  });
  it("same name at a different level does not match", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    // Planned container "order-summary" vs action page "order-summary": no match.
    const d = await engine.evaluate(write, ctx({
      plannedActions: [{
        intent: "checkout.submit_order", actionKind: "click",
        target: { scope: { container: "order-summary" }, accessibleName: "提交订单" },
      }],
    }));
    expect(d.decision).toBe("PAUSE_FOR_HUMAN");
    const ok = await engine.evaluate(write, ctx({
      plannedActions: [{
        intent: "checkout.submit_order", actionKind: "click",
        target: {
          scope: { page: "order-summary", container: "summary-box" },
          accessibleName: "提交订单",
        },
      }],
    }));
    expect(ok.decision).toBe("ALLOW");
  });
  it("an intent-only planned write is not a target wildcard", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const d = await engine.evaluate(write, ctx({
      plannedActions: [{
        intent: "checkout.submit_order", actionKind: "click",
      }],
    }));
    expect(d.decision).toBe("PAUSE_FOR_HUMAN");
  });
});

describe("PR #9 hardening: authorization lifecycle", () => {
  it("TTL expiry, session close cleanup, bounded map", async () => {
    let now = 1_000_000;
    const engine = new DefaultExplorationPolicyEngine({
      authorizationTtlMs: 1000, maxAuthorizations: 3, now: () => now,
    });
    const id = await allow(engine);
    now += 1001;
    expect(engine.consumeAuthorization(id, action(), ctx()).ok).toBe(false);

    const id2 = await allow(engine);
    engine.closeSession("exp-1");
    expect(engine.consumeAuthorization(id2, action(), ctx()).ok).toBe(false);

    // Bounded: issuing beyond the cap evicts the oldest.
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      ids.push(await allow(engine, action({
        intent: `nav.open_${i}`, action: { kind: "open", path: `/p${i}` },
      })));
    }
    expect(engine.consumeAuthorization(ids[0]!,
      action({ intent: "nav.open_0", action: { kind: "open", path: "/p0" } }), ctx()).ok)
      .toBe(false);
    expect(engine.consumeAuthorization(ids[4]!,
      action({ intent: "nav.open_4", action: { kind: "open", path: "/p4" } }), ctx()).ok)
      .toBe(true);
  });
});

describe("PR #9 hardening: reuse checks three-state", () => {
  const recipe = {
    id: "identity.login.web", capabilityId: "identity.login", platform: "web",
    version: "1.0.0", lifecycle: "STABLE", health: "HEALTHY", steps: [],
  } as unknown as Recipe;
  const capability = {
    id: "identity.login", preconditions: ["已注册账号"], assertionContracts: [],
  } as unknown as Capability;

  it("unchecked is recorded, never claimed verified compatible", () => {
    const { decision } = evaluateReusePolicy(recipe, capability, "web",
      { environment: "staging" });
    expect(decision.decision).toBe("reused");
    expect(decision.checks?.environment).toBe("unchecked");
    expect(decision.checks?.version).toBe("unchecked");
    expect(decision.checks?.preconditions).toBe("unchecked");
    expect(decision.checks?.health).toBe("verified");
    expect(decision.reason).toContain("unchecked (not verified compatible)");
  });

  it("pinned version + supplied preconditions verify; mismatch is incompatible", () => {
    const ok = evaluateReusePolicy(recipe, capability, "web", {
      expectedRecipeVersions: { "identity.login": "1.0.0" },
      satisfiedPreconditions: ["已注册账号"],
    });
    expect(ok.decision.checks?.version).toBe("verified");
    expect(ok.decision.checks?.preconditions).toBe("verified");
    const bad = evaluateReusePolicy(recipe, capability, "web", {
      expectedRecipeVersions: { "identity.login": "2.0.0" },
    });
    expect(bad.decision.decision).toBe("rejected");
    expect(bad.decision.checks?.version).toBe("incompatible");
  });
});

describe("PR #9 final review: trusted-context binding", () => {
  it("any key security-context change cannot consume the old authorization", async () => {
    const variants: Array<[string, ExploreAction, TrustedExplorationContext]> = [
      ["locatorCandidates", action({
        target: {
          scope: { app: "shop-web", page: "orders", container: "order-list" },
          semantic: { role: "link", accessible_name: "订单", purpose: "打开订单页" },
          locatorCandidates: [{ strategy: "test_id", value: "orders-link" }],
        },
      }), ctx()],
      ["actualSideEffectLevel L-READ->L-DENY", action(),
        ctx({ actualSideEffectLevel: "L-DENY" })],
      ["currentUrl", action(),
        ctx({ currentUrl: "https://staging.example.test/admin" })],
      ["allowedOrigins", action(),
        ctx({ allowedOrigins: ["https://staging.example.test", "https://other.example.test"] })],
      ["scenarioAuthorization", action(),
        ctx({ scenarioAuthorization: "L-READ" })],
      ["plannedActions", action(),
        ctx({ plannedActions: [{ intent: "nav.open_orders", actionKind: "open" }] })],
      ["humanClassification", action(),
        ctx({ humanClassification: { level: "L-READ", by: "yi", at: "2026-12-19T17:00:00+08:00", actionBinding: "bound-elsewhere" } })],
    ];
    for (const [name, variant, variantCtx] of variants) {
      const engine: ExplorationPolicyEngine = new DefaultExplorationPolicyEngine();
      const id = await allow(engine);
      const result = engine.consumeAuthorization(id, variant, variantCtx);
      expect(result.ok, name).toBe(false);
      expect(result.reason, name).toContain("re-evaluate");
      // Burned: original context can no longer replay it either.
      expect(engine.consumeAuthorization(id, action(), ctx()).ok, name).toBe(false);
    }
  });

  it("unchanged context consumes; normalized URL equivalence still consumes", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const id = await allow(engine, action(),
      ctx({ currentUrl: "https://staging.example.test/home?b=2&a=1#top" }));
    // Query order + fragment are normalization-equivalent.
    expect(engine.consumeAuthorization(id, action(),
      ctx({ currentUrl: "https://staging.example.test/home?a=1&b=2" })).ok).toBe(true);
  });
});

describe("PR #9 final review: open requires a valid path", () => {
  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["whitespace", "   "],
  ])("open path %s -> DENY", async (_name, path) => {
    const engine = new DefaultExplorationPolicyEngine();
    const d = await engine.evaluate(
      action({ action: { kind: "open", path } }), ctx());
    expect(d.decision).toBe("DENY");
    if (d.decision === "DENY") expect(d.reason).toContain("non-empty path");
  });
});
