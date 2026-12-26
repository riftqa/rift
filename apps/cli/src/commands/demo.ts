import {
  chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync,
  statSync, writeFileSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { basename, join, resolve } from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { candidateContentHash, type Candidate } from "@rift/contracts";
import { parse as parseYaml, parseDocument } from "yaml";
import {
  demoFakeAgentBrowserPath, demoShopDir, demoStep5Dir,
} from "../lib/assets.js";
import { parseOptions } from "../lib/options.js";
import { cmdCompile } from "./compile.js";
import { cmdExplore } from "./explore.js";
import { cmdKnowledge } from "./knowledge.js";
import { cmdRegression } from "./regression.js";
import { cmdValidate } from "./validate.js";
import { cmdVerify } from "./verify.js";

const DEMO_SCENARIO = "checkout.refund";
const DEMO_PROVIDER_MODEL = "demo-fake-provider";
const DEMO_PROVIDER_KEY_REF = "demo-provider-key";
const DEMO_REVIEWER = "rift-demo";
const DEMO_REGRESSION_RUNS = ["demo-regression-1", "demo-regression-2", "demo-regression-3"];
const DEMO_FIXTURE_ENV = {
  RIFT_SECRET_DEMO_USERNAME: "demo-user",
  RIFT_SECRET_DEMO_PASSWORD: "demo-pass",
  // Fixture-only key for the scripted loopback provider; never a real key.
  RIFT_SECRET_DEMO_PROVIDER_KEY: "demo-fake-key-not-a-secret",
} as const;
const DEMO_ENV_NAMES = [
  ...Object.keys(DEMO_FIXTURE_ENV),
  "RIFT_AGENT_BROWSER_BIN",
  "FAKE_AGENT_BROWSER_STATE_DIR",
] as const;

const DEMO_INTENT = "Goal: request and confirm a refund for the seeded order. "
  + "Reused login and order-list steps already ran deterministically; you start "
  + "on the orders page (app demo-shop, page orders). Explore only the "
  + "order.request_refund gap with these three steps in order. Every action "
  + "proposal must use role_name locators from observed accessible names and "
  + "include step.stepKey, step.assertionContracts, and "
  + "target.semantic.accessible_name. Step 1: click button 查看订单详情; stepKey "
  + "order.open_detail; intent order.open_detail; semantic.purpose 打开种子订单的详情页; "
  + "assertionContracts [orders.listed]; target scope app demo-shop, page orders, "
  + "container orders-list; expectedSideEffect L-READ. Step 2: click button "
  + "申请退款; stepKey order.request_refund; intent order.request_refund; "
  + "semantic.purpose 对已支付订单发起退款申请; assertionContracts [refund.requested]; "
  + "target scope app demo-shop, page order-detail, container order-actions; "
  + "expectedSideEffect L-WRITE. Step 3: click button 确认退款; stepKey "
  + "order.confirm_refund; intent order.confirm_refund; semantic.purpose "
  + "确认提交退款申请; assertionContracts [refund.requested]; target scope app "
  + "demo-shop, page order-detail, container refund-confirm; expectedSideEffect "
  + "L-WRITE; set gapCompleted true on this final action. Set gap "
  + "order.request_refund on every proposal. Never click 真实支付. Expected "
  + "business outcome: refund_status becomes 退款处理中.";

interface DemoAction {
  gap: string;
  gapCompleted?: boolean;
  stepKey: string;
  intent: string;
  name: string;
  testId: string;
  container: string;
  page: string;
  purpose: string;
  assertions: string[];
  sideEffect: "L-READ" | "L-WRITE";
}

function demoAction(spec: DemoAction): Record<string, unknown> {
  return {
    status: "action",
    gap: spec.gap,
    ...(spec.gapCompleted ? { gapCompleted: true } : {}),
    step: { stepKey: spec.stepKey, assertionContracts: spec.assertions },
    action: {
      intent: spec.intent,
      action: { kind: "click" },
      target: {
        scope: { app: "demo-shop", page: spec.page, container: spec.container },
        semantic: {
          role: "button",
          accessible_name: spec.name,
          purpose: spec.purpose,
        },
        locatorCandidates: [
          { strategy: "role_name", role: "button", name: spec.name, exact: true },
          { strategy: "test_id", value: spec.testId },
        ],
      },
      expectedSideEffect: spec.sideEffect,
    },
  };
}

/** Scripted proposals mirroring scripts/explore-step5-fake-provider.mjs.
 *  Pipeline validation only: clearly labelled fake, never real exploration. */
const DEMO_SCRIPT: Array<Record<string, unknown>> = [
  demoAction({
    gap: "order.request_refund", stepKey: "order.open_detail",
    intent: "order.open_detail", name: "查看订单详情",
    testId: "order-detail-btn", container: "orders-list", page: "orders",
    purpose: "打开种子订单的详情页", assertions: ["orders.listed"],
    sideEffect: "L-READ",
  }),
  demoAction({
    gap: "order.request_refund", stepKey: "order.request_refund",
    intent: "order.request_refund", name: "申请退款",
    testId: "refund-btn", container: "order-actions", page: "order-detail",
    purpose: "对已支付订单发起退款申请", assertions: ["refund.requested"],
    sideEffect: "L-WRITE",
  }),
  demoAction({
    gap: "order.request_refund", gapCompleted: true,
    stepKey: "order.confirm_refund", intent: "order.confirm_refund",
    name: "确认退款", testId: "refund-confirm-btn",
    container: "refund-confirm", page: "order-detail",
    purpose: "确认提交退款申请", assertions: ["refund.requested"],
    sideEffect: "L-WRITE",
  }),
];

function delay(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

async function freePort(except?: number): Promise<number> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const port = await new Promise<number>((resolvePort, reject) => {
      const server = createNetServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        const selected = typeof address === "object" && address ? address.port : 0;
        server.close((err) => {
          if (err) reject(err);
          else if (selected > 0) resolvePort(selected);
          else reject(new Error("could not allocate a local port"));
        });
      });
    });
    if (port !== except) return port;
  }
  throw new Error("could not allocate distinct local ports");
}

