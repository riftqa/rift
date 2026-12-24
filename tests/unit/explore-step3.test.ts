import { execFileSync } from "node:child_process";
import {
  existsSync, mkdtempSync, readFileSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AgentBrowserExplorationSession,
  BudgetExceededError,
  ExplorationBudget,
  OpenAiCompatibleProvider,
  type ProviderError,
  TraceRecorder,
  createProviderFromConfig,
  exportEvidenceBundle,
  runExploration,
  type ExploreAction,
  type ExploreContext,
  type LlmProvider,
  type PlannedAction,
  type ProviderRequest,
  type ProviderResponse,
} from "../../packages/explorer/src/index.js";

const FAKE = resolve("tests/fixtures/fake-agent-browser.mjs");

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("Step 3 provider adapter (mock HTTP, no real key)", () => {
  it("structured output, usage accounting, BYOK header", async () => {
    let seenAuth = "";
    let seenBody: Record<string, unknown> = {};
    const provider = new OpenAiCompatibleProvider({
      model: "test-model",
      apiKey: "sk-test-not-real",
      fetchImpl: async (_url, init) => {
        seenAuth = String(
          ((init?.headers ?? {}) as Record<string, string>).authorization);
        seenBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse(200, {
          model: "test-model",
          choices: [{
            message: { content: JSON.stringify({ status: "done" }) },
            finish_reason: "stop",
          }],
          usage: { prompt_tokens: 120, completion_tokens: 30 },
        });
      },
    });
    const response = await provider.complete({
      system: "sys",
      messages: [{ role: "user", content: "go" }],
      responseSchema: { type: "object" },
      maxTokens: 500,
      timeoutMs: 5_000,
    });
    expect(seenAuth).toBe("Bearer sk-test-not-real");
    expect(seenBody.response_format).toBeDefined();
    expect(response.structured).toEqual({ status: "done" });
    expect(response.usage).toEqual({ inputTokens: 120, outputTokens: 30 });
  });

  it("error taxonomy: auth not retried, rate limit retried, invalid JSON", async () => {
    let calls = 0;
    const auth = new OpenAiCompatibleProvider({
      model: "m", apiKey: "k", sleep: async () => undefined,
      fetchImpl: async () => { calls += 1; return jsonResponse(401, { error: { message: "bad key" } }); },
    });
    await expect(auth.complete({
      system: "s", messages: [], maxTokens: 10, timeoutMs: 1_000,
    })).rejects.toMatchObject({ kind: "AUTH" });
    expect(calls).toBe(1);

    calls = 0;
    const limited = new OpenAiCompatibleProvider({
      model: "m", apiKey: "k", sleep: async () => undefined,
      fetchImpl: async () => {
        calls += 1;
        if (calls < 3) return jsonResponse(429, { error: { message: "slow down" } });
        return jsonResponse(200, {
          choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        });
      },
    });
    const ok = await limited.complete({
      system: "s", messages: [], maxTokens: 10, timeoutMs: 1_000,
    });
    expect(ok.content).toBe("ok");
    expect(calls).toBe(3);

    const invalid = new OpenAiCompatibleProvider({
      model: "m", apiKey: "k",
      fetchImpl: async () => jsonResponse(200, {
        choices: [{ message: { content: "not json" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 5, completion_tokens: 2 },
      }),
    });
    const err = await invalid.complete({
      system: "s", messages: [], responseSchema: { type: "object" },
      maxTokens: 10, timeoutMs: 1_000,
    }).catch((e: unknown) => e) as ProviderError;
    expect(err.kind).toBe("INVALID_RESPONSE");
    expect(err.usage).toEqual({ inputTokens: 5, outputTokens: 2 });
  });

  it("no-content response retains provider usage and finish/reasoning detail", async () => {
    let calls = 0;
    const provider = new OpenAiCompatibleProvider({
      model: "m", apiKey: "k",
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse(200, {
          choices: [{
            message: {
              role: "assistant", content: null,
              reasoning_content: "thinking only",
            },
            finish_reason: "length",
          }],
          usage: { prompt_tokens: 120, completion_tokens: 2_000 },
        });
      },
    });
    const err = await provider.complete({
      system: "s", messages: [{ role: "user", content: "go" }],
      maxTokens: 2_000, timeoutMs: 1_000,
    }).catch((e: unknown) => e) as ProviderError;
    expect(calls).toBe(1);
    expect(err.kind).toBe("INVALID_RESPONSE");
    expect(err.message).toContain("finish_reason=length");
    expect(err.message).toContain("reasoning_content only");
    // Provider-reported usage survives the error (no zero/under-count).
    expect(err.usage).toEqual({ inputTokens: 120, outputTokens: 2_000 });
  });

  it("config factory resolves BYOK secret ref, never leaks value", () => {
    expect(() => createProviderFromConfig(
      { enabled: false, model: "m", api_key_secret: "llm-key" },
      { env: {} },
    )).toThrow(/not true/);
    expect(() => createProviderFromConfig(
      { enabled: true, model: "m", api_key_secret: "llm-key" },
      { env: {} },
    )).toThrow(/llm-key.*not set/);
    const provider = createProviderFromConfig(
      { enabled: true, provider: "openai-compatible", model: "m", api_key_secret: "llm-key" },
      { env: { RIFT_SECRET_LLM_KEY: "sk-hidden" } },
    );
    expect(provider.modelId).toBe("m");
    expect(JSON.stringify(provider)).not.toContain("sk-hidden");
  });
});

describe("Step 3 budget", () => {
  it("token/step/wall-clock/retry ceilings and failure accounting", () => {
    let now = 0;
    const budget = new ExplorationBudget(
      { tokens: 100, steps: 2, wallClockMs: 1_000, maxAttemptsPerStep: 1 },
      { now: () => now });
    budget.recordProviderCall({ inputTokens: 60, outputTokens: 40 }, true);
    expect(budget.cost().providerFailures).toBe(1);
    expect(() => budget.assertWithinBudget()).toThrow(BudgetExceededError);

    const steps = new ExplorationBudget({ steps: 5, maxAttemptsPerStep: 1 });
    steps.recordStep("a");
    expect(() => steps.recordStep("a")).toThrow(/attempts/);

    const clock = new ExplorationBudget(
      { wallClockMs: 10 }, { now: () => now });
    now = 11;
    expect(() => clock.assertWithinBudget()).toThrow(/wall_clock/);
  });
});

function fakeSession(
  stateDir: string,
  plannedActions: PlannedAction[],
  recorder?: TraceRecorder,
  rules?: { denyTerms?: string[]; writeTerms?: string[]; readTerms?: string[] },
): AgentBrowserExplorationSession {
  return new AgentBrowserExplorationSession({
    plannedActions,
    policyRules: {
      denyTerms: rules?.denyTerms ?? ["确认支付", "真实支付"],
      writeTerms: rules?.writeTerms ?? ["登录"],
      readTerms: rules?.readTerms ?? ["查看订单"],
    },
    ...(recorder ? { traceRecorder: recorder } : {}),
    runCommand: async (args) => {
      try {
        const stdout = execFileSync("node", [FAKE, ...args], {
          encoding: "utf8",
          env: { ...process.env, FAKE_AGENT_BROWSER_STATE_DIR: stateDir },
        });
        return { code: 0, stdout, stderr: "" };
      } catch (e) {
        const err = e as { stdout?: string; stderr?: string; status?: number };
        return {
          code: err.status ?? 1,
          stdout: err.stdout ?? "",
          stderr: err.stderr ?? "",
        };
      }
    },
  });
}

const CONTEXT: ExploreContext = {
  explorationId: "exp-test-001",
  scenarioId: "identity.login_explore",
  environment: "local",
  baseUrl: "http://127.0.0.1:4173/",
  scenarioAuthorization: "L-WRITE",
  budget: { tokens: 100_000, steps: 60, wallClockMs: 900_000 },
};

function fillAction(
  intent: string, name: string, testId: string, literal: string,
): ExploreAction {
  return {
    intent,
    action: { kind: "fill" },
    target: {
      scope: { app: "demo-shop", page: "login", container: "login-form" },
      semantic: { role: "textbox", accessible_name: name, purpose: intent },
      locatorCandidates: [
        { strategy: "role_name", role: "textbox", name, exact: true },
        { strategy: "test_id", value: testId },
      ],
    },
    input: { literal },
    expectedSideEffect: "L-WRITE",
  };
}

describe("Step 3 session over fake agent-browser (not a real browser)", () => {
  it("observe strips refs; policy-gated fill/click execute; deny stops", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "rift-explore-state-"));
    const projectRoot = mkdtempSync(join(tmpdir(), "rift-explore-proj-"));
    const recorder = new TraceRecorder({
      projectRoot,
      explorationId: CONTEXT.explorationId,
      scenarioId: CONTEXT.scenarioId,
      environment: "local",
    });
    const planned: PlannedAction[] = [
      {
        intent: "fill username", actionKind: "fill",
        target: { accessibleName: "用户名", scope: { container: "login-form" } },
      },
      {
        intent: "fill password", actionKind: "fill",
        target: { accessibleName: "密码", scope: { container: "login-form" } },
      },
      {
        intent: "submit login", actionKind: "click",
        target: { accessibleName: "登录", scope: { container: "login-form" } },
      },
    ];
    const session = fakeSession(stateDir, planned, recorder);
    await session.start(CONTEXT);
    const observation = await session.observe();
    expect(observation.snapshot.some((n) => n.accessibleName === "用户名")).toBe(true);
    expect(JSON.stringify(observation)).not.toContain("ref");

    const fillUser = await session.performAction(
      fillAction("fill username", "用户名", "username", "demo-user"));
    expect(fillUser.status).toBe("EXECUTED");
    const fillPass = await session.performAction(
      fillAction("fill password", "密码", "password", "demo-pass"));
    expect(fillPass.status).toBe("EXECUTED");

    // Unplanned write: policy pauses instead of executing.
    const unplanned = await session.performAction({
      intent: "submit login differently",
      action: { kind: "click" },
      target: {
        scope: { app: "demo-shop", container: "login-form" },
        semantic: { role: "button", accessible_name: "登录", purpose: "login" },
        locatorCandidates: [
          { strategy: "role_name", role: "button", name: "登录", exact: true },
        ],
      },
      expectedSideEffect: "L-READ",
    });
    expect(unplanned.status).toBe("PAUSED_FOR_HUMAN");

    const click = await session.performAction({
      intent: "submit login",
      action: { kind: "click" },
      target: {
        scope: { app: "demo-shop", container: "login-form" },
        semantic: { role: "button", accessible_name: "登录", purpose: "login" },
        locatorCandidates: [
          { strategy: "role_name", role: "button", name: "登录", exact: true },
        ],
      },
      expectedSideEffect: "L-WRITE",
    });
    expect(click.status).toBe("EXECUTED");
    expect(click.observation?.snapshot
      .some((n) => n.accessibleName === "商品列表")).toBe(true);

    const trace = await session.collectTrace();
    expect(JSON.stringify(trace)).not.toContain("demo-pass");
    const reference = recorder.finalize();
    expect(reference.manifest).toBe(
      ".rift/explorations/exp-test-001/manifest.json");
    expect(existsSync(join(projectRoot, reference.manifest))).toBe(true);

    const bundleDir = join(projectRoot, "bundle");
    const bundle = exportEvidenceBundle({
      traceDir: recorder.dir,
      outDir: bundleDir,
      candidateYaml: "id: candidate.test\n",
      confirmation: { candidate_id: "candidate.test" },
    });
    expect(bundle.files).toContain("candidate.yaml");
    expect(bundle.files).toContain("confirmation.json");
    expect(bundle.files.some((f) => f.startsWith("screenshots/"))).toBe(true);
    expect(readFileSync(join(bundleDir, "trace.json"), "utf8"))
      .not.toContain("demo-pass");
    await session.close();
  });

  it("observation exposes snapshot static text without refs or locator nodes", async () => {
    const snapshotText = [
      "- banner",
      '  - StaticText "Demo Shop"',
      "- generic",
      '  - heading "订单详情" [level=1, ref=e12]',
      "  - paragraph",
      '    - StaticText "订单状态："',
      '    - StaticText "退款处理中"',
      "  - paragraph",
      '    - StaticText "退款状态："',
      '    - StaticText "退款处理中" hint="data-testid:refund-status"',
      '  - button "申请退款" [ref=e14]',
    ].join("\n");
    const session = new AgentBrowserExplorationSession({
      resumeExistingSession: true,
      runCommand: async (args) => {
        if (args.includes("get") && args.includes("url")) {
          return {
            code: 0, stderr: "",
            stdout: JSON.stringify({ data: { url: "http://127.0.0.1:4173/" } }),
          };
        }
        if (args.includes("snapshot")) {
          return {
            code: 0, stderr: "",
            stdout: JSON.stringify({
              data: {
                refs: {
                  e12: { role: "heading", name: "订单详情" },
                  e14: { role: "button", name: "申请退款" },
                },
                snapshot: snapshotText,
              },
            }),
          };
        }
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    await session.start(CONTEXT);
    const observation = await session.observe();
    const flatten = (nodes: typeof observation.snapshot): typeof observation.snapshot =>
      nodes.flatMap((n) => [n, ...flatten(n.children ?? [])]);
    expect(flatten(observation.snapshot).filter((n) => n.role === "text")
      .map((n) => n.accessibleName)).toEqual([
      "Demo Shop", "订单状态：", "退款处理中", "退款状态：", "退款处理中",
    ]);
    // Nested observation preserves the accessibility hierarchy (children)
    // while keeping refs/testids out.
    expect(observation.snapshot.some((n) => n.role === "generic"
      && (n.children?.length ?? 0) > 0)).toBe(true);
    expect(observation.fields).toEqual({ "refund-status": "退款处理中" });
    const serialized = JSON.stringify(observation);
    expect(serialized).not.toContain('"ref":');
    expect(serialized).not.toContain('"testId":');
    await session.close();
  });

  it("bundle export refuses tampered evidence", () => {
    const projectRoot = mkdtempSync(join(tmpdir(), "rift-explore-proj-"));
    const recorder = new TraceRecorder({
      projectRoot, explorationId: "exp-tamper",
      scenarioId: "s", environment: "local",
    });
    recorder.addEvidence("dom_snapshot", "snapshots", "obs-01.txt", "original");
    recorder.finalize();
    writeFileSync(join(recorder.dir, "snapshots", "obs-01.txt"), "tampered");
    expect(() => exportEvidenceBundle({
      traceDir: recorder.dir, outDir: join(projectRoot, "bundle"),
    })).toThrow(/hash mismatch/);
  });
});

class ScriptedProvider implements LlmProvider {
  readonly providerId = "fake";
  readonly modelId = "fake-1";
  private index = 0;
  constructor(private readonly proposals: unknown[]) {}
  async complete(_request: ProviderRequest): Promise<ProviderResponse> {
    const proposal = this.proposals[this.index++];
    if (proposal === undefined) throw new Error("script exhausted");
    return {
      content: JSON.stringify(proposal),
      structured: proposal,
      usage: { inputTokens: 100, outputTokens: 50 },
      provider: this.providerId,
      model: this.modelId,
      finishReason: "stop",
    };
  }
}

describe("Step 3 exploration loop (fake provider + fake browser)", () => {
  it("produces draft steps and cost, writes no candidate", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "rift-explore-state-"));
    const projectRoot = mkdtempSync(join(tmpdir(), "rift-explore-proj-"));
    const recorder = new TraceRecorder({
      projectRoot, explorationId: "exp-loop-001",
      scenarioId: CONTEXT.scenarioId, environment: "local",
    });
    const planned: PlannedAction[] = [{
      intent: "fill username", actionKind: "fill",
      target: { accessibleName: "用户名", scope: { container: "login-form" } },
    }];
    const session = fakeSession(stateDir, planned, recorder);
    const provider = new ScriptedProvider([
      {
        status: "action",
        gap: "identity.login",
        step: { stepKey: "identity.fill_username", assertionContracts: [] },
        action: fillAction("fill username", "用户名", "username", "demo-user"),
      },
      { status: "done" },
    ]);
    const result = await runExploration({
      provider,
      session,
      context: { ...CONTEXT, explorationId: "exp-loop-001" },
      intent: "log in as the demo user",
      gaps: ["identity.login"],
      finalizeTrace: () => recorder.finalize(),
    });
    expect(result.status).toBe("completed");
    expect(result.draftSteps).toHaveLength(1);
    expect(result.draftSteps[0]?.stepKey).toBe("identity.fill_username");
    expect(result.cost.tokens).toBeGreaterThan(0);
    expect(result.cost.actionsExecuted).toBe(1);
    expect(existsSync(join(projectRoot, "candidates"))).toBe(false);
  });

  it("budget exhaustion yields negative knowledge with trace reference", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "rift-explore-state-"));
    const projectRoot = mkdtempSync(join(tmpdir(), "rift-explore-proj-"));
    const recorder = new TraceRecorder({
      projectRoot, explorationId: "exp-loop-002",
      scenarioId: CONTEXT.scenarioId, environment: "local",
    });
    const session = fakeSession(stateDir, [], recorder);
    const provider = new ScriptedProvider([{ status: "done" }]);
    const result = await runExploration({
      provider,
      session,
      context: { ...CONTEXT, explorationId: "exp-loop-002" },
      intent: "log in",
      gaps: ["identity.login"],
      budget: new ExplorationBudget({ tokens: 0 }),
      finalizeTrace: () => recorder.finalize(),
    });
    expect(result.status).toBe("budget_exhausted");
    expect(result.negativeKnowledge?.reason).toBe("BUDGET_EXHAUSTED");
    expect(result.negativeKnowledge?.trace.manifest)
      .toContain("exp-loop-002/manifest.json");
  });

  it("policy denial blocks the loop (no rephrase retry)", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "rift-explore-state-"));
    // Denial is by target identity (login button declared deny for this
    // test); intent prose alone ("确认支付") is not a deny signal.
    const session = fakeSession(stateDir, [], undefined, {
      denyTerms: ["确认支付", "真实支付", "登录"],
    });
    const provider = new ScriptedProvider([
      {
        status: "action",
        gap: "checkout.pay",
        step: { stepKey: "checkout.pay_now" },
        action: {
          intent: "确认支付",
          action: { kind: "click" },
          target: {
            scope: { app: "demo-shop" },
            semantic: {
              role: "button", accessible_name: "登录", purpose: "pay",
            },
            locatorCandidates: [
              { strategy: "role_name", role: "button", name: "登录", exact: true },
            ],
          },
          expectedSideEffect: "L-READ",
        },
      },
    ]);
    const result = await runExploration({
      provider,
      session,
      context: { ...CONTEXT, explorationId: "exp-loop-003" },
      intent: "pay",
      gaps: ["checkout.pay"],
    });
    expect(result.status).toBe("blocked");
    expect(result.cost.actionsDenied).toBe(1);
    expect(result.draftSteps).toHaveLength(0);
  });
});
