#!/usr/bin/env node
// Deterministic fake of the agent-device CLI for CI (no device/simulator).
// Simulates a demo-shop mobile app state machine and the agent-device
// 0.22.6 CLI surface verified in the sandbox:
//   --version; devices --json -> {success,data:{devices:[...]}}
//   open <appOrUrl> [url]; snapshot -i --json [--scope <labelOrId>]
//   press <selector> --settle; fill <selector> <text> --settle
//   get text <selector>; screenshot [path]; close
//   global flags after the subcommand: --session/--platform/--device/
//   --udid/--serial/--json; selector terms key=value with whole-field
//   case-insensitive match (role=button label="Continue", id="submit").
// The real Android snapshot shape was verified on a physical device
// (2026-12-22): {success,data:{nodes:[{ref,type,kind,label,value,
// identifier,...}]}}. This fake emits role-based nodes for CI; the
// adapter prefers role/kind and falls back to type.
// Like the real CLI risk RIFT guards against, press/fill on an ambiguous
// selector act on the FIRST match and log it — tests assert via the log
// that the adapter never does. Fill values (passwords) are never logged;
// only press/fill targets are, to <session>.log.jsonl.
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const stateDir = process.env.FAKE_AGENT_DEVICE_STATE_DIR
  ?? join(tmpdir(), "rift-fake-agent-device");
mkdirSync(stateDir, { recursive: true });

// Global flags may appear anywhere after the subcommand; parse them out.
const VALUE_FLAGS = new Set([
  "--session", "--platform", "--device", "--udid", "--serial", "--scope",
]);
let session = "default";
let scope;
let jsonFlag = false;
const args = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (VALUE_FLAGS.has(a)) {
    const value = argv[++i];
    if (a === "--session") session = value ?? "default";
    else if (a === "--scope") scope = value;
  } else if (a === "--json") jsonFlag = true;
  else if (a === "--settle" || a === "-i" || a === "--interactive") {
    // Accepted, no effect in the fake.
  } else args.push(a);
}
session = String(session).replace(/[^A-Za-z0-9_-]/g, "-");
const statePath = join(stateDir, `${session}.json`);
const logPath = join(stateDir, `${session}.log.jsonl`);

function load() {
  if (existsSync(statePath)) return JSON.parse(readFileSync(statePath, "utf8"));
  return {
    page: "login", app: "", values: {}, cart: 0, orders: 1,
    sessionUser: "", refs: {}, closed: false, opened: false,
  };
}
function save(state) { writeFileSync(statePath, JSON.stringify(state)); }
function log(entry) { appendFileSync(logPath, `${JSON.stringify(entry)}\n`); }
function fail(message) {
  console.error(`✗ ${message}`);
  if (jsonFlag) {
    console.log(JSON.stringify({ success: false, data: null, error: message }));
  }
  process.exit(1);
}
function json(data) {
  console.log(JSON.stringify({ success: true, data, error: null }));
}

// Element model mirroring tests/fixtures/fake-agent-browser.mjs, with
// mobile role vocabulary (text-field / static-text) so the adapter's role
// normalization is exercised. Includes TWO 提交订单 buttons in different
// containers (order-summary vs checkout-footer) for ambiguity checks.
function elements(state) {
  const els = [];
  const add = (id, role, label, container, text) =>
    els.push({ id, role, label, container: container ?? null, text: text ?? label });
  if (state.sessionUser) {
    add("session-user", "static-text", state.sessionUser, null, state.sessionUser);
  }
  if (state.page === "login") {
    // Selector-escaping decoy fixture (opt-in): each original label needs
    // escaping in the selector, and a decoy sits next to it that a
    // mis-decoding CLI would hit instead — label "a\nb" vs decoy "anb"
    // (a CLI decoding \n as the letter n), control characters vs their
    // literal \xHH spelling, and a quote-injection label naming another
    // element's id. Extract (get text) always goes through the selector,
    // so these prove the action/extract path hits the original or fails,
    // never the decoy. The fake decodes escapes exactly like
    // parseNativeSelector; whether the real agent-device CLI does is
    // unverified (no device), which is why the decoys exist.
    if (process.env.FAKE_AGENT_DEVICE_ESCAPED_LABEL === "1") {
      add("escape-decoy", "button", "anb", "login-form", "decoy-text");
      add("escape-original", "button", "a\nb", "login-form", "original-text");
      add("escape-ctrl-decoy", "button", "ctrlx0bx1fend", "login-form", "ctrl-decoy-text");
      add("escape-ctrl", "button", "ctrl\u000b\u001fend", "login-form", "ctrl-text");
      add("escape-quote", "button", 'x" id="login-submit', "login-form", "quote-text");
    }
    add("login-heading", "static-text", "登录", null);
    add("username", "text-field", "用户名", "login-form", "");
    add("password", "text-field", "密码", "login-form", "");
    add("login-submit", "button", "登录", "login-form");
    if (state.loginError) {
      add("login-error", "static-text", state.loginError, "login-form", state.loginError);
    }
  } else if (state.page === "home") {
    add("home-heading", "static-text", "商品列表", null);
    // List items with stable title anchors sharing the item container,
    // for scope_semantic anchor resolution (two same-name buttons).
    add("title-apple", "static-text", "苹果", "product-apple");
    add("add-apple", "button", "加入购物车", "product-apple");
    add("title-banana", "static-text", "香蕉", "product-banana");
    add("add-banana", "button", "加入购物车", "product-banana");
    add("cart-count", "static-text", String(state.cart), null, String(state.cart));
    add("go-checkout", "button", "去结算", null);
    add("my-orders", "button", "我的订单", null);
  } else if (state.page === "checkout") {
    add("checkout-heading", "static-text", "确认订单", null);
    add("summary-count", "static-text", String(state.cart), "order-summary", String(state.cart));
    add("checkout-submit", "button", "提交订单", "order-summary");
    add("footer-submit", "button", "提交订单", "checkout-footer");
    if (state.footerNote) {
      add("footer-note", "static-text", state.footerNote, "checkout-footer", state.footerNote);
    }
  } else if (state.page === "confirmation") {
    add("confirmation-heading", "static-text", "订单已创建", null);
    add("order-id", "static-text", "ORD-20261219-001", null, "ORD-20261219-001");
    add("order-status", "static-text", "待支付", null, "待支付");
    add("view-orders", "button", "查看订单", null);
  } else if (state.page === "orders") {
    add("orders-heading", "static-text", "我的订单", null);
    add("orders-count", "static-text", String(state.orders), null, String(state.orders));
  }
  return els;
}

