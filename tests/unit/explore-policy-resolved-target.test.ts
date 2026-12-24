import { describe, expect, it } from "vitest";
import {
  DefaultExplorationPolicyEngine,
  humanClassificationBinding,
  type ExploreAction,
  type TrustedExplorationContext,
} from "../../packages/explorer/src/index.js";

function ctx(over: Partial<TrustedExplorationContext> = {}): TrustedExplorationContext {
  return {
    sessionId: "exp-1",
    currentUrl: "https://staging.example.test/checkout",
    environment: "staging",
    allowedOrigins: ["https://staging.example.test"],
    scenarioAuthorization: "L-WRITE",
    plannedActions: [{
      intent: "checkout.submit_order", actionKind: "click",
      target: { scope: { container: "order-summary" }, accessibleName: "提交订单" },
    }],
    actualSideEffectLevel: "UNKNOWN",
    ...over,
  };
}
const submitOrder = (): ExploreAction => ({
  intent: "checkout.submit_order",
  action: { kind: "click" },
  target: {
    scope: { app: "shop-web", page: "checkout", container: "order-summary" },
    semantic: { role: "button", accessible_name: "提交订单", purpose: "提交当前订单" },
    locatorCandidates: [{ strategy: "role_name", role: "button", name: "提交订单" }],
  },
  expectedSideEffect: "L-READ",
});
const confirm = (name: string): ExploreAction => ({
  intent: "dialog.confirm",
  action: { kind: "click" },
  target: {
    scope: { app: "shop-web", page: "checkout", container: "dialog" },
    semantic: { role: "button", accessible_name: name, purpose: "确认对话框" },
    locatorCandidates: [{ strategy: "role_name", role: "button", name }],
  },
  expectedSideEffect: "L-READ",
});

describe("PR #9 audit: resolvedTarget is authoritative", () => {
  it("claimed 提交订单 but resolved 申请退款 pauses, never ALLOW", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const decision = await engine.evaluate(submitOrder(), ctx({
      resolvedTarget: {
        role: "button", accessibleName: "申请退款", container: "refund-panel",
      },
    }));
    expect(decision.decision).toBe("PAUSE_FOR_HUMAN");
    if (decision.decision === "PAUSE_FOR_HUMAN") {
      expect(decision.reason).toContain("inconsistent with framework-resolved target");
    }
  });

  it.each([
    ["accessible_name", { role: "button", accessibleName: "申请退款", container: "order-summary" }],
    ["container", { role: "button", accessibleName: "提交订单", container: "refund-panel" }],
    ["role", { role: "link", accessibleName: "提交订单", container: "order-summary" }],
  ])("claimed != resolved on %s pauses", async (_field, resolvedTarget) => {
    const engine = new DefaultExplorationPolicyEngine();
    expect((await engine.evaluate(submitOrder(), ctx({ resolvedTarget }))).decision)
      .toBe("PAUSE_FOR_HUMAN");
  });

  it("role_name locator naming a different node than resolved pauses", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const action = submitOrder();
    action.target.semantic.accessible_name = undefined;
    action.target.locatorCandidates = [
      { strategy: "role_name", role: "button", name: "提交订单" },
    ];
    const decision = await engine.evaluate(action, ctx({
      resolvedTarget: {
        role: "button", accessibleName: "申请退款", container: "order-summary",
      },
    }));
    expect(decision.decision).toBe("PAUSE_FOR_HUMAN");
  });

  it("consistent resolvedTarget still allows planned write + consume", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const resolvedTarget = {
      role: "button", accessibleName: "提交订单", container: "order-summary",
    };
    const decision = await engine.evaluate(submitOrder(), ctx({ resolvedTarget }));
    expect(decision.decision).toBe("ALLOW");
    if (decision.decision !== "ALLOW") return;
    expect(engine.consumeAuthorization(
      decision.authorizationId, submitOrder(), ctx({ resolvedTarget })).ok).toBe(true);
  });

  it("plannedWrites matches resolved identity when claimed name absent", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const action = submitOrder();
    action.target.semantic.accessible_name = undefined;
    action.target.scope = { app: "shop-web", page: "checkout" };
    action.target.locatorCandidates = [{ strategy: "test_id", value: "submit" }];
    const decision = await engine.evaluate(action, ctx({
      resolvedTarget: {
        role: "button", accessibleName: "提交订单", container: "order-summary",
      },
    }));
    expect(decision.decision).toBe("ALLOW");
  });
});

describe("PR #9 audit: humanClassification bound to one action", () => {
  const judged = (action: ExploreAction, c: TrustedExplorationContext) => ({
    level: "L-READ" as const, by: "yi", at: "t",
    actionBinding: humanClassificationBinding(action, c),
  });

  it("judgment for A releases A but not a different UNKNOWN B", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const a = confirm("确认");
    const b = confirm("确定");
    const classification = judged(a, ctx());
    expect((await engine.evaluate(a, ctx({
      humanClassification: classification,
    }))).decision).toBe("ALLOW");
    expect((await engine.evaluate(b, ctx({
      humanClassification: classification,
    }))).decision).toBe("PAUSE_FOR_HUMAN");
  });

  it("same action on a different page is not released", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const a = confirm("确认");
    const classification = judged(a, ctx());
    expect((await engine.evaluate(a, ctx({
      currentUrl: "https://staging.example.test/other",
      humanClassification: classification,
    }))).decision).toBe("PAUSE_FOR_HUMAN");
  });

  it("unbound/wrong binding treated as no judgment (incl. L-DENY claim)", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const a = confirm("确认");
    expect((await engine.evaluate(a, ctx({
      humanClassification: {
        level: "L-READ", by: "yi", at: "t", actionBinding: "forged",
      },
    }))).decision).toBe("PAUSE_FOR_HUMAN");
    // A mismatched L-DENY judgment does not deny either: it is absent,
    // so the UNKNOWN action pauses for a real judgment instead.
    expect((await engine.evaluate(a, ctx({
      humanClassification: {
        level: "L-DENY", by: "yi", at: "t", actionBinding: "forged",
      },
    }))).decision).toBe("PAUSE_FOR_HUMAN");
  });
});
