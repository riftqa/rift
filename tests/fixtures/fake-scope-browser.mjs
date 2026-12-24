#!/usr/bin/env node
// Minimal deterministic fake agent-browser for the scope_semantic contract
// test (no Chrome/network). Models a two-article feed where the favorite
// button label changes from "( 0 )" to "( 1 )" after it is clicked.
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const stateDir = process.env.FAKE_SCOPE_STATE_DIR
  ?? join(tmpdir(), "rift-fake-scope-browser");
mkdirSync(stateDir, { recursive: true });
const statePath = join(stateDir, "state.json");
const logPath = join(stateDir, "commands.jsonl");
const argv = process.argv.slice(2);
let session = "default";
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--session") session = argv[++i];
  else args.push(argv[i]);
}
const key = `${statePath}.${session}`;
function load() {
  if (existsSync(key)) return JSON.parse(readFileSync(key, "utf8"));
  return { url: "http://127.0.0.1:4100/#/", clicked: false, clicks: [] };
}
function save(s) { writeFileSync(key, JSON.stringify(s)); }
function log(entry) { appendFileSync(logPath, `${JSON.stringify({ session, ...entry })}\n`); }
function json(data) {
  console.log(JSON.stringify({ success: true, data, error: null }));
}

const state = load();
const duplicate = process.env.FAKE_SCOPE_DUPLICATE === "1";
const alphaTitle = "Alpha article anchor";
const betaTitle = duplicate ? "Alpha article anchor" : "Beta article anchor";
const alphaName = state.clicked ? "( 1 )" : "( 0 )";
const tree = `
- main
  - generic
    - generic
      - link "scope-user" [ref=e13]
      - button "( 0 )" [ref=e14]
    - link "${betaTitle} d Read more..." [ref=e9]
      - heading "${betaTitle}" [level=1, ref=e15]
  - generic
    - generic
      - link "scope-user" [ref=e16]
      - button "${alphaName}" [ref=e17]
    - link "${alphaTitle} d Read more..." [ref=e10]
      - heading "${alphaTitle}" [level=1, ref=e18]
`;
const refs = {
  e13: { role: "link", name: "scope-user" },
  e14: { role: "button", name: "( 0 )" },
  e9: { role: "link", name: `${betaTitle} d Read more...` },
  e15: { role: "heading", name: betaTitle },
  e16: { role: "link", name: "scope-user" },
  e17: { role: "button", name: alphaName },
  e10: { role: "link", name: `${alphaTitle} d Read more...` },
  e18: { role: "heading", name: alphaTitle },
};

if (args[0] === "--version") {
  console.log("agent-browser 0.45.1");
} else if (args[0] === "snapshot") {
  json({ refs, snapshot: tree });
} else if (args[0] === "open") {
  state.url = args[1] ?? state.url;
  save(state);
  console.log("ok");
} else if (args[0] === "get" && args[1] === "url") {
  json({ url: state.url });
} else if (args[0] === "click") {
  const target = args[1] ?? "";
  log({ cmd: "click", target });
  state.clicks.push(target);
  if (target === "@e17") state.clicked = true;
  save(state);
  console.log("ok");
} else if (args[0] === "get" && args[1] === "text") {
  const target = args[2] ?? "";
  json({ text: target === "@e17" ? alphaName : "( 0 )" });
} else if (args[0] === "screenshot") {
  const shot = args[1] ?? join(stateDir, "final.png");
  writeFileSync(shot, "png");
  json({ path: shot });
} else {
  console.log("ok");
}
log({ cmd: args.join(" ") });
