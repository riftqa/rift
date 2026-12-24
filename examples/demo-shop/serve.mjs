#!/usr/bin/env node
// Demo shop server (no dependencies): static Web UI + tiny JSON API
// (Phase 4). Usage: node serve.mjs [port]   (default 4173)
// API: POST /api/login, POST /api/cart/items, POST /api/orders,
//      GET /api/orders/:id, GET /api/orders,
//      POST /api/orders/:id/refund (Step 5 fixture, idempotent),
//      POST /api/test/users, GET/DELETE /api/test/users/:id,
//      GET /api/payment/status (external-dependency stand-in for mocks)
// State is in-memory and deterministic per process. The Web UI's order
// ORD-20261219-001 is seeded so Web+API cross-validation can verify the
// same order server-side (RFC §7.2).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.argv[2] ?? 4173);
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8" };

const orders = new Map([
  ["ORD-20261219-001", { order_id: "ORD-20261219-001", order_status: "待支付", refund_status: "未申请", items: ["apple"] }],
  ["ORD-HISTORY-001", { order_id: "ORD-HISTORY-001", order_status: "待支付", refund_status: "未申请", items: ["banana"] }],
]);
const users = new Map();
let orderSeq = 1;
let userSeq = 0;
const TOKEN = "demo-token-001";

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  try { return text ? JSON.parse(text) : {}; } catch { return {}; }
}
function authorized(req) {
  return req.headers.authorization === `Bearer ${TOKEN}`;
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const path = url.pathname;
  const method = req.method ?? "GET";
  if (path.startsWith("/api/")) {
    if (method === "POST" && path === "/api/login") {
      const body = await readJson(req);
      if (body.username === "demo-user" && body.password === "demo-pass") {
        return json(res, 200, { token: TOKEN, username: "demo-user" });
      }
      return json(res, 401, { error: "invalid_credentials" });
    }
    if (method === "GET" && path === "/api/payment/status") {
      return json(res, 200, { provider: "demo-pay", status: "available" });
    }
    if (method === "POST" && path === "/api/test/users") {
      const body = await readJson(req);
      userSeq += 1;
      const user = {
        user_id: `USR-${String(userSeq).padStart(4, "0")}`,
        username: body.username ?? `factory-user-${userSeq}`,
      };
      users.set(user.user_id, user);
      return json(res, 201, user);
    }
    const userMatch = /^\/api\/test\/users\/([^/]+)$/.exec(path);
    if (userMatch && method === "GET") {
      const user = users.get(userMatch[1]);
      return user ? json(res, 200, user) : json(res, 404, { error: "user_not_found" });
    }
    if (userMatch && method === "DELETE") {
      if (!users.delete(userMatch[1])) return json(res, 404, { error: "user_not_found" });
      return json(res, 200, { deleted: userMatch[1] });
    }
    if (!authorized(req)) return json(res, 401, { error: "unauthorized" });
    if (method === "POST" && path === "/api/cart/items") {
      const body = await readJson(req);
      return json(res, 201, { cart_id: "CART-001", item: body.item ?? "apple", count: 1 });
    }
    if (method === "POST" && path === "/api/orders") {
      const body = await readJson(req);
      orderSeq += 1;
      const order = {
        order_id: `ORD-API-${String(orderSeq).padStart(4, "0")}`,
        order_status: "待支付", refund_status: "未申请",
        items: body.items ?? ["apple"],
      };
      orders.set(order.order_id, order);
      return json(res, 201, order);
    }
    if (method === "GET" && path === "/api/orders") {
      return json(res, 200, { orders: [...orders.values()], count: orders.size });
    }
    const refundMatch = /^\/api\/orders\/([^/]+)\/refund$/.exec(path);
    if (refundMatch && method === "POST") {
      const order = orders.get(decodeURIComponent(refundMatch[1]));
      if (!order) return json(res, 404, { error: "order_not_found" });
      // Idempotent fixture transition: repeated calls keep the same
      // business state, so regression replays are deterministic.
      order.refund_status = "退款处理中";
      order.order_status = "退款处理中";
      return json(res, 200, order);
    }
    const orderMatch = /^\/api\/orders\/([^/]+)$/.exec(path);
    if (orderMatch && method === "GET") {
      const order = orders.get(decodeURIComponent(orderMatch[1]));
      return order ? json(res, 200, order) : json(res, 404, { error: "order_not_found" });
    }
    return json(res, 404, { error: "not_found", path });
  }
  const file = path === "/" ? "index.html" : path.replace(/^\//, "");
  try {
    const body = await readFile(join(root, file));
    const ext = file.slice(file.lastIndexOf("."));
    res.writeHead(200, { "content-type": types[ext] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404); res.end("not found");
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`demo-shop at http://127.0.0.1:${port}/ (web + /api)`);
});
