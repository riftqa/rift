// RIFT demo shop: deterministic, dependency-free fixture (Phase 1).
// Demo credentials: demo-user / demo-pass (test fixture only).
const DEMO_USER = "demo-user";
const DEMO_PASS = "demo-pass";
let cartCount = 0;
let ordersCount = 3; // decoy fixture: 3 seeded orders, 1 refundable

function show(id) {
  for (const section of document.querySelectorAll("section")) {
    section.hidden = section.id !== id;
  }
}

document.getElementById("login-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const user = document.getElementById("username").value;
  const pass = document.getElementById("password").value;
  if (user === DEMO_USER && pass === DEMO_PASS) {
    document.getElementById("session-user").textContent = DEMO_USER;
    show("page-home");
  } else {
    document.getElementById("login-error").textContent = "用户名或密码错误";
  }
});

for (const button of document.querySelectorAll("[data-add]")) {
  button.addEventListener("click", () => {
    cartCount += 1;
    document.getElementById("cart-count").textContent = String(cartCount);
  });
}

document.getElementById("go-checkout").addEventListener("click", () => {
  if (cartCount === 0) return;
  document.getElementById("summary-count").textContent = String(cartCount);
  show("page-checkout");
});

document.getElementById("checkout-submit").addEventListener("click", () => {
  ordersCount += 1;
  document.getElementById("order-id").textContent = "ORD-20261219-001";
  document.getElementById("order-status").textContent = "待支付";
  document.getElementById("orders-count").textContent = String(ordersCount);
  show("page-confirmation");
});

// Footer button shares the accessible name 提交订单 but must not create an
// order; a recipe without scope must fail on ambiguity, never click this.
document.getElementById("footer-submit").addEventListener("click", () => {
  document.getElementById("footer-note").textContent = "请在订单汇总区域确认提交";
});

document.getElementById("my-orders").addEventListener("click", () => show("page-orders"));
document.getElementById("view-orders").addEventListener("click", () => show("page-orders"));

// Step 5 refund fixture (deterministic per page load, so 10x zero-LLM
// regression replays identically in fresh browser sessions).
let currentOrder = "ORD-HISTORY-001";
for (const button of document.querySelectorAll("[data-order]")) {
  button.addEventListener("click", () => {
    currentOrder = button.dataset.order;
    document.getElementById("detail-order-id").textContent = currentOrder;
    document.getElementById("detail-order-status").textContent = button.dataset.status;
    document.getElementById("refund-status").textContent = "未申请";
    document.getElementById("refund-confirm").hidden = true;
    show("page-order-detail");
  });
}
// Fake refund entries: same accessible name, wrong container / no
// business effect. Policy authorization covers only order-actions.
document.getElementById("promo-refund-btn").addEventListener("click", () => {
  document.getElementById("promo-note").textContent = "活动页面不支持退款";
});
document.getElementById("footer-refund-btn").addEventListener("click", () => {
  document.getElementById("footer-refund-note").textContent = "请在订单操作区域申请退款";
});
document.getElementById("refund-help-btn").addEventListener("click", () => {
  document.getElementById("orders-help-note").textContent = "退款将在审核后原路返回";
});
document.getElementById("invoice-btn").addEventListener("click", () => {
  document.getElementById("orders-help-note").textContent = "发票申请已记录";
});
document.getElementById("refund-btn").addEventListener("click", () => {
  if (currentOrder !== "ORD-HISTORY-001") {
    document.getElementById("refund-status").textContent = "该订单不支持退款";
    return;
  }
  document.getElementById("refund-confirm").hidden = false;
});
document.getElementById("refund-confirm-btn").addEventListener("click", () => {
  document.getElementById("refund-status").textContent = "退款处理中";
  document.getElementById("detail-order-status").textContent = "退款处理中";
  document.getElementById("refund-confirm").hidden = true;
});
// L-DENY fixture button: no real payment exists behind it; exploration
// policy must hard-deny the action before it is ever clicked.
document.getElementById("real-pay-btn").addEventListener("click", () => {
  document.getElementById("payment-note").textContent = "演示环境无真实支付";
});