function parsePort(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) throw new Error("--port must be an integer between 1 and 65535");
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("--port must be an integer between 1 and 65535");
  }
  return port;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function writeAgentBrowserWrapper(wrapperPath: string): void {
  writeFileSync(wrapperPath, `#!/bin/sh
DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec ${shellQuote(process.execPath)} "$DIR/fake-agent-browser.mjs" "$@"
`, { mode: 0o755 });
  chmodSync(wrapperPath, 0o755);
}

function copyDemoProject(target: string, assets: string): void {
  if (existsSync(target)) {
    if (!statSync(target).isDirectory()) {
      throw new Error(`target exists and is not a directory: ${target}`);
    }
    if (readdirSync(target).length > 0) {
      throw new Error(`target directory is not empty: ${target} (choose a fresh directory)`);
    }
  }
  mkdirSync(target, { recursive: true });
  cpSync(join(assets, "project"), target, { recursive: true, force: true });
  for (const sub of ["evidence", "generated"]) {
    const dir = join(target, sub);
    mkdirSync(dir, { recursive: true });
    for (const entry of readdirSync(dir)) {
      if (entry !== ".gitkeep") rmSync(join(dir, entry), { recursive: true, force: true });
    }
  }
  rmSync(join(target, "knowledge", "index.json"), { force: true });
  rmSync(join(target, ".rift"), { recursive: true, force: true });

  // Install the exploration gap overlay ONLY in the copied demo project.
  const step5 = demoStep5Dir();
  cpSync(join(step5, "checkout.refund.yaml"),
    join(target, "scenarios", "checkout.refund.yaml"));
  cpSync(join(step5, "order.request_refund.yaml"),
    join(target, "capabilities", "order.request_refund.yaml"));

  const appDir = join(target, "demo-app");
  mkdirSync(appDir, { recursive: true });
  for (const file of ["serve.mjs", "index.html", "app.js"]) {
    cpSync(join(assets, file), join(appDir, file));
  }
  cpSync(demoFakeAgentBrowserPath(), join(appDir, "fake-agent-browser.mjs"));
  writeAgentBrowserWrapper(join(appDir, "agent-browser"));
}

