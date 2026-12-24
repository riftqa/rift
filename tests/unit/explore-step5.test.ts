import {
  execFile, execFileSync, spawn, spawnSync, type ChildProcess,
} from "node:child_process";
import {
  cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync,
  readFileSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
import {
  AgentBrowserExplorationSession, createProviderFromConfig,
  generateExploreCandidates, pendingAssertionContractFile,
} from "../../packages/explorer/src/index.js";
import { validate } from "../../packages/schema/src/index.js";
import { createRequire } from "node:module";
// yaml is an apps/cli dependency; resolve it there.
interface ParsedYaml {
  [key: string]: unknown;
  id?: string;
  implementations?: unknown;
  assertions?: string[];
  assertionContracts?: string[];
  review?: { status: string };
  steps?: Array<{
    action?: {
      extract?: Record<string, { strategy: string; value: string }>;
    };
  }>;
}
const { parse, stringify } = createRequire(
  resolve("apps/cli/package.json"))("yaml") as {
  parse: (text: string) => ParsedYaml;
  stringify: (value: unknown) => string;
};

const CLI = "apps/cli/dist/main.js";
const EXAMPLE = resolve("examples/demo-shop/project");
const STEP5 = resolve("examples/demo-shop/step5");

function runCli(args: string[]): { code: number; out: string } {
  try {
    return {
      code: 0,
      out: execFileSync("node", [CLI, ...args], { encoding: "utf8" }),
    };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, out: `${err.stdout}${err.stderr}` };
  }
}

