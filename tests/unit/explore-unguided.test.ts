import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AgentBrowserExplorationSession,
  DefaultExplorationPolicyEngine,
  runExploration,
  type ExploreAction,
  type ExploreContext,
  type ExplorationSession,
  type LlmProvider,
  type PlannedAction,
  type ProviderRequest,
  type TrustedExplorationContext,
} from "../../packages/explorer/src/index.js";

/**
 * Unguided exploration isolation: plannedWrites are a policy
 * authorization constraint only — never proposer prompt content —
 * and policy authorizes writes by framework-resolved target, since
 * the model cannot guess hidden intent/stepKey/scope declarations.
 * Guided mode (default) is unchanged.
 */

const PLANNED: PlannedAction[] = [
  {
    stepKey: "order.request_refund",
    intent: "order.request_refund",
    actionKind: "click",
    target: {
      accessibleName: "申请退款",
      role: "button",
      scope: { app: "demo-shop", page: "order-detail", container: "order-actions" },
    },
  },
  {
    stepKey: "order.confirm_refund",
    intent: "order.confirm_refund",
    actionKind: "click",
    target: {
      accessibleName: "确认退款",
      role: "button",
      scope: { app: "demo-shop", page: "order-detail", container: "refund-confirm" },
    },
  },
];

const CONTEXT: ExploreContext = {
  explorationId: "exp-unguided",
  scenarioId: "checkout.refund",
  environment: "local",
  baseUrl: "http://127.0.0.1:4173",
  scenarioAuthorization: "L-WRITE",
  budget: { tokens: 100_000, steps: 60, wallClockMs: 900_000 },
};

class SessionStub implements ExplorationSession {
  performCalls = 0;
  async start(): Promise<void> { /* noop */ }
  async observe() {
    return {
      url: "http://127.0.0.1:4173/orders",
      snapshot: [{ role: "button", accessibleName: "某按钮" }],
      fields: {},
      observedAt: new Date().toISOString(),
    };
  }
  async performAction() {
    this.performCalls += 1;
    return { status: "EXECUTED" as const };
  }
  async collectTrace() { return { explorationId: "exp-unguided", events: [] }; }
  async close(): Promise<void> { /* noop */ }
}

function capturingProvider(seen: { prompts: string[] }): LlmProvider {
  return {
    providerId: "fake",
    modelId: "fake-1",
    async complete(request: ProviderRequest) {
      seen.prompts.push(
        request.system
        + request.messages.map((m) => m.content).join("\n"));
      return {
        content: JSON.stringify({ status: "blocked", reason: "stop" }),
        structured: { status: "blocked", reason: "stop" },
        usage: { inputTokens: 10, outputTokens: 5 },
        provider: "fake", model: "fake-1", finishReason: "stop",
      };
    },
  };
}

const INTENT = "Business goal: complete a refund for a paid order so "
  + "the final refund_status is 退款处理中. Never click 真实支付.";