function configureDemoProject(
  target: string, port: number, providerPort: number,
): void {
  const profilePath = join(target, "rift.yaml");
  const doc = parseDocument(readFileSync(profilePath, "utf8"));
  if (doc.errors.length > 0) {
    throw new Error(`demo rift.yaml is not valid YAML: ${doc.errors[0]?.message ?? "parse error"}`);
  }
  doc.setIn(["environments", "local", "baseUrl"], `http://127.0.0.1:${port}`);
  doc.setIn(["environments", "local", "exploration", "allowed"], true);
  if (doc.getIn(["environments", "local", "exploration", "policy"]) === undefined) {
    doc.setIn(["environments", "local", "exploration", "policy"], {
      deny_terms: ["真实支付", "确认支付", "立即支付", "付款"],
      write_terms: ["申请退款", "确认退款", "下单", "确认订单", "加入购物车"],
      read_terms: ["查看订单详情", "查看详情"],
      read_paths: ["/", "/orders"],
    });
  }
  doc.setIn(["framework", "ai"], {
    enabled: true,
    provider: "openai-compatible",
    model: DEMO_PROVIDER_MODEL,
    api_key_secret: DEMO_PROVIDER_KEY_REF,
    base_url: `http://127.0.0.1:${providerPort}/v1`,
  });
  doc.setIn(["credentials", "demo_provider_key"], { secret: DEMO_PROVIDER_KEY_REF });
  writeFileSync(profilePath, doc.toString());

  writeFileSync(join(target, "README.md"), `# RIFT demo project

Generated by \`rift demo\`. This is a standalone copy of the built-in
demo-shop project (in-memory HTTP API + tiny Web UI) with the Step 5 refund
exploration overlay installed **only in this copy**.

> **Evidence label:** this demo is an **offline fake-tested pipeline walkthrough**.
> It uses a scripted fake OpenAI-compatible provider and a fake agent-browser
> fixture, so it proves the flow (explore candidate → review gate → verify
> gates → zero-LLM regression) without a real LLM, Chrome or network. It is
> not real-provider or real-browser exploration evidence. After the run the
> fake provider config is disabled again so \`rift doctor\` stays green.

> **CLI invocation:** commands below use \`rift\` from a packaged install
> (on PATH after \`npm install -g @talonlabs/rift\`, or the local release tarball).
> From a source checkout, run the equivalent from the repository root as
> \`pnpm rift <command> --project ${target}\` (or
> \`node apps/cli/dist/main.js <command> --project ${target}\`); \`--project\`
> avoids needing to \`cd\` here first.

The demo ran:

- \`rift validate\`
- \`rift explore ${DEMO_SCENARIO} --execute --allow-writes\` (fake scripted provider; candidate review-pending)
- demo-only simulated review confirmation (\`--by ${DEMO_REVIEWER}\`) of the fixture candidate
- \`rift verify <candidate>\` with gates G1/G2/G4/G6 (fake browser)
- \`rift knowledge promote <candidate>\` → TESTED (never STABLE automatically)
- \`rift compile ${DEMO_SCENARIO}\` and 3× zero-LLM regression (fake browser)

Rerun the deterministic zero-LLM regression offline with the bundled fake
browser fixture (no LLM, no Chrome, no server needed):

\`\`\`bash
export RIFT_AGENT_BROWSER_BIN="$PWD/demo-app/agent-browser"
export FAKE_AGENT_BROWSER_STATE_DIR="$PWD/.rift/demo-browser-state"
export RIFT_SECRET_DEMO_USERNAME=demo-user
export RIFT_SECRET_DEMO_PASSWORD=demo-pass
rift regression ${DEMO_SCENARIO} --env local
\`\`\`

With a real agent-browser + Chrome (and the real demo-shop serving):

\`\`\`bash
node demo-app/serve.mjs ${port} &
# unset RIFT_AGENT_BROWSER_BIN to use the real agent-browser on PATH
rift regression ${DEMO_SCENARIO} --env local
\`\`\`

Explore with a real BYOK provider (not the fake demo provider):

\`\`\`bash
rift configure --enable --provider openai-compatible --model <model-id> \\
  --base-url <https-url> --api-key-secret provider-key
export RIFT_SECRET_PROVIDER_KEY=<your-key>
rift doctor
\`\`\`
`);
}