describe("Step 5 refund fixture + scenario intent", () => {
  it("intent validates; resolve reuses login/orders, refund is the gap", () => {
    const scenario = parse(readFileSync(
      join(STEP5, "checkout.refund.yaml"), "utf8"));
    expect(validate("scenario", scenario).valid).toBe(true);
    const capability = parse(readFileSync(
      join(STEP5, "order.request_refund.yaml"), "utf8"));
    expect(validate("capability", capability).valid).toBe(true);
    // Declaration only: no recipe knowledge pre-created.
    expect(capability.implementations).toBeUndefined();

    const base = mkdtempSync(join(tmpdir(), "rift-step5-"));
    const project = join(base, "project");
    cpSync(EXAMPLE, project, { recursive: true });
    copyFileSync(join(STEP5, "checkout.refund.yaml"),
      join(project, "scenarios/checkout.refund.yaml"));
    copyFileSync(join(STEP5, "order.request_refund.yaml"),
      join(project, "capabilities/order.request_refund.yaml"));
    expect(runCli(["validate", project]).code).toBe(0);
    const resolved = runCli(
      ["knowledge", "resolve", "checkout.refund", "--project", project]);
    expect(resolved.out).toContain("reused identity.login");
    expect(resolved.out).toContain("reused account.view_orders");
    expect(resolved.out).toContain("gap order.request_refund [missing_recipe]");
    // Dry-run displays declared planned writes, writes nothing.
    const dry = runCli(["explore", "checkout.refund",
      "--project", project, "--allow-writes"]);
    expect(dry.code, dry.out).toBe(0);
    expect(dry.out).toContain("plannedWrites (2");
    expect(dry.out).toContain("申请退款");
    expect(dry.out).toContain("dry-run");
  });

  it("candidate step extracts pending-contract evidence fields", () => {
    const [g] = generateExploreCandidates({
      scenarioId: "checkout.refund",
      explorationId: "exp-step5-test",
      exploredAt: "2026-12-20T00:00:00.000Z",
      provider: "openai-compatible", model: "test-model",
      environment: "local", sideEffectLevel: "L-WRITE",
      draftSteps: [{
        stepKey: "order.confirm_refund", gap: "order.request_refund",
        intent: "order.confirm_refund",
        scope: { app: "demo-shop", page: "order-detail", container: "refund-confirm" },
        semantic: {
          role: "button", accessible_name: "确认退款",
          purpose: "确认提交退款申请",
        },
        locatorCandidates: [
          { strategy: "role_name", role: "button", name: "确认退款", exact: true },
        ],
        action: { kind: "click" },
        assertionContracts: ["refund.requested"],
      }],
      gapRecords: [],
      exploredGaps: ["order.request_refund"],
      completedGaps: ["order.request_refund"],
      explorationStatus: "completed",
      reuseDecisions: [],
      reusedCapabilities: ["identity.login", "account.view_orders"],
      budget: { tokens: 100_000, steps: 60, wallClockMs: 900_000 },
      cost: {
        tokens: 3000, inputTokens: 2400, outputTokens: 600,
        estimatedTokens: 0, steps: 3, wallClockMs: 5000,
        providerCalls: 3, providerFailures: 0, actionsExecuted: 3,
        actionsDenied: 0, actionsPaused: 0,
      },
      existingAssertionKinds: {},
      scenarioAssertions: ["identity.authenticated", "orders.listed"],
      assertionSpecs: {
        "refund.requested": {
          kind: "business_state",
          expected: { entity: "refund", state: "退款处理中" },
          evidenceRequired: ["refund_status"],
        },
      },
    });
    const step = g?.candidate.recipe.steps[0];
    expect(step?.action?.extract).toEqual({
      refund_status: { strategy: "test_id", value: "refund-status" },
    });
    expect(g?.pendingAssertionContracts[0]?.contract.expected)
      .toEqual({ entity: "refund", state: "退款处理中" });
  });

  it("session resume does not re-open baseUrl (setup state preserved)", async () => {
    const calls: string[][] = [];
    const session = new AgentBrowserExplorationSession({
      resumeExistingSession: true,
      runCommand: async (args) => {
        calls.push(args);
        if (args.includes("url")) {
          return {
            code: 0, stderr: "",
            stdout: JSON.stringify({
              success: true, data: { url: "http://127.0.0.1:4173/" },
            }),
          };
        }
        return { code: 0, stdout: "{}", stderr: "" };
      },
    });
    await session.start({
      explorationId: "exp-resume-test", scenarioId: "checkout.refund",
      environment: "local", baseUrl: "http://127.0.0.1:4173",
      scenarioAuthorization: "L-WRITE",
      budget: { tokens: 1000, steps: 10, wallClockMs: 60_000 },
    });
    expect(calls.some((a) => a.includes("open"))).toBe(false);
    expect(calls.some((a) => a.includes("url"))).toBe(true);
  });

  it("framework.ai.base_url reaches the provider endpoint", async () => {
    let seenUrl = "";
    const provider = createProviderFromConfig(
      {
        enabled: true, provider: "openai-compatible", model: "m",
        api_key_secret: "step5-provider-key",
        base_url: "http://127.0.0.1:4319/v1",
      },
      {
        env: { RIFT_SECRET_STEP5_PROVIDER_KEY: "test-key" },
        fetchImpl: async (url) => {
          seenUrl = String(url);
          return new Response(JSON.stringify({
            model: "m",
            choices: [{ message: { content: "{\"status\":\"done\"}" } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }), { status: 200, headers: { "content-type": "application/json" } });
        },
      });
    await provider.complete({
      system: "s", messages: [], maxTokens: 10, timeoutMs: 1000,
    });
    expect(seenUrl).toBe("http://127.0.0.1:4319/v1/chat/completions");
    // Non-loopback HTTP endpoint still refused (BYOK safety).
    expect(() => createProviderFromConfig(
      {
        enabled: true, model: "m", api_key_secret: "k",
        base_url: "http://evil.example/v1",
      },
      { env: { RIFT_SECRET_K: "test-key" } })).toThrow(/HTTPS/);
  });
});

describe("Step 5 demo-shop refund API fixture", () => {
  let server: ChildProcess | undefined;
  afterAll(() => { server?.kill(); });

  it("POST /api/orders/:id/refund is idempotent business evidence", async () => {
    const port = 4317;
    server = spawn("node",
      [resolve("examples/demo-shop/serve.mjs"), String(port)],
      { stdio: "ignore" });
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 30; i++) {
      try {
        const r = await fetch(`${base}/`);
        if (r.ok) break;
      } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 200));
    }
    const headers = { authorization: "Bearer demo-token-001" };
    const first = await fetch(`${base}/api/orders/ORD-HISTORY-001/refund`,
      { method: "POST", headers });
    expect(first.status).toBe(200);
    const body = await first.json() as Record<string, unknown>;
    expect(body.refund_status).toBe("退款处理中");
    const second = await fetch(`${base}/api/orders/ORD-HISTORY-001/refund`,
      { method: "POST", headers });
    expect((await second.json() as Record<string, unknown>).refund_status)
      .toBe("退款处理中");
    const missing = await fetch(`${base}/api/orders/NOPE/refund`,
      { method: "POST", headers });
    expect(missing.status).toBe(404);
    const unauth = await fetch(`${base}/api/orders/ORD-HISTORY-001/refund`,
      { method: "POST" });
    expect(unauth.status).toBe(401);
  });
});