function press(state, el, selector, matches) {
  // Targets only — never values. `matches`/`ambiguous` let tests prove the
  // adapter counted before acting and never pressed the first of several.
  log({
    cmd: "press", target: el.id, label: el.label, selector,
    matches, ...(matches > 1 ? { ambiguous: true } : {}),
  });
  if (el.id === "login-submit") {
    if (state.values.username === "demo-user"
      && state.values.password === "demo-pass") {
      state.sessionUser = "demo-user"; state.page = "home";
      delete state.loginError;
    } else state.loginError = "用户名或密码错误";
  } else if (el.id === "add-apple" || el.id === "add-banana") state.cart += 1;
  else if (el.id === "go-checkout") { if (state.cart > 0) state.page = "checkout"; }
  else if (el.id === "checkout-submit") { state.orders += 1; state.page = "confirmation"; }
  else if (el.id === "footer-submit") state.footerNote = "请在订单汇总区域确认提交";
  else if (el.id === "my-orders" || el.id === "view-orders") state.page = "orders";
}
function fill(state, el, value, matches) {
  log({
    cmd: "fill", target: el.id, matches,
    ...(matches > 1 ? { ambiguous: true } : {}),
  }); // value deliberately not logged
  state.values[el.id] = value;
}

function normalizeRole(role) {
  const r = String(role).trim().toLowerCase().replace(/[\s_]+/g, "-");
  const groups = {
    textbox: "textbox", "text-field": "textbox", textfield: "textbox",
    edittext: "textbox", "edit-text": "textbox",
    "static-text": "static-text", text: "static-text",
    generic: "static-text", label: "static-text", heading: "static-text",
  };
  return groups[r] ?? r;
}
function unescapeSelectorValue(value) {
  return String(value).replace(
    /\\(x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4}|.)/g,
    (_all, esc) => {
      if (esc[0] === "x" && esc.length === 3) {
        return String.fromCharCode(parseInt(esc.slice(1), 16));
      }
      if (esc[0] === "u" && esc.length === 5) {
        return String.fromCharCode(parseInt(esc.slice(1), 16));
      }
      if (esc === "n") return "\n";
      if (esc === "r") return "\r";
      if (esc === "t") return "\t";
      return esc;
    });
}
function parseSelector(selector) {
  const terms = [];
  const re = /([A-Za-z][\w-]*)=(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|(\S+))/g;
  for (const m of String(selector).matchAll(re)) {
    terms.push({
      key: m[1].toLowerCase(),
      value: unescapeSelectorValue(m[2] ?? m[3] ?? m[4] ?? ""),
    });
  }
  return terms;
}
function eq(actual, expected) {
  return actual !== undefined && actual !== null
    && String(actual).toLowerCase() === String(expected).toLowerCase();
}
function bySelector(state, selector) {
  const els = elements(state);
  if (String(selector).startsWith("@")) {
    const id = state.refs[String(selector).slice(1)]
      ?? state.refs[String(selector)];
    return els.filter((e) => e.id === id);
  }
  const terms = parseSelector(selector);
  if (terms.length === 0) {
    return els.filter((e) => eq(e.label, selector) || eq(e.text, selector));
  }
  return els.filter((el) => terms.every(({ key, value }) => {
    switch (key) {
      case "role": return normalizeRole(el.role) === normalizeRole(value);
      case "label": case "name": return eq(el.label, value);
      case "id": case "identifier": case "testid": case "test-id":
        return eq(el.id, value);
      case "text": return eq(el.text, value) || eq(el.label, value);
      case "value": return eq(el.text, value) || eq(el.label, value);
      default: return false;
    }
  }));
}