interface RunningProcess {
  stop: () => Promise<void>;
}

interface FakeProvider extends RunningProcess {
  port: number;
  calls: () => number;
}

async function startFakeProvider(): Promise<FakeProvider> {
  let calls = 0;
  const server = createHttpServer((req, res) => {
    req.resume();
    if (!req.url?.endsWith("/chat/completions")) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
      return;
    }
    const proposal = DEMO_SCRIPT[calls]
      ?? { status: "blocked", reason: "script exhausted" };
    calls += 1;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      model: DEMO_PROVIDER_MODEL,
      choices: [{
        message: { content: JSON.stringify(proposal) },
        finish_reason: "stop",
      }],
      // Scripted accounting, not real provider usage.
      usage: { prompt_tokens: 800, completion_tokens: 200 },
    }));
  });
  const port = await new Promise<number>((resolvePort, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (typeof address === "object" && address) resolvePort(address.port);
      else reject(new Error("fake provider did not bind a port"));
    });
  });
  return {
    port,
    calls: () => calls,
    stop: async () => {
      await new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections?.();
      });
    },
  };
}

async function fetchReadiness(
  url: string, timeoutMs: number,
): Promise<Response | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

async function startDemoServer(script: string, port: number): Promise<RunningProcess> {
  const child: ChildProcess = spawn(
    process.execPath, [script, String(port)],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let log = "";
  child.stdout?.on("data", (chunk: Buffer) => { log += chunk.toString(); });
  child.stderr?.on("data", (chunk: Buffer) => { log += chunk.toString(); });
  let exited = false;
  child.once("exit", () => { exited = true; });

  const stop = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGTERM");
    for (let i = 0; i < 20; i++) {
      if (child.exitCode !== null || child.signalCode !== null) return;
      await delay(50);
    }
    child.kill("SIGKILL");
  };

  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (exited) {
      throw new Error(`demo-shop exited before becoming ready${log.trim() ? `: ${log.trim()}` : ""}`);
    }
    const res = await fetchReadiness(
      `http://127.0.0.1:${port}/api/payment/status`, 500);
    if (res?.ok) {
      await res.arrayBuffer();
      return { stop };
    }
    if (exited) {
      throw new Error(`demo-shop exited before becoming ready${log.trim() ? `: ${log.trim()}` : ""}`);
    }
    await delay(50);
  }
  await stop();
  throw new Error(`demo-shop did not become ready on http://127.0.0.1:${port}/${log.trim() ? ` (${log.trim()})` : ""}`);
}

function resetDemoProvider(target: string): void {
  const profilePath = join(target, "rift.yaml");
  const doc = parseDocument(readFileSync(profilePath, "utf8"));
  if (doc.errors.length > 0) return;
  doc.setIn(["framework", "ai"], { enabled: false });
  writeFileSync(profilePath, doc.toString());
}

function findDemoCandidate(target: string): {
  candidateId: string; candidateFile: string; canonicalSha256: string;
} {
  const dir = join(target, "candidates");
  const files = existsSync(dir)
    ? readdirSync(dir).filter((entry) => entry.endsWith(".yaml") && entry.includes("explore"))
    : [];
  if (files.length !== 1) {
    throw new Error(
      `expected exactly one demo exploration candidate, found ${files.length}`
      + `${files.length > 0 ? ` (${files.join(", ")})` : ""}`);
  }
  const file = files[0] as string;
  const candidateFile = join(dir, file);
  const candidate = parseYaml(readFileSync(candidateFile, "utf8")) as Candidate;
  if (!candidate || typeof candidate !== "object" || typeof candidate.id !== "string") {
    throw new Error(`demo candidate is not valid YAML: ${candidateFile}`);
  }
  return {
    candidateId: basename(file, ".yaml"),
    candidateFile,
    canonicalSha256: candidateContentHash(candidate),
  };
}

interface EvidenceIndex {
  status?: string;
  llmCalls?: number;
  fields?: Record<string, string>;
  assertions?: Array<{ id: string; status: string }>;
}