describe("PR #12 P1-1 refund assertion reaches final regression", () => {
  it("confirm installs pending contract, then attaches it to scenario", () => {
    const base = mkdtempSync(join(tmpdir(), "rift-step5-confirm-"));
    const project = join(base, "project");
    cpSync(EXAMPLE, project, { recursive: true });
    copyFileSync(join(STEP5, "checkout.refund.yaml"),
      join(project, "scenarios/checkout.refund.yaml"));
    copyFileSync(join(STEP5, "order.request_refund.yaml"),
      join(project, "capabilities/order.request_refund.yaml"));
    // Ordering: before confirm the contract does not exist and the
    // scenario must not reference it (validate would fail).
    expect(existsSync(join(project, "assertions/refund.requested.yaml")))
      .toBe(false);
    const before = parse(readFileSync(
      join(project, "scenarios/checkout.refund.yaml"), "utf8"));
    expect(before.assertions).toEqual(
      ["identity.authenticated", "orders.listed"]);

    const [g] = generateExploreCandidates({
      scenarioId: "checkout.refund",
      explorationId: "exp-step5-confirm",
      exploredAt: "2026-12-20T00:00:00.000Z",
      provider: "fake", model: "fake-1", environment: "local",
      sideEffectLevel: "L-WRITE",
      draftSteps: [{
        stepKey: "order.confirm_refund", gap: "order.request_refund",
        intent: "order.confirm_refund",
        scope: { app: "demo-shop", page: "order-detail", container: "refund-confirm" },
        semantic: {
          role: "button", accessible_name: "确认退款",
          purpose: "确认提交退款申请",
        },
        locatorCandidates: [
          { strategy: "role_name", role: "button", name: "确认退款", exact: true },
        ],
        action: { kind: "click" },
        assertionContracts: ["refund.requested"],
      }],
      gapRecords: [],
      exploredGaps: ["order.request_refund"],
      completedGaps: ["order.request_refund"],
      explorationStatus: "completed",
      reuseDecisions: [],
      reusedCapabilities: ["identity.login", "account.view_orders"],
      budget: { tokens: 100_000, steps: 60, wallClockMs: 900_000 },
      cost: {
        tokens: 3000, inputTokens: 2400, outputTokens: 600,
        estimatedTokens: 0, steps: 3, wallClockMs: 5000,
        providerCalls: 3, providerFailures: 0, actionsExecuted: 3,
        actionsDenied: 0, actionsPaused: 0,
      },
      existingAssertionKinds: {},
      scenarioAssertions: ["identity.authenticated", "orders.listed"],
      assertionSpecs: {
        "refund.requested": {
          kind: "business_state",
          expected: { entity: "refund", state: "退款处理中" },
          evidenceRequired: ["refund_status"],
        },
      },
    });
    const candidate = g?.candidate as { id: string };
    writeFileSync(join(project, "candidates", `${candidate.id}.yaml`),
      stringify(candidate));
    const snapshotPath = join(
      project, ".rift/candidate-drafts", `${candidate.id}.json`);
    mkdirSync(join(project, ".rift/candidate-drafts"), { recursive: true });
    writeFileSync(snapshotPath, JSON.stringify(g?.draftSnapshot));
    const pendingRel = pendingAssertionContractFile(
      candidate.id, "refund.requested");
    mkdirSync(join(project, ".rift/pending-assertions", candidate.id),
      { recursive: true });
    writeFileSync(join(project, pendingRel),
      stringify(g?.pendingAssertionContracts[0]?.contract));

    const confirmed = runCli(["explore", "--confirm", candidate.id,
      "--project", project, "--by", "yi-test"]);
    expect(confirmed.code, confirmed.out).toBe(0);
    expect(confirmed.out).toContain(
      "installed assertion contract refund.requested");
    expect(confirmed.out).toContain(
      "scenario checkout.refund: assertions += refund.requested");
    expect(existsSync(join(project, "assertions/refund.requested.yaml")))
      .toBe(true);
    const scenario = parse(readFileSync(
      join(project, "scenarios/checkout.refund.yaml"), "utf8"));
    expect(scenario.assertions).toEqual([
      "identity.authenticated", "orders.listed", "refund.requested",
    ]);
    const capability = parse(readFileSync(
      join(project, "capabilities/order.request_refund.yaml"), "utf8"));
    expect(capability.assertionContracts).toEqual(["refund.requested"]);
    const record = JSON.parse(readFileSync(join(
      project, ".rift/confirmations", `${candidate.id}.json`), "utf8"));
    expect(record.candidate_id).toBe(candidate.id);
    expect(record.reviewed_by).toBe("yi-test");
    expect(record.reviewed_at).toBeTruthy();
    expect(record.tool_version).toBeTruthy();
    expect(record.confirmed_content_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(runCli(["validate", project]).code).toBe(0);
  });
});

describe("PR #12 P1-2 two-stage candidate-specific harness (fake)", () => {
  it("Stage A stops pending; Stage B resumes exact candidate; "
    + "missing/wrong refund_status fails regression", async () => {
    const base = mkdtempSync(join(tmpdir(), "rift-step5-two-stage-"));
    const workdir = join(base, "work");
    const stateDir = join(base, "fake-state");
    const env = {
      ...process.env,
      STEP5_FAKE_PROVIDER: "1",
      SKIP_AGENT_BROWSER_INSTALL: "1",
      AGENT_BROWSER_BIN: resolve("tests/fixtures/fake-agent-browser.mjs"),
      FAKE_AGENT_BROWSER_STATE_DIR: stateDir,
      PORT: "44273",
      STEP5_FAKE_PROVIDER_PORT: "44419",
    };
    const runHarness = async (extra: Record<string, string>) => {
      // Async exec keeps the vitest worker event loop responsive while the
      // nested shell harness runs (a synchronous spawn >60s can surface as
      // "Timeout calling onTaskUpdate" even when every assertion passes).
      try {
        const { stdout, stderr } = await execFileAsync(
          "bash", ["scripts/explore-step5.sh"], {
            encoding: "utf8", env: { ...env, ...extra },
            timeout: 240_000, maxBuffer: 32 * 1024 * 1024,
          });
        return { code: 0, out: `${stdout}${stderr}` };
      } catch (e) {
        const err = e as { code?: number | string; stdout?: string; stderr?: string };
        return {
          code: typeof err.code === "number" ? err.code : 1,
          out: `${err.stdout ?? ""}${err.stderr ?? ""}`,
        };
      }
    };

    // Stage A: explore only, stop review-pending.
    const stageA = await runHarness({ STEP5_WORKDIR: workdir });
    expect(stageA.code, stageA.out).toBe(0);
    expect(stageA.out).toContain("STOPPED at human confirmation gate");
    const stageAManifest = JSON.parse(
      readFileSync(join(workdir, "stage-a.json"), "utf8"));
    const candidateId = stageAManifest.candidate_id as string;
    const reviewedSha = stageAManifest.candidate_canonical_sha256 as string;
    const project = join(workdir, "project");
    const candidate = parse(readFileSync(
      join(project, "candidates", `${candidateId}.yaml`), "utf8"));
    expect(candidate.review?.status).toBe("pending");
    expect(existsSync(join(
      project, ".rift/confirmations", `${candidateId}.json`))).toBe(false);
    const scenarioBefore = parse(readFileSync(
      join(project, "scenarios/checkout.refund.yaml"), "utf8"));
    expect(scenarioBefore.assertions).toEqual(
      ["identity.authenticated", "orders.listed"]);

    // Wrong reviewed hash: Stage B refuses, candidate stays pending.
    const wrongHash = await runHarness({
      STEP5_RESUME_WORKDIR: workdir,
      STEP5_CANDIDATE_ID: candidateId,
      STEP5_CANDIDATE_SHA256: "0".repeat(64),
      STEP5_REVIEWED_BY: "yi-test",
    });
    expect(wrongHash.code).not.toBe(0);
    expect(wrongHash.out).toContain("changed after review");
    expect(parse(readFileSync(
      join(project, "candidates", `${candidateId}.yaml`), "utf8"))
      .review?.status).toBe("pending");

    // Stage B: exact candidate, no re-exploration.
    const stageB = await runHarness({
      STEP5_RESUME_WORKDIR: workdir,
      STEP5_CANDIDATE_ID: candidateId,
      STEP5_CANDIDATE_SHA256: reviewedSha,
      STEP5_REVIEWED_BY: "yi-test",
    });
    expect(stageB.code, stageB.out).toBe(0);
    expect(stageB.out).toContain("no re-exploration");
    expect(stageB.out).toContain(
      "refund.requested PASSED in all 10 regressions");
    const summary = JSON.parse(
      readFileSync(join(workdir, "step5-summary.json"), "utf8"));
    expect(summary.candidate).toBe(candidateId);
    expect(summary.fakeProvider).toBe(true);
    const scenario = parse(readFileSync(
      join(project, "scenarios/checkout.refund.yaml"), "utf8"));
    expect(scenario.assertions).toEqual([
      "identity.authenticated", "orders.listed", "refund.requested",
    ]);
    const plan = JSON.parse(readFileSync(
      join(project, "generated/checkout.refund.plan.json"), "utf8"));
    expect(plan.assertions).toEqual(scenario.assertions);
    const index = JSON.parse(readFileSync(
      join(project, "evidence/step5-regression-01.json"), "utf8"));
    expect(index.llmCalls).toBe(0);
    expect(index.fields.refund_status).toBe("退款处理中");
    expect(index.assertions.find(
      (a: Record<string, string>) => a.id === "refund.requested")?.status)
      .toBe("PASSED");
    const record = JSON.parse(readFileSync(join(
      project, ".rift/confirmations", `${candidateId}.json`), "utf8"));
    expect(record).toMatchObject({
      candidate_id: candidateId,
      confirmed_content_sha256: reviewedSha,
      reviewed_by: "yi-test",
    });
    expect(record.reviewed_at).toBeTruthy();
    expect(record.tool_version).toBeTruthy();

    // Negative regression variants: real execution, no forged
    // evidence. Removing the refund_status extract makes the field
    // missing; extracting the order id makes it the wrong value.
    // Both must fail on refund.requested specifically.
    const variants: Array<{
      name: string; mutate: (recipe: ParsedYaml) => void;
    }> = [
      {
        name: "missing",
        mutate: (recipe) => {
          for (const step of recipe.steps ?? []) {
            if (step.action?.extract?.refund_status) {
              delete step.action.extract.refund_status;
            }
          }
        },
      },
      {
        name: "wrong",
        mutate: (recipe) => {
          for (const step of recipe.steps ?? []) {
            if (step.action?.extract?.refund_status) {
              step.action.extract.refund_status = {
                strategy: "test_id", value: "detail-order-id",
              };
            }
          }
        },
      },
    ];
    for (const variant of variants) {
      const variantProject = join(base, `project-${variant.name}`);
      cpSync(project, variantProject, { recursive: true });
      const recipePath = join(
        variantProject, "recipes/order.request_refund.web.yaml");
      const recipe = parse(readFileSync(recipePath, "utf8"));
      variant.mutate(recipe);
      writeFileSync(recipePath, stringify(recipe));
      const runId = `step5-negative-${variant.name}`;
      const r = spawnSync("node", [CLI, "regression", "checkout.refund",
        "--project", variantProject, "--run-id", runId], {
        encoding: "utf8",
        env: {
          ...env,
          RIFT_AGENT_BROWSER_BIN: env.AGENT_BROWSER_BIN,
          FAKE_AGENT_BROWSER_STATE_DIR: join(base, `state-${variant.name}`),
          RIFT_SECRET_DEMO_USERNAME: "demo-user",
          RIFT_SECRET_DEMO_PASSWORD: "demo-pass",
        },
        timeout: 120_000,
      });
      const out = `${r.stdout}${r.stderr}`;
      expect(r.status, out).not.toBe(0);
      expect(out).toContain("assertion refund.requested");
      const variantIndex = JSON.parse(readFileSync(
        join(variantProject, "evidence", `${runId}.json`), "utf8"));
      expect(variantIndex.assertions.find(
        (a: Record<string, string>) => a.id === "refund.requested")
        ?.status).toBe("FAILED");
      if (variant.name === "missing") {
        expect(variantIndex.fields.refund_status).toBeUndefined();
      } else {
        expect(variantIndex.fields.refund_status).toBe("ORD-HISTORY-001");
      }
    }
  }, 300_000);
});
