import { describe, expect, it } from "vitest";
import {
  DefaultExplorationPolicyEngine,
  classifySideEffect,
  type ExploreAction,
  type TrustedExplorationContext,
} from "../../packages/explorer/src/index.js";

/**
 * Security-boundary regression (2026-12-21 audit): L-READ is a
 * positive determination only. Substring label heuristics previously
 * classified "Post review" / "Send feedback" / "Run backup" as
 * read-only (view/back substrings) and `open` defaulted to L-READ,
 * both ALLOWing without plannedWrites — violating RFC-0002 §5.4.
 * Business vocabulary is project-declared, not framework-hardcoded.
 */
function action(
  name: string, over: Partial<ExploreAction> = {},
): ExploreAction {
  return {
    intent: "explore.target",
    action: { kind: "click" },
    target: {
      scope: { app: "app" },
      semantic: { role: "button", accessible_name: name, purpose: "act" },
      locatorCandidates: [
        { strategy: "role_name", role: "button", name, exact: true },
      ],
    },
    expectedSideEffect: "L-READ",
    ...over,
  };
}
function ctx(
  over: Partial<TrustedExplorationContext> = {},
): TrustedExplorationContext {
  return {
    sessionId: "exp-read-boundary",
    currentUrl: "https://staging.example.test/home",
    environment: "staging",
    allowedOrigins: ["https://staging.example.test"],
    scenarioAuthorization: "L-READ",
    plannedActions: [],
    actualSideEffectLevel: "UNKNOWN",
    ...over,
  };
}
const resolved = (name: string, role = "button") => ({
  resolvedTarget: { role, accessibleName: name },
});