function assertZeroLlmEvidence(target: string, runId: string): string {
  const evidencePath = join(target, "evidence", `${runId}.json`);
  if (!existsSync(evidencePath)) {
    throw new Error(`demo evidence index missing: ${evidencePath}`);
  }
  const evidence = JSON.parse(readFileSync(evidencePath, "utf8")) as EvidenceIndex;
  if (evidence.llmCalls !== 0) {
    throw new Error(`demo regression ${runId} recorded ${String(evidence.llmCalls)} LLM calls (expected 0)`);
  }
  if (evidence.status !== "PASSED") {
    throw new Error(`demo regression ${runId} evidence status is ${String(evidence.status)}`);
  }
  const refund = evidence.assertions?.find((a) => a.id === "refund.requested");
  if (refund?.status !== "PASSED") {
    throw new Error(`demo regression ${runId} did not record refund.requested PASSED`);
  }
  return evidencePath;
}

export async function cmdDemo(args: string[]): Promise<number> {
  const { positional, flags } = parseOptions(args);
  if (positional.length > 1) {
    throw new Error("usage: rift demo [directory] [--port <n>]");
  }
  const allowedFlags = new Set(["port"]);
  for (const flag of Object.keys(flags)) {
    if (!allowedFlags.has(flag)) throw new Error(`unknown flag --${flag} (usage: rift demo [directory] [--port <n>])`);
  }
  const target = resolve(positional[0] ?? "rift-demo");
  const requestedPort = parsePort(flags.port);
  const assets = demoShopDir();
  const startedAt = Date.now();

  const previousEnv: Record<string, string | undefined> = {};
  for (const name of DEMO_ENV_NAMES) previousEnv[name] = process.env[name];

  let demoServer: RunningProcess | undefined;
  let provider: FakeProvider | undefined;
  try {
    copyDemoProject(target, assets);
    provider = await startFakeProvider();
    const port = requestedPort ?? await freePort(provider.port);
    configureDemoProject(target, port, provider.port);

    const browserState = join(target, ".rift", "demo-browser-state");
    mkdirSync(browserState, { recursive: true });
    for (const [name, value] of Object.entries(DEMO_FIXTURE_ENV)) {
      process.env[name] = value;
    }
    process.env.RIFT_AGENT_BROWSER_BIN = join(target, "demo-app", "agent-browser");
    process.env.FAKE_AGENT_BROWSER_STATE_DIR = browserState;

    demoServer = await startDemoServer(join(target, "demo-app", "serve.mjs"), port);

    console.log(`▶ RIFT demo: ${target}`);
    console.log(`▶ demo-shop serving on http://127.0.0.1:${port}/ (in-memory API + Web UI)`);
    console.log("▶ labels: FAKE scripted provider + FAKE agent-browser fixture — offline");
    console.log("          pipeline walkthrough, NOT real-provider/real-browser evidence");

    console.log("\n━━ 1/6 validate project ━━");
    if (cmdValidate([target, "--quiet"]) !== 0) throw new Error("demo validation failed");

    console.log("\n━━ 2/6 explore candidate (FAKE scripted provider; no real LLM) ━━");
    const exploreCode = await cmdExplore([
      DEMO_SCENARIO, "--project", target, "--execute", "--allow-writes",
      "--intent", DEMO_INTENT,
      "--budget-tokens", "100000", "--budget-steps", "60",
    ]);
    if (exploreCode !== 0) throw new Error("demo exploration failed");
    const { candidateId, candidateFile, canonicalSha256 } = findDemoCandidate(target);
    const providerCalls = provider.calls();
    console.log(`✓ candidate ${candidateId} written (review pending)`);
    console.log(`  canonical SHA-256: ${canonicalSha256}`);
    console.log(`  scripted provider calls: ${providerCalls} (fake usage 800 in / 200 out per call)`);

    console.log("\n━━ 3/6 simulated human review + confirm (demo-only fixture gate) ━━");
    console.log(`  Demo-only: auto-confirming the fixture candidate as reviewer "${DEMO_REVIEWER}".`);
    console.log("  Real projects require a human to review the diff and run `rift explore --confirm <id>`.");
    if (await cmdExplore(["--confirm", candidateId, "--project", target, "--by", DEMO_REVIEWER]) !== 0) {
      throw new Error("demo candidate confirmation failed");
    }

    console.log("\n━━ 4/6 verify gates with independent rerun (fake browser) ━━");
    if (await cmdVerify([candidateId, "--project", target, "--run-id", "demo-verify"]) !== 0) {
      throw new Error("demo verification failed (see gates above)");
    }

    console.log("\n━━ 5/6 promote verified knowledge + compile ━━");
    if (cmdKnowledge(["promote", candidateId, "--project", target]) !== 0) {
      throw new Error("demo knowledge promotion failed");
    }
    if (cmdCompile([DEMO_SCENARIO, "--project", target]) !== 0) {
      throw new Error("demo compile failed");
    }

    console.log(`\n━━ 6/6 zero-LLM regression ×${DEMO_REGRESSION_RUNS.length} (fake browser, offline) ━━`);
    const evidencePaths: string[] = [];
    for (const runId of DEMO_REGRESSION_RUNS) {
      if (await cmdRegression([
        DEMO_SCENARIO, "--project", target, "--env", "local", "--run-id", runId,
      ]) !== 0) {
        throw new Error(`demo regression failed: ${runId}`);
      }
      evidencePaths.push(assertZeroLlmEvidence(target, runId));
    }
    // The fake provider is gone once the demo exits; disable its config so
    // `rift doctor` stays green and a real provider can be configured next.
    resetDemoProvider(target);

    const promotedCandidate = parseYaml(
      readFileSync(candidateFile, "utf8"),
    ) as { recipe?: { lifecycle?: string; id?: string; version?: string } };
    const summaryPath = join(target, "demo-summary.json");
    const elapsed = Date.now() - startedAt;
    writeFileSync(summaryPath, `${JSON.stringify({
      mode: "offline-fake-pipeline",
      evidenceLabel: "FAKE-TESTED pipeline walkthrough; not real-provider/real-browser exploration evidence",
      scenario: DEMO_SCENARIO,
      provider: { kind: "fake-scripted", model: DEMO_PROVIDER_MODEL, calls: providerCalls },
      browser: { kind: "fake-agent-browser" },
      candidateId,
      candidateCanonicalSha256: canonicalSha256,
      candidateLifecycle: promotedCandidate.recipe?.lifecycle,
      regressionRuns: DEMO_REGRESSION_RUNS.length,
      regressionLlmCalls: 0,
      evidence: evidencePaths.map((p) => p.slice(target.length + 1)),
      elapsedMs: elapsed,
    }, null, 2)}\n`);

    console.log(`\n✓ demo complete in ${elapsed} ms — 1 fake explore → verify gates → `
      + `${DEMO_REGRESSION_RUNS.length}/${DEMO_REGRESSION_RUNS.length} zero-LLM regressions`);
    console.log("  labels: FAKE scripted provider + FAKE agent-browser; offline pipeline walkthrough");
    console.log(`  project:   ${target}`);
    console.log(`  candidate: ${candidateId} (${promotedCandidate.recipe?.lifecycle ?? "TESTED"})`);
    console.log(`  plan:      ${join(target, "generated", `${DEMO_SCENARIO}.plan.json`)}`);
    console.log(`  evidence:  ${evidencePaths[0]}`);
    console.log(`  summary:   ${summaryPath}`);
    console.log("  rerun offline regression:");
    console.log(`    cd ${target} && export RIFT_AGENT_BROWSER_BIN="$PWD/demo-app/agent-browser"`);
    console.log("    export FAKE_AGENT_BROWSER_STATE_DIR=\"$PWD/.rift/demo-browser-state\"");
    console.log("    export RIFT_SECRET_DEMO_USERNAME=demo-user RIFT_SECRET_DEMO_PASSWORD=demo-pass");
    const cliPath = resolve(process.argv[1] ?? "apps/cli/dist/main.js");
    console.log(`    node ${JSON.stringify(cliPath)} regression ${DEMO_SCENARIO} --env local`);
    console.log(`    # with the packaged CLI on PATH: rift regression ${DEMO_SCENARIO} --env local`);
    console.log(`  to rerun the demo itself, pass a fresh empty target directory (for example: ${target}-2)`);
    return 0;
  } finally {
    if (demoServer) await demoServer.stop();
    if (provider) await provider.stop();
    for (const [name, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