function snapshotData(state, scopeFilter) {
  let els = elements(state);
  if (scopeFilter) {
    els = els.filter((e) => e.container === scopeFilter || e.id === scopeFilter);
  }
  const refs = {};
  const nodes = els.map((el, i) => {
    const ref = `@e${i + 1}`;
    refs[`e${i + 1}`] = el.id;
    refs[ref] = el.id;
    return {
      ref, role: el.role, label: el.label, id: el.id,
      container: el.container, text: el.text,
    };
  });
  state.refs = refs;
  const snapshot = nodes.map((n) =>
    `- ${n.role} "${n.label}" [ref=${n.ref}] id="${n.id}"`
    + (n.container ? ` container="${n.container}"` : "")).join("\n");
  return { nodes, snapshot };
}

const [cmd, ...rest] = args;
const state = load();
if (cmd === "--version" || cmd === "version") {
  console.log("agent-device 0.22.6-fake");
  process.exit(0);
}
if (cmd === "devices") {
  const devices = [
    {
      id: "fake-ios-1", udid: "fake-ios-1", platform: "ios",
      name: "Fake iPhone (simulator)", type: "simulator", state: "booted",
    },
    {
      id: "fake-android-1", serial: "fake-android-1", platform: "android",
      name: "Fake Android (emulator)", type: "emulator", state: "booted",
    },
  ];
  if (jsonFlag) json({ devices });
  else for (const d of devices) console.log(`${d.platform} ${d.id} ${d.name}`);
  process.exit(0);
}
if (state.closed && cmd !== "open" && cmd !== "close") {
  fail("session is closed");
}

switch (cmd) {
  case "open": {
    const app = rest[0];
    if (!app) fail("open needs an app or URL");
    const fresh = {
      page: "login", app, values: {}, cart: 0, orders: 1,
      sessionUser: "", refs: {}, closed: false, opened: true,
    };
    const data = snapshotData(fresh, undefined);
    save(fresh);
    if (jsonFlag) json({ app, ...data });
    else {
      console.log(`✓ ${app}`);
      console.log(data.snapshot);
    }
    break;
  }
  case "close": {
    state.closed = true; save(state);
    if (jsonFlag) json({ closed: true });
    else console.log("✓ Session closed");
    break;
  }
  case "snapshot": {
    const data = snapshotData(state, scope);
    save(state);
    if (jsonFlag) json(data);
    else console.log(data.snapshot);
    break;
  }
  case "press": {
    const selector = rest[0] ?? "";
    const hits = bySelector(state, selector);
    if (hits.length === 0) fail(`Element not found: ${selector}`);
    press(state, hits[0], selector, hits.length); // first on ambiguity
    save(state);
    if (jsonFlag) json({ pressed: hits[0].id, matches: hits.length });
    else console.log("✓ Done");
    break;
  }
  case "fill": {
    const selector = rest[0] ?? "";
    const hits = bySelector(state, selector);
    if (hits.length === 0) fail(`Element not found: ${selector}`);
    fill(state, hits[0], rest[1] ?? "", hits.length); // first on ambiguity
    save(state);
    if (jsonFlag) json({ filled: hits[0].id, matches: hits.length });
    else console.log("✓ Done");
    break;
  }
  case "get": {
    const [what, selector] = rest;
    if (what !== "text" && what !== "value") fail(`unsupported get ${what ?? ""}`);
    const hits = bySelector(state, selector ?? "");
    if (hits.length === 0) fail(`Element not found: ${selector}`);
    const text = what === "value"
      ? (state.values[hits[0].id] ?? "") : hits[0].text;
    if (jsonFlag) json({ [what]: text });
    else console.log(text);
    break;
  }
  case "screenshot": {
    const path = rest[0];
    if (!path) fail("screenshot needs a path");
    mkdirSync(dirname(path), { recursive: true });
    // Minimal PNG signature + marker; content is not a real capture.
    writeFileSync(path, Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from(`fake-screenshot page=${state.page}`),
    ]));
    if (jsonFlag) json({ path });
    else console.log(`✓ Screenshot saved to ${path}`);
    break;
  }
  default:
    fail(`unknown command ${cmd ?? ""}`);
}
