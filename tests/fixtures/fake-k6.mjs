#!/usr/bin/env node
// Deterministic fake of the k6 CLI for CI (k6 is not installed in the
// sandbox; a real k6 run is unverified). Simulates only the documented
// surface the RIFT performance adapter uses:
//   k6 version | k6 --version          -> "k6 v0.0.0-fake"
//   k6 run --summary-export <file> <script.js>
// Metrics come from env so tests can drive threshold pass/breach:
//   FAKE_K6_P95_MS (120), FAKE_K6_P99_MS (240), FAKE_K6_AVG_MS (60),
//   FAKE_K6_ERROR_RATE (0.001), FAKE_K6_REQUESTS (500),
//   FAKE_K6_EXIT (exit code after writing the summary; 99 = k6 threshold
//   breach). FAKE_K6_LOG, when set, receives one JSON line per invocation
//   with the argv only — env values (which may carry secrets) are never
//   logged.
import {
  appendFileSync, existsSync, mkdirSync, writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);

if (process.env.FAKE_K6_LOG) {
  mkdirSync(dirname(process.env.FAKE_K6_LOG), { recursive: true });
  appendFileSync(process.env.FAKE_K6_LOG, `${JSON.stringify({ args })}\n`);
}

function fail(message) {
  console.error(`fake-k6: ${message}`);
  process.exit(1);
}

function envNumber(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

const [cmd, ...rest] = args;

if (cmd === "version" || cmd === "--version") {
  console.log("k6 v0.0.0-fake");
  process.exit(0);
}

if (cmd !== "run") fail(`unknown command ${cmd ?? ""}`);

let summaryPath;
let scriptPath;
for (let i = 0; i < rest.length; i++) {
  const arg = rest[i];
  if (arg === "--summary-export") summaryPath = rest[++i];
  else if (arg.startsWith("--summary-export=")) {
    summaryPath = arg.slice("--summary-export=".length);
  } else if (!arg.startsWith("--") && scriptPath === undefined) scriptPath = arg;
}
if (!scriptPath) fail("run needs a script path");
if (!existsSync(scriptPath)) fail(`script not found: ${scriptPath}`);
if (!summaryPath) fail("run needs --summary-export <file>");

const p95 = envNumber("FAKE_K6_P95_MS", 120);
const p99 = envNumber("FAKE_K6_P99_MS", 240);
const avg = envNumber("FAKE_K6_AVG_MS", 60);
const errorRate = envNumber("FAKE_K6_ERROR_RATE", 0.001);
const requests = envNumber("FAKE_K6_REQUESTS", 500);
const fails = Math.round(requests * errorRate);
const passes = requests - fails;

// Real k6 nests numbers under `values`; flat copies are included too so
// tolerant parsers of either shape read the same numbers.
const summary = {
  metrics: {
    http_req_duration: {
      type: "trend", contains: "time",
      avg, min: avg / 2, med: avg * 0.9, max: p99 * 1.5,
      "p(90)": (avg + p95) / 2, "p(95)": p95, "p(99)": p99,
      values: {
        avg, min: avg / 2, med: avg * 0.9, max: p99 * 1.5,
        "p(90)": (avg + p95) / 2, "p(95)": p95, "p(99)": p99,
      },
    },
    http_req_failed: {
      type: "rate", rate: errorRate, passes, fails,
      values: { rate: errorRate, passes, fails },
    },
    http_reqs: {
      type: "counter", count: requests, rate: requests / 30,
      values: { count: requests, rate: requests / 30 },
    },
    checks: {
      type: "rate", rate: 1 - errorRate, passes, fails,
      values: { rate: 1 - errorRate, passes, fails },
    },
  },
};

mkdirSync(dirname(summaryPath), { recursive: true });
writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
console.log(`fake-k6: ran ${scriptPath} (${requests} requests)`);

const exit = envNumber("FAKE_K6_EXIT", 0);
process.exit(exit);
