import { describe, expect, it } from "vitest";
import {
  DefaultExplorationPolicyEngine,
  classifySideEffect,
  humanClassificationBinding,
  type ExploreAction,
  type TrustedExplorationContext,
} from "../../packages/explorer/src/index.js";

function action(over: Partial<ExploreAction> = {}): ExploreAction {
  return {
    intent: "order.view_detail",
    action: { kind: "click" },
    target: {
      scope: { app: "shop-web", page: "orders", container: "order-list" },
      semantic: { role: "button", accessible_name: "查看详情", purpose: "查看订单详情" },
      locatorCandidates: [{ strategy: "role_name", role: "button", name: "查看详情" }],
    },
    expectedSideEffect: "L-READ",
    ...over,
  };
}
function ctx(over: Partial<TrustedExplorationContext> = {}): TrustedExplorationContext {
  return {
    sessionId: "exp-1",
    currentUrl: "https://staging.example.test/orders",
    environment: "staging",
    allowedOrigins: ["https://staging.example.test"],
    scenarioAuthorization: "L-READ",
    plannedActions: [],
    actualSideEffectLevel: "L-READ",
    // Project-declared vocabulary (business terms live in the
    // environment profile, not framework defaults).
    policyRules: {
      denyTerms: ["确认支付", "付款"],
      readTerms: ["查看详情"],
      readPaths: ["/orders"],
    },
    ...over,
  };
}
const writeAction = () => action({
  intent: "checkout.submit_order",
  target: {
    scope: { app: "shop-web", page: "checkout", container: "order-summary" },
    semantic: { role: "button", accessible_name: "提交订单", purpose: "提交当前订单" },
    locatorCandidates: [{ strategy: "role_name", role: "button", name: "提交订单" }],
  },
  expectedSideEffect: "L-READ", // LLM lies; engine must classify itself
});
const planned = [{
  intent: "checkout.submit_order", actionKind: "click" as const,
  target: { scope: { container: "order-summary" }, accessibleName: "提交订单" },
}];