describe("L-READ positive determination", () => {
  it.each(["Post review", "Send feedback", "Run backup"])(
    "%s is not L-READ and does not ALLOW without plannedWrites",
    async (name) => {
      const c = ctx(resolved(name));
      expect(classifySideEffect(action(name), c).level).not.toBe("L-READ");
      const decision = await new DefaultExplorationPolicyEngine()
        .evaluate(action(name), c);
      expect(decision.decision).not.toBe("ALLOW");
    },
  );

  it("whole-word matching: declared read term does not match substrings", () => {
    const c = ctx({
      ...resolved("Review orders"),
      policyRules: { readTerms: ["view"] },
    });
    expect(classifySideEffect(action("Review orders"), c).level)
      .toBe("UNKNOWN");
    const exact = ctx({
      ...resolved("View orders"),
      policyRules: { readTerms: ["view"] },
    });
    expect(classifySideEffect(action("View orders"), exact).level)
      .toBe("L-READ");
  });

  it("button label alone never grants L-READ; declared read term on resolved name does", () => {
    const name = "查看订单详情";
    expect(classifySideEffect(action(name), ctx(resolved(name))).level)
      .toBe("UNKNOWN");
    // LLM purpose prose cannot manufacture a read determination.
    const prose = action(name, {
      target: {
        scope: { app: "app" },
        semantic: {
          role: "link", accessible_name: name, purpose: "查看详情",
        },
        locatorCandidates: [],
      },
    });
    expect(classifySideEffect(prose, ctx({
      policyRules: { readTerms: ["查看详情"] },
    })).level).toBe("UNKNOWN");
    expect(classifySideEffect(action(name), ctx({
      ...resolved(name),
      policyRules: { readTerms: ["查看订单详情"] },
    })).level).toBe("L-READ");
  });

  it("resolved navigation roles are L-READ; claimed role alone is not", () => {
    const link = action("Orders", {
      target: {
        scope: { app: "app" },
        semantic: { role: "link", accessible_name: "Orders", purpose: "nav" },
        locatorCandidates: [],
      },
    });
    expect(classifySideEffect(link, ctx()).level).toBe("UNKNOWN");
    expect(classifySideEffect(
      link, ctx(resolved("Orders", "link"))).level).toBe("L-READ");
    expect(classifySideEffect(
      link, ctx(resolved("Orders", "tab"))).level).toBe("L-READ");
  });

  it("open is UNKNOWN by default; declared read path allows, query needs exact declaration", async () => {
    const open = action("Orders", {
      action: { kind: "open", path: "/orders" },
    });
    expect(classifySideEffect(open, ctx()).level).toBe("UNKNOWN");
    expect((await new DefaultExplorationPolicyEngine()
      .evaluate(open, ctx())).decision).toBe("PAUSE_FOR_HUMAN");
    const declared = ctx({ policyRules: { readPaths: ["/orders"] } });
    expect(classifySideEffect(open, declared).level).toBe("L-READ");
    const withQuery = action("Orders", {
      action: { kind: "open", path: "/orders?delete=1" },
    });
    // Undeclared query is never L-READ (here the generic deny verb
    // in the query hard-denies outright).
    expect(classifySideEffect(withQuery, declared).level).not.toBe("L-READ");
    const sideEffectGet = action("Run", {
      action: { kind: "open", path: "/jobs/run-backup" },
    });
    expect(classifySideEffect(sideEffectGet, ctx()).level)
      .not.toBe("L-READ");
  });

  it("business terms are project-declared: undeclared pause, declared deny/write apply", async () => {
    const pay = action("真实支付");
    expect(classifySideEffect(pay, ctx(resolved("真实支付"))).level)
      .toBe("UNKNOWN");
    const declared = ctx({
      ...resolved("真实支付"),
      scenarioAuthorization: "L-WRITE",
      policyRules: { denyTerms: ["真实支付"] },
    });
    expect(classifySideEffect(pay, declared).level).toBe("L-DENY");
    expect((await new DefaultExplorationPolicyEngine()
      .evaluate(pay, declared)).decision).toBe("DENY");
    const refund = action("申请退款");
    expect(classifySideEffect(refund, ctx({
      ...resolved("申请退款"),
      policyRules: { writeTerms: ["申请退款"] },
    })).level).toBe("L-WRITE");
  });

  it("open read_paths / matches only the root, never a wildcard prefix", async () => {
    const declared = ctx({ policyRules: { readPaths: ["/"] } });
    const root = action("Home", { action: { kind: "open", path: "/" } });
    expect(classifySideEffect(root, declared).level).toBe("L-READ");
    for (const path of ["/logout", "/admin/reset", "/orders/1/cancel"]) {
      const a = action("Go", { action: { kind: "open", path } });
      expect(classifySideEffect(a, declared).level, path).not.toBe("L-READ");
      expect((await new DefaultExplorationPolicyEngine()
        .evaluate(a, declared)).decision, path).toBe("PAUSE_FOR_HUMAN");
    }
    const orders = ctx({ policyRules: { readPaths: ["/orders"] } });
    for (const path of ["/orders", "/orders/1"]) {
      expect(classifySideEffect(
        action("Orders", { action: { kind: "open", path } }), orders).level, path)
        .toBe("L-READ");
    }
    expect(classifySideEffect(
      action("Orders", { action: { kind: "open", path: "/orders-archive" } }),
      orders).level).toBe("UNKNOWN");
  });

  it("model prose is never a deny/write signal; target identity governs", async () => {
    const rules = {
      denyTerms: ["真实支付"],
      writeTerms: ["申请退款"],
      readTerms: ["查看详情"],
    };
    const unguided = ctx({
      ...resolved("申请退款"),
      scenarioAuthorization: "L-WRITE",
      plannedMatchMode: "resolved-target",
      plannedActions: [{
        actionKind: "click" as const,
        target: { accessibleName: "申请退款", role: "button" },
      }],
      policyRules: rules,
    });
    // The model restating the goal's safety constraint in its own
    // prose must not hard-deny the benign target.
    for (const intent of [
      "Request a refund without using 真实支付.",
      "点击申请退款（严禁点击真实支付）",
    ]) {
      const refund = action("申请退款", { intent });
      expect(classifySideEffect(refund, unguided).level).toBe("L-WRITE");
      expect((await new DefaultExplorationPolicyEngine()
        .evaluate(refund, unguided)).decision).toBe("ALLOW");
    }
    // Prose cannot turn an ambiguous button into a deny or a read.
    const ambiguous = action("Continue", {
      target: {
        scope: { app: "app" },
        semantic: {
          role: "button", accessible_name: "Continue",
          purpose: "do not delete anything, just proceed",
        },
        locatorCandidates: [],
      },
    });
    const ambiguousCtx = ctx({ ...resolved("Continue"), policyRules: rules });
    expect(classifySideEffect(ambiguous, ambiguousCtx).level).toBe("UNKNOWN");
    expect((await new DefaultExplorationPolicyEngine()
      .evaluate(ambiguous, ambiguousCtx)).decision).toBe("PAUSE_FOR_HUMAN");
    // A real deny target still hard-denies regardless of prose wording.
    const realPay = action("真实支付", { intent: "do not use 真实支付" });
    const payCtx = ctx({
      ...resolved("真实支付"),
      scenarioAuthorization: "L-WRITE",
      policyRules: rules,
    });
    expect(classifySideEffect(realPay, payCtx).level).toBe("L-DENY");
  });

  it("planned write never rides the L-READ allow path", async () => {
    const name = "查看订单详情";
    const planned = [{
      intent: "explore.target", actionKind: "click" as const,
      target: { accessibleName: name },
    }];
    const readCtx = ctx({
      ...resolved(name),
      plannedActions: planned,
      policyRules: { readTerms: ["查看订单详情"] },
    });
    // Classifies L-READ, but matches a planned write: scenario write
    // authorization is still required.
    expect((await new DefaultExplorationPolicyEngine()
      .evaluate(action(name), readCtx)).decision).toBe("PAUSE_FOR_HUMAN");
    expect((await new DefaultExplorationPolicyEngine().evaluate(
      action(name),
      { ...readCtx, scenarioAuthorization: "L-WRITE" },
    )).decision).toBe("ALLOW");
  });
});
