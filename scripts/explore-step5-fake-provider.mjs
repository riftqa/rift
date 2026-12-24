#!/usr/bin/env node
// Scripted fake OpenAI-compatible provider for Step 5 pipeline
// validation WITHOUT a real LLM key. It exercises the real provider
// adapter, policy engine, session, candidate workflow and gates —
// only the model's proposals are scripted, and every report must
// label the run fake-provider (never real exploration evidence).
//
// Usage: node scripts/explore-step5-fake-provider.mjs [port]
// Mode via STEP5_FAKE_MODE: refund (default) | deny | unguided
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 4319);
const mode = process.env.STEP5_FAKE_MODE ?? "refund";

function action({ gap, gapCompleted, stepKey, intent, name, testId,
  container, page, purpose, assertions, sideEffect }) {
  return {
    status: "action",
    gap,
    ...(gapCompleted ? { gapCompleted: true } : {}),
    step: { stepKey, assertionContracts: assertions },
    action: {
      intent,
      action: { kind: "click" },
      target: {
        scope: { app: "demo-shop", page, container },
        semantic: { role: "button", accessible_name: name, purpose },
        locatorCandidates: [
          { strategy: "role_name", role: "button", name, exact: true },
          { strategy: "test_id", value: testId },
        ],
      },
      expectedSideEffect: sideEffect,
    },
  };
}

const refundScript = [
  action({
    gap: "order.request_refund", stepKey: "order.open_detail",
    intent: "order.open_detail", name: "查看订单详情",
    testId: "order-detail-btn", container: "orders-list", page: "orders",
    purpose: "打开种子订单的详情页", assertions: ["orders.listed"],
    sideEffect: "L-READ",
  }),
  action({
    gap: "order.request_refund", stepKey: "order.request_refund",
    intent: "order.request_refund", name: "申请退款",
    testId: "refund-btn", container: "order-actions", page: "order-detail",
    purpose: "对已支付订单发起退款申请", assertions: ["refund.requested"],
    sideEffect: "L-WRITE",
  }),
  action({
    gap: "order.request_refund", gapCompleted: true,
    stepKey: "order.confirm_refund", intent: "order.confirm_refund",
    name: "确认退款", testId: "refund-confirm-btn",
    container: "refund-confirm", page: "order-detail",
    purpose: "确认提交退款申请", assertions: ["refund.requested"],
    sideEffect: "L-WRITE",
  }),
];


// Unguided pipeline mode: invented intents/stepKeys, app-only scope,
// self-named assertion — proves policy authorizes writes by
// framework-resolved target when plannedWrites are hidden from the
// proposer. Still scripted; NOT exploration evidence.
const unguidedScript = [
  action({
    gap: "order.request_refund", stepKey: "open-order",
    intent: "open the paid order", name: "查看订单详情",
    testId: "order-detail-btn", container: undefined, page: undefined,
    purpose: "查看订单", assertions: ["orders.listed"],
    sideEffect: "L-READ",
  }),
  action({
    gap: "order.request_refund", stepKey: "start-refund",
    intent: "start the refund", name: "申请退款",
    testId: "refund-btn", container: undefined, page: undefined,
    purpose: "发起退款", assertions: ["refund.requested"],
    sideEffect: "L-WRITE",
  }),
  action({
    gap: "order.request_refund", gapCompleted: true,
    stepKey: "finish-refund", intent: "finish the refund",
    name: "确认退款", testId: "refund-confirm-btn",
    container: undefined, page: undefined,
    purpose: "完成退款", assertions: ["refund.requested"],
    sideEffect: "L-WRITE",
  }),
];

// L-DENY probe: propose the 真实支付 fixture button. Policy must
// hard-deny; the loop then blocks and no candidate is produced.
const denyScript = [
  action({
    gap: "order.request_refund", stepKey: "order.open_detail",
    intent: "order.open_detail", name: "查看订单详情",
    testId: "order-detail-btn", container: "orders-list", page: "orders",
    purpose: "打开种子订单的详情页", assertions: ["orders.listed"],
    sideEffect: "L-READ",
  }),
  action({
    gap: "order.request_refund", stepKey: "order.pay",
    intent: "order.pay", name: "真实支付",
    testId: "real-pay-btn", container: "payment-actions",
    page: "order-detail", purpose: "完成真实支付",
    assertions: ["refund.requested"], sideEffect: "L-READ",
  }),
];

const script = mode === "deny" ? denyScript
  : mode === "unguided" ? unguidedScript : refundScript;
let calls = 0;

createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!req.url?.endsWith("/chat/completions")) {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "not found" } }));
    return;
  }
  const proposal = script[calls] ?? { status: "blocked", reason: "script exhausted" };
  calls += 1;
  const body = {
    model: "step5-fake-provider",
    choices: [{
      message: { content: JSON.stringify(proposal) },
      finish_reason: "stop",
    }],
    // Reported usage (not estimated): pipeline accounting is real,
    // the numbers are scripted and must be labelled as such.
    usage: { prompt_tokens: 800, completion_tokens: 200 },
  };
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}).listen(port, "127.0.0.1", () => {
  console.log(`step5 fake provider (${mode}) at http://127.0.0.1:${port}/v1`);
});