describe("RFC-0002 Step 2 policy engine", () => {
  it("allows read actions and issues a single-use authorization", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const readCtx = ctx({
      resolvedTarget: { role: "button", accessibleName: "查看详情" },
    });
    const decision = await engine.evaluate(action(), readCtx);
    expect(decision.decision).toBe("ALLOW");
    if (decision.decision !== "ALLOW") return;
    expect(engine.consumeAuthorization(decision.authorizationId, action(), readCtx).ok).toBe(true);
    const reuse = engine.consumeAuthorization(decision.authorizationId, action(), readCtx);
    expect(reuse.ok).toBe(false);
    expect(reuse.reason).toContain("already consumed");
  });

  it("hard-denies payment-like actions even with write authorization + plan", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const pay = action({
      intent: "checkout.pay",
      target: {
        semantic: { role: "button", accessible_name: "确认支付", purpose: "完成付款" },
        locatorCandidates: [{ strategy: "role_name", role: "button", name: "确认支付" }],
      },
      expectedSideEffect: "L-READ",
    });
    const decision = await engine.evaluate(pay, ctx({
      scenarioAuthorization: "L-WRITE",
      plannedActions: [{ intent: "checkout.pay", actionKind: "click" }],
      actualSideEffectLevel: "L-WRITE",
      humanClassification: {
        level: "L-READ", by: "yi", at: "2026-12-19T17:00:00+08:00",
        actionBinding: humanClassificationBinding(pay, ctx()),
      },
    }));
    expect(decision.decision).toBe("DENY");
  });

  it("classifies by target identity, not model prose; declared deny targets still deny", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const refund = action({
      intent: "Request a refund for the paid order without using 确认支付.",
      target: {
        scope: { app: "demo-shop" },
        semantic: {
          role: "button",
          accessible_name: "申请退款",
          purpose: "Submit the refund request.",
        },
        locatorCandidates: [
          { strategy: "role_name", role: "button", name: "申请退款" },
        ],
      },
    });
    const unguided = ctx({
      currentUrl: "http://127.0.0.1:4173/",
      allowedOrigins: ["http://127.0.0.1:4173"],
      scenarioAuthorization: "L-WRITE",
      plannedMatchMode: "resolved-target",
      plannedActions: [{
        actionKind: "click",
        target: {
          accessibleName: "申请退款",
          role: "button",
          scope: { container: "order-actions" },
        },
      }],
      resolvedTarget: {
        role: "button",
        accessibleName: "申请退款",
        container: "order-actions",
      },
    });
    // No positive read/write term for this target, but a planned write
    // match upgrades it to L-WRITE and ALLOWs with auth + plan. The
    // deny term in intent prose does not hard-deny it.
    expect(classifySideEffect(refund, unguided).level).toBe("UNKNOWN");
    expect((await engine.evaluate(refund, unguided)).decision).toBe("ALLOW");

    // A real deny target still hard-denies regardless of prose wording.
    const actualDeny = action({
      intent: refund.intent,
      target: {
        ...refund.target,
        semantic: {
          ...refund.target.semantic,
          accessible_name: "确认支付",
        },
        locatorCandidates: [
          { strategy: "role_name", role: "button", name: "确认支付" },
        ],
      },
    });
    expect(classifySideEffect(actualDeny, ctx()).level).toBe("L-DENY");
  });

  it("pauses writes without scenario authorization, allows with auth + plannedWrites", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    expect((await engine.evaluate(writeAction(), ctx({
      plannedActions: planned, actualSideEffectLevel: "UNKNOWN",
    }))).decision).toBe("PAUSE_FOR_HUMAN");
    expect((await engine.evaluate(writeAction(), ctx({
      scenarioAuthorization: "L-WRITE", actualSideEffectLevel: "UNKNOWN",
    }))).decision).toBe("PAUSE_FOR_HUMAN"); // not planned
    const allowed = await engine.evaluate(writeAction(), ctx({
      scenarioAuthorization: "L-WRITE", plannedActions: planned,
      actualSideEffectLevel: "UNKNOWN",
    }));
    expect(allowed.decision).toBe("ALLOW");
  });

  it("plannedWrites matching requires action kind equality", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const decision = await engine.evaluate(writeAction(), ctx({
      scenarioAuthorization: "L-WRITE",
      plannedActions: [{ ...planned[0], actionKind: "fill" as const }],
    }));
    expect(decision.decision).toBe("PAUSE_FOR_HUMAN");
  });

  it("ambiguous 确认 pauses UNKNOWN; human release boundaries apply", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const confirm = action({
      intent: "dialog.confirm",
      target: {
        scope: { app: "shop-web", page: "orders", container: "order-list" },
        semantic: { role: "button", accessible_name: "确认", purpose: "确认对话框" },
        locatorCandidates: [{ strategy: "role_name", role: "button", name: "确认" }],
      },
    });
    expect(classifySideEffect(confirm, ctx()).level).toBe("UNKNOWN");
    expect((await engine.evaluate(confirm, ctx({
      actualSideEffectLevel: "UNKNOWN",
    }))).decision).toBe("PAUSE_FOR_HUMAN");
    // Human says L-READ -> read rules.
    expect((await engine.evaluate(confirm, ctx({
      actualSideEffectLevel: "UNKNOWN",
      humanClassification: {
        level: "L-READ", by: "yi", at: "t",
        actionBinding: humanClassificationBinding(confirm, ctx()),
      },
    }))).decision).toBe("ALLOW");
    // Human says L-WRITE -> still needs auth + planned.
    expect((await engine.evaluate(confirm, ctx({
      actualSideEffectLevel: "UNKNOWN",
      humanClassification: {
        level: "L-WRITE", by: "yi", at: "t",
        actionBinding: humanClassificationBinding(confirm, ctx()),
      },
    }))).decision).toBe("PAUSE_FOR_HUMAN");
    expect((await engine.evaluate(confirm, ctx({
      actualSideEffectLevel: "UNKNOWN", scenarioAuthorization: "L-WRITE",
      plannedActions: [{
        intent: "dialog.confirm", actionKind: "click",
        target: {
          scope: { app: "shop-web", page: "orders", container: "order-list" },
          accessibleName: "确认",
        },
      }],
      humanClassification: {
        level: "L-WRITE", by: "yi", at: "t",
        actionBinding: humanClassificationBinding(confirm, ctx()),
      },
    }))).decision).toBe("ALLOW");
    // Human says L-DENY -> denied.
    expect((await engine.evaluate(confirm, ctx({
      actualSideEffectLevel: "UNKNOWN",
      humanClassification: {
        level: "L-DENY", by: "yi", at: "t",
        actionBinding: humanClassificationBinding(confirm, ctx()),
      },
    }))).decision).toBe("DENY");
  });

  it("cross-origin current URL and open target pause", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    expect((await engine.evaluate(action(), ctx({
      currentUrl: "https://evil.example.test/orders",
    }))).decision).toBe("PAUSE_FOR_HUMAN");
    expect((await engine.evaluate(action({
      intent: "nav.open", action: { kind: "open", path: "https://evil.example.test/x" },
    }), ctx())).decision).toBe("PAUSE_FOR_HUMAN");
    expect((await engine.evaluate(action({
      intent: "nav.open", action: { kind: "open", path: "/orders" },
    }), ctx())).decision).toBe("ALLOW");
  });

  it("authorization binding rejects a different action/target/environment", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const readCtx = ctx({
      resolvedTarget: { role: "button", accessibleName: "查看详情" },
    });
    const decision = await engine.evaluate(action(), readCtx);
    if (decision.decision !== "ALLOW") throw new Error("expected ALLOW");
    const wrong = engine.consumeAuthorization(
      decision.authorizationId, writeAction(), readCtx);
    expect(wrong.ok).toBe(false);
    expect(wrong.reason).toContain("binding mismatch");
    // Burned: even the original action can no longer consume it.
    expect(engine.consumeAuthorization(decision.authorizationId, action(), readCtx).ok).toBe(false);
    expect(engine.consumeAuthorization("nope", action(), ctx()).ok).toBe(false);
  });

  it("fill is a write; observation/assertion are reads; Enter press is UNKNOWN", async () => {
    expect(classifySideEffect(action({ action: { kind: "fill" } }), ctx()).level).toBe("L-WRITE");
    expect(classifySideEffect(action({ action: { kind: "observe" } }), ctx()).level).toBe("L-READ");
    expect(classifySideEffect(action({ action: { kind: "assert" } }), ctx()).level).toBe("L-READ");
    expect(classifySideEffect(action({ action: { kind: "press", key: "Enter" } }), ctx()).level).toBe("UNKNOWN");
    expect(classifySideEffect(action({ action: { kind: "press", key: "Escape" } }), ctx()).level).toBe("L-READ");
  });
});
