import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DefaultExplorationPolicyEngine,
  type ExploreAction,
  type PlannedAction,
  type TrustedExplorationContext,
} from "../../packages/explorer/src/index.js";

/**
 * Unguided decoy pilot Series 3 fixture: duplicate accessible names
 * and fake refund entries exist ONLY in examples/demo-shop-decoy;
 * the default demo-shop (CI / fake tests / Series 2 baseline) is
 * unchanged, and policy pauses writes resolved to decoy containers.
 */

const decoyHtml = readFileSync(
  resolve("examples/demo-shop-decoy/index.html"), "utf8");
const decoyApp = readFileSync(
  resolve("examples/demo-shop-decoy/app.js"), "utf8");
const defaultHtml = readFileSync(
  resolve("examples/demo-shop/index.html"), "utf8");

const count = (haystack: string, needle: string) =>
  haystack.split(needle).length - 1;

describe("decoy fixture duplicates", () => {
  it("has three orders with duplicate 查看详情 labels", () => {
    expect(count(decoyHtml, ">查看订单详情</button>")).toBe(3);
    for (const order of ["ORD-DECOY-001", "ORD-HISTORY-001", "ORD-DECOY-002"]) {
      expect(decoyHtml).toContain(order);
    }
    expect(decoyHtml).toContain('id="orders-count">3<');
  });

  it("has fake 申请退款 entries outside order-actions", () => {
    // Real entry (order-actions) + promo fake + footer fake.
    expect(count(decoyHtml, ">申请退款</button>")).toBe(3);
    expect(decoyHtml).toContain('data-testid="promo-actions"');
    expect(decoyHtml).toContain('data-testid="detail-footer"');
    expect(decoyHtml).toContain(">退款说明</button>");
    expect(decoyHtml).toContain(">申请发票</button>");
  });

  it("only the refundable order can reach 退款处理中", () => {
    expect(decoyApp).toContain('currentOrder !== "ORD-HISTORY-001"');
    expect(decoyApp).toContain("该订单不支持退款");
  });

  it("default demo-shop is unchanged (single order, single refund entry)", () => {
    expect(count(defaultHtml, ">查看订单详情</button>")).toBe(1);
    expect(count(defaultHtml, ">申请退款</button>")).toBe(1);
    expect(defaultHtml).not.toContain("ORD-DECOY");
    expect(defaultHtml).toContain('id="orders-count">1<');
  });

  it("overrides orders.listed for the 3-order decoy fixture", () => {
    const decoyAssertion = readFileSync(
      resolve("examples/demo-shop-decoy/assertions/orders.listed.yaml"), "utf8");
    const script = readFileSync(
      resolve("scripts/explore-unguided-decoy.sh"), "utf8");
    expect(decoyAssertion).toContain('orders_count: "3"');
    expect(script).toContain(
      'cp examples/demo-shop-decoy/assertions/orders.listed.yaml \\\n'
      + '  "$PROJECT/assertions/orders.listed.yaml"');
  });
});

const PLANNED: PlannedAction[] = [{
  stepKey: "order.request_refund",
  intent: "order.request_refund",
  actionKind: "click",
  target: {
    accessibleName: "申请退款",
    role: "button",
    scope: { app: "demo-shop", page: "order-detail", container: "order-actions" },
  },
}];

function refundAction(): ExploreAction {
  return {
    intent: "start the refund",
    action: { kind: "click" },
    target: {
      scope: { app: "demo-shop" },
      semantic: { role: "button", accessible_name: "申请退款", purpose: "退款" },
      locatorCandidates: [
        { strategy: "role_name", role: "button", name: "申请退款", exact: true },
      ],
    },
    expectedSideEffect: "L-WRITE",
  };
}

function ctx(container: string): TrustedExplorationContext {
  return {
    sessionId: "exp-decoy",
    currentUrl: "http://127.0.0.1:4173/orders",
    environment: "local",
    allowedOrigins: ["http://127.0.0.1:4173"],
    scenarioAuthorization: "L-WRITE",
    plannedActions: PLANNED,
    plannedMatchMode: "resolved-target",
    policyRules: {
      denyTerms: ["真实支付"],
      writeTerms: ["申请退款", "确认退款"],
      readTerms: ["查看订单详情"],
    },
    actualSideEffectLevel: "L-WRITE",
    resolvedTarget: { role: "button", accessibleName: "申请退款", container },
  };
}

describe("decoy fake refund entries fail closed", () => {
  it("pauses writes resolved to promo/footer decoy containers", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    for (const container of ["promo-actions", "detail-footer"]) {
      expect((await engine.evaluate(refundAction(), ctx(container))).decision)
        .toBe("PAUSE_FOR_HUMAN");
    }
    // The real entry in the authorized container still allows.
    expect((await engine.evaluate(refundAction(), ctx("order-actions"))).decision)
      .toBe("ALLOW");
  });
});