describe("unguided proposer prompt isolation", () => {
  it("unguided prompt contains no plannedWrites, labels, stepKeys or scopes", async () => {
    const seen = { prompts: [] as string[] };
    await runExploration({
      provider: capturingProvider(seen),
      session: new SessionStub(),
      context: CONTEXT,
      intent: INTENT,
      gaps: ["order.request_refund"],
      plannedActions: PLANNED,
      exposePlannedWritesToProposer: false,
    });
    const prompt = seen.prompts.join("\n");
    expect(prompt).not.toContain("plannedWrites");
    // Declared write targets / stepKeys / scope values never leak.
    for (const leaked of [
      "申请退款", "确认退款", "order.confirm_refund",
      "order-detail", "order-actions", "refund-confirm",
    ]) {
      expect(prompt).not.toContain(leaked);
    }
    // Output-schema requirements are still sent (shape, not targets).
    expect(prompt).toContain("responseRequirements");
    expect(prompt).toContain("locatorCandidates");
    expect(prompt).toContain("gapCompleted");
    // step.stepKey is required for action proposals and must be nested
    // inside the top-level step object (shape clarification, no targets).
    expect(prompt).toContain("Every status=action response MUST include");
    expect(prompt).toContain("top-level step object");
    expect(prompt).toContain("step.stepKey");
    expect(prompt).toContain("inside step (never top-level)");
    // role_name candidate fields are explicit (shape, not targets).
    expect(prompt).toContain("strategy=role_name candidate MUST be");
    expect(prompt).toContain("observed accessible name verbatim");
    expect(prompt).toContain("value is only for");
    // Container must be a real observed container id/testid, never text.
    expect(prompt).toContain("never use visible headings");
    expect(prompt).toContain("omit container");
    // scope_semantic shape guidance + nested snapshot structure (no targets).
    expect(prompt).toContain("scope_semantic");
    expect(prompt).toContain("description");
    expect(prompt).toContain("nested accessibility tree");
  });

  it("domainContext reaches the unguided proposer without plannedWrites/target leaks", async () => {
    const seen = { prompts: [] as string[] };
    await runExploration({
      provider: capturingProvider(seen),
      session: new SessionStub(),
      context: CONTEXT,
      intent: INTENT,
      gaps: ["order.request_refund"],
      domainContext: [{
        id: "domain.rules",
        title: "Shop rules",
        text: "Only orders awaiting payment are eligible for refund.",
      }],
      plannedActions: PLANNED,
      exposePlannedWritesToProposer: false,
    });
    const prompt = seen.prompts.join("\n");
    expect(prompt).toContain("domainContext");
    expect(prompt).toContain("Only orders awaiting payment are eligible for refund.");
    expect(prompt).toContain("never expect it to contain locators");
    expect(prompt).not.toContain("plannedWrites");
    for (const leaked of [
      "申请退款", "确认退款", "order.confirm_refund",
      "order-detail", "order-actions", "refund-confirm",
    ]) {
      expect(prompt).not.toContain(leaked);
    }
  });

  it("available assertion contract ids reach the unguided proposer without target hints", async () => {
    const seen = { prompts: [] as string[] };
    await runExploration({
      provider: capturingProvider(seen),
      session: new SessionStub(),
      context: CONTEXT,
      intent: INTENT,
      gaps: ["order.request_refund"],
      availableAssertionContracts: [
        "identity.authenticated", "orders.listed", "refund.requested",
      ],
      plannedActions: PLANNED,
      exposePlannedWritesToProposer: false,
    });
    const prompt = seen.prompts.join("\n");
    expect(prompt).toContain("availableAssertionContracts");
    expect(prompt).toContain("refund.requested");
    expect(prompt).toContain("never invent contract ids");
    expect(prompt).toContain("non-empty array of assertion contract ids");
    expect(prompt).toContain("every action step must reference at least one");
    expect(prompt).toContain("non-empty step.assertionContracts array");
    expect(prompt).not.toContain("plannedWrites");
    for (const leaked of [
      "申请退款", "确认退款", "order.confirm_refund",
      "order-detail", "order-actions", "refund-confirm",
    ]) {
      expect(prompt).not.toContain(leaked);
    }
  });

  it("invalid proposal records missing fields and raw preview as trace diagnostics", async () => {
    const events: Array<{ type: string; detail: Record<string, unknown> }> = [];
    const provider: LlmProvider = {
      providerId: "fake", modelId: "fake-1",
      async complete() {
        const structured = {
          status: "action", gap: "order.request_refund",
          action: {
            intent: "open detail", action: { kind: "click" },
            target: {
              semantic: { role: "button" },
              locatorCandidates: [{ strategy: "role_name", role: "button", name: "查看订单详情" }],
            },
          },
        };
        return {
          content: JSON.stringify(structured),
          structured,
          usage: { inputTokens: 20, outputTokens: 10 },
          provider: "fake", model: "fake-1", finishReason: "stop",
        };
      },
    };
    const result = await runExploration({
      provider, session: new SessionStub(), context: CONTEXT,
      intent: INTENT, gaps: ["order.request_refund"],
      recordTraceEvent: (type, detail) => events.push({ type, detail }),
    });
    expect(result.status).toBe("failed");
    expect(result.reason).toContain("provider action proposal is incomplete");
    expect(result.reason).toContain("action.target.semantic.purpose");
    expect(result.reason).not.toContain("action.intent");
    // Bounded shape-only correction retries: initial + 2 retries.
    expect(events).toHaveLength(3);
    expect(events[0]?.type).toBe("proposal_invalid");
    expect(events[0]?.detail.error).toContain("action.target.semantic.purpose");
    expect(events[0]?.detail.rawPreview).toContain('"status":"action"');
    expect(events[0]?.detail.structuredPreview).toContain("查看订单详情");
    expect(result.cost.tokens).toBe(90);
  });

  it("retries an invalid proposal with a shape-only correction (no target hints)", async () => {
    let calls = 0;
    const nextUserContents: string[] = [];
    const events: Array<{ type: string; detail: Record<string, unknown> }> = [];
    const provider: LlmProvider = {
      providerId: "fake", modelId: "fake-1",
      async complete(request: ProviderRequest) {
        calls += 1;
        if (calls === 1) {
          const structured = {
            status: "action", gap: "order.request_refund",
            gapCompleted: false,
            step: {
              stepKey: "open-order-detail",
              assertionContracts: ["refund.requested"],
            },
          };
          return {
            content: JSON.stringify(structured), structured,
            usage: { inputTokens: 20, outputTokens: 10 },
            provider: "fake", model: "fake-1", finishReason: "stop",
          };
        }
        const last = request.messages[request.messages.length - 1];
        nextUserContents.push(last?.content ?? "");
        const structured = {
          status: "blocked", gap: "order.request_refund", reason: "stop",
        };
        return {
          content: JSON.stringify(structured), structured,
          usage: { inputTokens: 20, outputTokens: 10 },
          provider: "fake", model: "fake-1", finishReason: "stop",
        };
      },
    };
    const result = await runExploration({
      provider, session: new SessionStub(), context: CONTEXT,
      intent: INTENT, gaps: ["order.request_refund"],
      plannedActions: PLANNED, exposePlannedWritesToProposer: false,
      recordTraceEvent: (type, detail) => events.push({ type, detail }),
    });
    expect(calls).toBe(2);
    expect(result.status).toBe("blocked");
    expect(events).toHaveLength(1);
    expect(result.cost.tokens).toBe(60);
    expect(nextUserContents[0]).toContain("proposalInvalid");
    expect(nextUserContents[0]).toContain("never omit status, action or a required fill input");
    expect(nextUserContents[0]).not.toContain("申请退款");
    expect(nextUserContents[0]).not.toContain("order-detail");
    expect(nextUserContents[0]).not.toContain("order-actions");
  });

  it("resets the invalid-proposal retry budget after a valid proposal", async () => {
    const missingAction = {
      status: "action", gap: "order.request_refund",
      gapCompleted: false,
      step: {
        stepKey: "open-order-detail",
        assertionContracts: ["refund.requested"],
      },
    };
    const validAction = {
      status: "action", gap: "order.request_refund",
      gapCompleted: false,
      step: {
        stepKey: "open-order-detail",
        assertionContracts: ["refund.requested"],
      },
      action: {
        intent: "open order detail",
        action: { kind: "click" },
        target: {
          scope: { app: "demo-shop" },
          semantic: {
            role: "button", accessible_name: "查看订单详情",
            purpose: "open detail",
          },
          locatorCandidates: [{
            strategy: "role_name", role: "button",
            name: "查看订单详情", exact: true,
          }],
        },
        expectedSideEffect: "L-READ",
      },
    };
    const sequence: unknown[] = [
      missingAction, // invalid 1 -> retry
      validAction, // valid resets the consecutive-invalid counter
      missingAction, // invalid 1 after reset -> retry
      missingAction, // invalid 2 after reset -> retry
      { status: "done", gap: "order.request_refund", reason: "done" },
    ];
    let calls = 0;
    const provider: LlmProvider = {
      providerId: "fake", modelId: "fake-1",
      async complete() {
        const structured = sequence[calls];
        calls += 1;
        return {
          content: JSON.stringify(structured), structured,
          usage: { inputTokens: 10, outputTokens: 5 },
          provider: "fake", model: "fake-1", finishReason: "stop",
        };
      },
    };
    const result = await runExploration({
      provider, session: new SessionStub(), context: CONTEXT,
      intent: "open order detail", gaps: ["order.request_refund"],
    });
    expect(result.status).toBe("completed");
    expect(calls).toBe(sequence.length);
    expect(result.completedGaps).toEqual(["order.request_refund"]);
  });

  it("declared input refs are interface context only (no values, no targets)", async () => {
    const seen: string[] = [];
    const provider: LlmProvider = {
      providerId: "fake", modelId: "fake-1",
      async complete(request: ProviderRequest) {
        seen.push(request.messages.map((m) => m.content).join("\n"));
        const structured = {
          status: "done", gap: "order.request_refund", reason: "stop",
        };
        return {
          content: JSON.stringify(structured), structured,
          usage: { inputTokens: 10, outputTokens: 5 },
          provider: "fake", model: "fake-1", finishReason: "stop",
        };
      },
    };
    const result = await runExploration({
      provider, session: new SessionStub(), context: CONTEXT,
      intent: INTENT, gaps: ["order.request_refund"],
      availableAssertionContracts: ["refund.requested"],
      availableInputRefs: [{
        ref: "test-input", description: "Test comment body",
      }],
      plannedActions: PLANNED, exposePlannedWritesToProposer: false,
    });
    expect(result.status).toBe("completed");
    const prompt = seen.join("\n");
    expect(prompt).toContain('"ref":"test-input"');
    expect(prompt).toContain("Test comment body");
    expect(prompt).toContain("availableInputRefs");
    expect(prompt).toContain("never send literal values");
    // Declared writes and their target labels still never leak.
    expect(prompt).not.toContain("申请退款");
    expect(prompt).not.toContain("确认退款");
    expect(prompt).not.toContain("order-actions");
  });

  it("guided default still shows plannedWrites to the proposer", async () => {
    const seen = { prompts: [] as string[] };
    await runExploration({
      provider: capturingProvider(seen),
      session: new SessionStub(),
      context: CONTEXT,
      intent: INTENT,
      gaps: ["order.request_refund"],
      plannedActions: PLANNED,
    });
    const prompt = seen.prompts.join("\n");
    expect(prompt).toContain("plannedWrites");
    expect(prompt).toContain("申请退款");
    expect(prompt).toContain("responseRequirements");
  });
});

function writeAction(name: string, intent: string): ExploreAction {
  return {
    intent,
    action: { kind: "click" },
    target: {
      scope: { app: "demo-shop" },
      semantic: { role: "button", accessible_name: name, purpose: "退款" },
      locatorCandidates: [
        { strategy: "role_name", role: "button", name, exact: true },
      ],
    },
    expectedSideEffect: "L-WRITE",
  };
}

function ctx(
  over: Partial<TrustedExplorationContext> = {},
): TrustedExplorationContext {
  return {
    sessionId: "exp-unguided",
    currentUrl: "http://127.0.0.1:4173/orders",
    environment: "local",
    allowedOrigins: ["http://127.0.0.1:4173"],
    scenarioAuthorization: "L-WRITE",
    plannedActions: PLANNED,
    plannedMatchMode: "resolved-target",
    // Project-declared vocabulary (demo-shop profile).
    policyRules: {
      denyTerms: ["真实支付"],
      writeTerms: ["申请退款", "确认退款"],
      readTerms: ["查看订单详情"],
    },
    actualSideEffectLevel: "L-WRITE",
    ...over,
  };
}

describe("unguided policy authorization (resolved-target matching)", () => {
  it("authorizes a declared write target under a model-invented intent/scope", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const action = writeAction("申请退款", "start the refund please");
    const context = ctx({
      resolvedTarget: {
        role: "button", accessibleName: "申请退款",
        container: "order-actions",
      },
    });
    const decision = await engine.evaluate(action, context);
    expect(decision.decision).toBe("ALLOW");
    if (decision.decision !== "ALLOW") return;
    expect(
      engine.consumeAuthorization(decision.authorizationId, action, context).ok,
    ).toBe(true);
  });

  it("pauses writes to undeclared targets and unresolved targets", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    // Resolved target not in the authorization list.
    expect((await engine.evaluate(
      writeAction("修改地址", "change the address"),
      ctx({ resolvedTarget: { role: "button", accessibleName: "修改地址" } }),
    )).decision).toBe("PAUSE_FOR_HUMAN");
    // LLM claim alone never matches: no resolved target, no match.
    expect((await engine.evaluate(
      writeAction("申请退款", "start the refund"),
      ctx(),
    )).decision).toBe("PAUSE_FOR_HUMAN");
    // Claimed declared name but resolved node is a different element:
    // claimed-vs-resolved mismatch pauses before authorization.
    expect((await engine.evaluate(
      writeAction("申请退款", "start the refund"),
      ctx({ resolvedTarget: { role: "button", accessibleName: "修改地址" } }),
    )).decision).toBe("PAUSE_FOR_HUMAN");
  });

  it("does not compare hidden planned page in resolved-target mode", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const action = writeAction("申请退款", "start the refund");
    action.target.scope = { app: "demo-shop", page: "订单详情" };
    const resolvedTarget = {
      role: "button", accessibleName: "申请退款", container: "order-actions",
    };
    expect((await engine.evaluate(
      action, ctx({ resolvedTarget }),
    )).decision).toBe("ALLOW");
    // Guided strict mode still enforces a declared page mismatch.
    const strictAction = writeAction("申请退款", "order.request_refund");
    strictAction.target.scope = { app: "demo-shop", page: "订单详情" };
    expect((await engine.evaluate(strictAction, ctx({
      plannedMatchMode: "strict", resolvedTarget,
    }))).decision).toBe("PAUSE_FOR_HUMAN");
    strictAction.target.scope.page = "order-detail";
    expect((await engine.evaluate(strictAction, ctx({
      plannedMatchMode: "strict", resolvedTarget,
    }))).decision).toBe("ALLOW");
  });

  it("declared scope and role are enforced against the resolved target", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    // Same accessible name in a decoy container: the model's scope claim
    // cannot bypass the declared container.
    expect((await engine.evaluate(
      writeAction("申请退款", "start the refund"),
      ctx({
        resolvedTarget: {
          role: "button", accessibleName: "申请退款",
          container: "decoy-actions",
        },
      }),
    )).decision).toBe("PAUSE_FOR_HUMAN");
    // Unscoped/unresolved container cannot satisfy a declared container.
    expect((await engine.evaluate(
      writeAction("申请退款", "start the refund"),
      ctx({
        resolvedTarget: { role: "button", accessibleName: "申请退款" },
      }),
    )).decision).toBe("PAUSE_FOR_HUMAN");
    // A same-named element with the wrong role cannot satisfy a declared role.
    const heading = writeAction("申请退款", "start the refund");
    heading.target.semantic.role = "heading";
    heading.target.locatorCandidates = [
      { strategy: "role_name", role: "heading", name: "申请退款", exact: true },
    ];
    expect((await engine.evaluate(
      heading,
      ctx({
        resolvedTarget: {
          role: "heading", accessibleName: "申请退款",
          container: "order-actions",
        },
      }),
    )).decision).toBe("PAUSE_FOR_HUMAN");
  });

  it("declared write target classifies L-WRITE despite ambiguous wording", async () => {
    // 确认退款 with a purpose carrying no write signal classifies
    // UNKNOWN by keywords; the pre-declared planned write is the
    // trusted signal in unguided mode.
    const engine = new DefaultExplorationPolicyEngine();
    const action = writeAction("确认退款", "finish it");
    action.target.semantic.purpose = "完成退款";
    const decision = await engine.evaluate(action, ctx({
      actualSideEffectLevel: "UNKNOWN",
      resolvedTarget: {
        role: "button", accessibleName: "确认退款",
        container: "refund-confirm",
      },
    }));
    expect(decision.decision).toBe("ALLOW");
    // Strict mode keeps keyword classification (guided unchanged).
    const strict = await engine.evaluate(action, ctx({
      plannedMatchMode: "strict",
      actualSideEffectLevel: "UNKNOWN",
      resolvedTarget: {
        role: "button", accessibleName: "确认退款",
        container: "refund-confirm",
      },
    }));
    expect(strict.decision).toBe("PAUSE_FOR_HUMAN");
  });

  it("L-DENY still hard-denies in unguided mode", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const decision = await engine.evaluate(
      writeAction("真实支付", "pay now"),
      ctx({ resolvedTarget: { role: "button", accessibleName: "真实支付" } }),
    );
    expect(decision.decision).toBe("DENY");
  });

  it("strict (guided) matching still requires declared intent", async () => {
    const engine = new DefaultExplorationPolicyEngine();
    const strict = ctx({
      plannedMatchMode: "strict",
      resolvedTarget: {
        role: "button", accessibleName: "申请退款",
        container: "order-actions",
      },
    });
    // Invented intent fails strict matching (guided baseline intact).
    expect((await engine.evaluate(
      writeAction("申请退款", "start the refund"), strict,
    )).decision).toBe("PAUSE_FOR_HUMAN");
    const guided = writeAction("申请退款", "order.request_refund");
    guided.target.scope = {
      app: "demo-shop", page: "order-detail", container: "order-actions",
    };
    expect((await engine.evaluate(guided, strict)).decision).toBe("ALLOW");
  });
});

describe("unguided session resolves declared container without model scope", () => {
  const FAKE = resolve("tests/fixtures/fake-agent-browser.mjs");

  it("locates an unscoped target inside its declared planned container", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-unguided-session-"));
    const statePath = join(dir, "rift-explore-exp-unguided.json");
    writeFileSync(statePath, JSON.stringify({
      page: "order-detail", url: "http://127.0.0.1:4173/", values: {},
      cart: 0, orders: 1, sessionUser: "demo-user", refs: {}, closed: false,
      refundConfirmVisible: false,
    }));
    const session = new AgentBrowserExplorationSession({
      plannedActions: PLANNED,
      plannedMatchMode: "resolved-target",
      resumeExistingSession: true,
      runCommand: async (args) => {
        try {
          const stdout = execFileSync("node", [FAKE, ...args], {
            encoding: "utf8",
            env: { ...process.env, FAKE_AGENT_BROWSER_STATE_DIR: dir },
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
    await session.start(CONTEXT);
    const result = await session.performAction(
      writeAction("申请退款", "start the refund"));
    expect(result.status).toBe("EXECUTED");
    expect(result.matches).toBe(1);
    expect(JSON.parse(readFileSync(statePath, "utf8")).refundConfirmVisible)
      .toBe(true);
    await session.close();
  });
  it("resolves an ambiguous planned write inside its hidden declared container", async () => {
    const commands: string[][] = [];
    const tree = `
- main
  - heading "订单详情" [ref=e17]
  - StaticText "退款状态："
  - button "申请退款" [ref=e19]
  - sectionfooter
    - button "申请退款" [ref=e20]
`;
    const refs = {
      e17: { role: "heading", name: "订单详情" },
      e19: { role: "button", name: "申请退款" },
      e20: { role: "button", name: "申请退款" },
    };
    const url = "http://127.0.0.1:4173/";
    const session = new AgentBrowserExplorationSession({
      resumeExistingSession: true,
      plannedActions: PLANNED,
      plannedMatchMode: "resolved-target",
      runCommand: async (args) => {
        const cmd = args.slice(2);
        commands.push(cmd);
        const json = (data: unknown) => ({
          code: 0, stdout: JSON.stringify({ success: true, data }), stderr: "",
        });
        if (cmd[0] === "get" && cmd[1] === "url") return json({ url });
        if (cmd[0] === "snapshot") {
          const selectorIdx = cmd.indexOf("-s");
          if (selectorIdx >= 0) {
            if (cmd[selectorIdx + 1] !== '[data-testid="order-actions"]') {
              return { code: 1, stdout: "", stderr: "no match" };
            }
            return json({
              refs: { e19: refs.e19 },
              snapshot: '- generic\n  - button "申请退款" [ref=e19]',
            });
          }
          return json({ refs, snapshot: tree });
        }
        if (cmd[0] === "click") return { code: 0, stdout: "✓ Done", stderr: "" };
        return { code: 0, stdout: "ok", stderr: "" };
      },
    });
    await session.start(CONTEXT);
    const action: ExploreAction = {
      intent: "request refund for the paid order",
      action: { kind: "click" },
      target: {
        scope: { app: "demo-shop" },
        semantic: {
          role: "button", accessible_name: "申请退款", purpose: "request refund",
        },
        locatorCandidates: [
          {
            strategy: "scope_semantic", role: "button",
            description: "退款状态：", name: "申请退款", exact: true,
          },
          {
            strategy: "role_name", role: "button",
            name: "申请退款", exact: true,
          },
        ],
      },
      expectedSideEffect: "L-WRITE",
    };
    const result = await session.performAction(action);
    expect(result.status, result.reason).toBe("EXECUTED");
    expect(result.matches).toBe(1);
    expect(commands.some((c) => c[0] === "snapshot"
      && c.includes('[data-testid="order-actions"]'))).toBe(true);
    expect(commands.find((c) => c[0] === "click")).toEqual(["click", "@e19"]);
    const trace = await session.collectTrace();
    const policy = trace.events.find((e) => e.type === "policy_decision");
    expect(policy?.detail.decision).toBe("ALLOW");
    await session.close();
  });

  it("fails closed when an ambiguous planned write has no declared container match", async () => {
    const commands: string[][] = [];
    const url = "http://127.0.0.1:4173/";
    const tree = `
- generic
  - button "申请退款" [ref=e1]
  - sectionfooter
    - button "申请退款" [ref=e2]
`;
    const refs = {
      e1: { role: "button", name: "申请退款" },
      e2: { role: "button", name: "申请退款" },
    };
    const session = new AgentBrowserExplorationSession({
      resumeExistingSession: true,
      plannedActions: PLANNED,
      plannedMatchMode: "resolved-target",
      runCommand: async (args) => {
        const cmd = args.slice(2);
        commands.push(cmd);
        const json = (data: unknown) => ({
          code: 0, stdout: JSON.stringify({ success: true, data }), stderr: "",
        });
        if (cmd[0] === "get" && cmd[1] === "url") return json({ url });
        if (cmd[0] === "snapshot") {
          if (cmd.includes("-s")) return { code: 1, stdout: "", stderr: "no match" };
          return json({ refs, snapshot: tree });
        }
        return { code: 0, stdout: "ok", stderr: "" };
      },
    });
    await session.start(CONTEXT);
    const result = await session.performAction({
      intent: "request refund",
      action: { kind: "click" },
      target: {
        scope: { app: "demo-shop" },
        semantic: {
          role: "button", accessible_name: "申请退款", purpose: "refund",
        },
        locatorCandidates: [{
          strategy: "role_name", role: "button", name: "申请退款", exact: true,
        }],
      },
      expectedSideEffect: "L-WRITE",
    });
    expect(result.status).toBe("PAUSED_FOR_HUMAN");
    expect(result.reason).toContain("ambiguous target");
    expect(commands.some((c) => c[0] === "click")).toBe(false);
    await session.close();
  });
});

describe("scope_semantic proposer support", () => {
  it("accepts a scope_semantic candidate with observed anchor and preserves it", async () => {
    const proposal = {
      status: "action",
      gap: "order.request_refund",
      gapCompleted: true,
      step: {
        stepKey: "refund.open_order", assertionContracts: ["refund.requested"],
      },
      action: {
        intent: "open the refundable order detail",
        action: { kind: "click" },
        target: {
          scope: { app: "demo-shop" },
          semantic: {
            role: "button", accessible_name: "查看订单详情", purpose: "open order",
          },
          locatorCandidates: [{
            strategy: "scope_semantic", role: "button",
            description: "ORD-HISTORY-001 待支付",
          }],
        },
        expectedSideEffect: "L-READ",
      },
    };
    const provider: LlmProvider = {
      providerId: "fake", modelId: "fake-1",
      async complete() {
        return {
          content: JSON.stringify(proposal),
          structured: proposal,
          usage: { inputTokens: 20, outputTokens: 10 },
          provider: "fake", model: "fake-1", finishReason: "stop",
        };
      },
    };
    const result = await runExploration({
      provider, session: new SessionStub(), context: CONTEXT, intent: INTENT,
      gaps: ["order.request_refund"],
      availableAssertionContracts: ["refund.requested"],
      plannedActions: PLANNED,
      exposePlannedWritesToProposer: false,
    });
    expect(result.status).toBe("completed");
    expect(result.draftSteps).toHaveLength(1);
    expect(result.draftSteps[0]?.locatorCandidates[0]).toMatchObject({
      strategy: "scope_semantic", role: "button",
      description: "ORD-HISTORY-001 待支付",
    });
  });

  it("rejects a scope_semantic candidate missing role or anchor description", async () => {
    const invalid = {
      status: "action",
      gap: "order.request_refund",
      step: {
        stepKey: "refund.open_order", assertionContracts: ["refund.requested"],
      },
      action: {
        intent: "open the refundable order detail",
        action: { kind: "click" },
        target: {
          scope: { app: "demo-shop" },
          semantic: {
            role: "button", accessible_name: "查看订单详情", purpose: "open order",
          },
          locatorCandidates: [{ strategy: "scope_semantic", role: "button" }],
        },
        expectedSideEffect: "L-READ",
      },
    };
    const events: Array<{ type: string; detail: Record<string, unknown> }> = [];
    let calls = 0;
    const provider: LlmProvider = {
      providerId: "fake", modelId: "fake-1",
      async complete() {
        calls += 1;
        return {
          content: JSON.stringify(invalid),
          structured: invalid,
          usage: { inputTokens: 20, outputTokens: 10 },
          provider: "fake", model: "fake-1", finishReason: "stop",
        };
      },
    };
    const result = await runExploration({
      provider, session: new SessionStub(), context: CONTEXT, intent: INTENT,
      gaps: ["order.request_refund"],
      availableAssertionContracts: ["refund.requested"],
      plannedActions: PLANNED,
      exposePlannedWritesToProposer: false,
      recordTraceEvent: (type, detail) => { events.push({ type, detail }); },
    });
    expect(result.status).toBe("failed");
    expect(calls).toBe(3);
    expect(result.reason).toContain("scope_semantic candidate needs non-empty role and description anchor");
    expect(events.filter((e) => e.type === "proposal_invalid")).toHaveLength(3);
  });
});
