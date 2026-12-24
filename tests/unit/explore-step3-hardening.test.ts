import {
  existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AgentBrowserExplorationSession,
  ExplorationBudget,
  OpenAiCompatibleProvider,
  TraceRecorder,
  cssStringEscape,
  exportEvidenceBundle,
  runExploration,
  sha256Of,
  testIdSelector,
  type ActionResult,
  type ExploreAction,
  type ExploreContext,
  type ExplorationSession,
  type ExplorationTrace,
  type LlmProvider,
  type Observation,
  type ProviderRequest,
  type ProviderResponse,
  type PlannedAction,
} from "../../packages/explorer/src/index.js";

const CONTEXT: ExploreContext = {
  explorationId: "exp-hardening",
  scenarioId: "s",
  environment: "local",
  baseUrl: "http://127.0.0.1:4173/",
  scenarioAuthorization: "L-WRITE",
  budget: { tokens: 100_000, steps: 60, wallClockMs: 900_000 },
};

interface StubNode { role: string; name: string; testId?: string }

/** Scripted agent-browser stub recording every command (sans session). */
class StubBrowser {
  commands: string[][] = [];
  url = "http://127.0.0.1:4173/";
  nodes: StubNode[] = [{ role: "button", name: "查看订单", testId: "orders" }];
  onClick: (() => void) | undefined;
  countResult = 0;
  failedUrlReads = 0;
  failedSnapshotSelector: string | undefined;

  run = async (args: string[]) => {
    const cmd = args.slice(2);
    this.commands.push(cmd);
    const json = (data: unknown) => ({
      code: 0,
      stdout: JSON.stringify({ success: true, data }),
      stderr: "",
    });
    if (cmd[0] === "open") { this.url = cmd[1] ?? this.url; return { code: 0, stdout: "ok", stderr: "" }; }
    if (cmd[0] === "get" && cmd[1] === "url") {
      if (this.failedUrlReads > 0) {
        this.failedUrlReads -= 1;
        return { code: 1, stdout: "", stderr: "URL unavailable" };
      }
      return json({ url: this.url });
    }
    if (cmd[0] === "get" && cmd[1] === "count") return json({ count: this.countResult });
    if (cmd[0] === "snapshot") {
      const selectorIdx = cmd.indexOf("-s");
      if (this.failedSnapshotSelector !== undefined
        && selectorIdx >= 0 && cmd[selectorIdx + 1] === this.failedSnapshotSelector) {
        return {
          code: 1, stdout: "",
          stderr: `Selector '${this.failedSnapshotSelector}' did not match any element`,
        };
      }
      const refs: Record<string, { role: string; name: string }> = {};
      const lines: string[] = [];
      this.nodes.forEach((n, i) => {
        refs[`e${i + 1}`] = { role: n.role, name: n.name };
        lines.push(`- ${n.role} "${n.name}" [ref=e${i + 1}]`
          + (n.testId ? ` hint="data-testid:${n.testId}"` : ""));
      });
      return json({ refs, snapshot: lines.join("\n") });
    }
    if (cmd[0] === "click") { this.onClick?.(); return { code: 0, stdout: "ok", stderr: "" }; }
    if (cmd[0] === "screenshot") {
      writeFileSync(cmd[1] as string, "png");
      return json({ path: cmd[1] });
    }
    return { code: 0, stdout: "ok", stderr: "" };
  };

  count(name: string): number {
    return this.commands.filter((c) => c[0] === name).length;
  }
}

function clickOrders(): ExploreAction {
  return {
    intent: "view orders",
    action: { kind: "click" },
    target: {
      scope: { app: "demo-shop" },
      semantic: { role: "button", accessible_name: "查看订单", purpose: "view" },
      locatorCandidates: [
        { strategy: "role_name", role: "button", name: "查看订单", exact: true },
      ],
    },
    expectedSideEffect: "L-READ",
  };
}

describe("PR #10 redirect safety", () => {
  it("cross-origin redirect pauses before any content collection", async () => {
    const browser = new StubBrowser();
    browser.onClick = () => { browser.url = "https://evil.example/phish"; };
    const projectRoot = mkdtempSync(join(tmpdir(), "rift-hardening-"));
    const recorder = new TraceRecorder({
      projectRoot, explorationId: "exp-redirect",
      scenarioId: "s", environment: "local",
    });
    const session = new AgentBrowserExplorationSession({
      runCommand: browser.run, traceRecorder: recorder,
      policyRules: { readTerms: ["查看订单"] },
    });
    await session.start(CONTEXT);
    const snapshotsBefore = browser.count("snapshot");
    const result = await session.performAction(clickOrders());
    expect(result.status).toBe("PAUSED_FOR_HUMAN");
    expect(result.reason).toMatch(/outside the allowlist/);
    expect(result.observation).toBeUndefined();
    // Locate snapshot happened pre-click on the allowed page only;
    // after the redirect: no snapshot, no screenshot of evil page.
    expect(browser.count("snapshot")).toBe(snapshotsBefore + 1);
    expect(browser.count("screenshot")).toBe(0);
    const afterClick = browser.commands.slice(
      browser.commands.findIndex((c) => c[0] === "click") + 1);
    expect(afterClick.every((c) => c[0] === "get")).toBe(true);
    // observe() on the unauthorized page also refuses to collect.
    await expect(session.observe()).rejects.toThrow(/allowlist/);
    expect(browser.count("snapshot")).toBe(snapshotsBefore + 1);
    expect(browser.count("screenshot")).toBe(0);
  });

  it("URL read failure after redirect pauses without falling back to last URL", async () => {
    const browser = new StubBrowser();
    browser.onClick = () => {
      browser.url = "https://evil.example/phish";
      browser.failedUrlReads = 1;
    };
    const session = new AgentBrowserExplorationSession({
      runCommand: browser.run,
      policyRules: { readTerms: ["查看订单"] },
    });
    await session.start(CONTEXT);
    const snapshotsBefore = browser.count("snapshot");
    const result = await session.performAction(clickOrders());
    expect(result.status).toBe("PAUSED_FOR_HUMAN");
    expect(result.reason).toMatch(/URL could not be verified/);
    expect(result.observation).toBeUndefined();
    expect(browser.count("snapshot")).toBe(snapshotsBefore + 1);
    expect(browser.count("screenshot")).toBe(0);
  });

  it("observe fails closed when the current URL cannot be read", async () => {
    const browser = new StubBrowser();
    const session = new AgentBrowserExplorationSession({ runCommand: browser.run });
    await session.start(CONTEXT);
    browser.url = "https://evil.example/phish";
    browser.failedUrlReads = 1;
    await expect(session.observe()).rejects.toThrow(/could not be verified/);
    expect(browser.count("snapshot")).toBe(0);
  });
});

describe("PR #10 locator selector escaping", () => {
  it("escapes quotes, backslash, controls; brackets/comma inert in string", () => {
    expect(cssStringEscape('a"b\\c\nd[e],f')).toBe('a\\"b\\\\c\\a d[e],f');
    expect(cssStringEscape("x\r\fy\tz")).toBe("x\\d \\c y\\9 z");
    // Container breakout attempt stays one quoted attribute value.
    expect(testIdSelector("submit", 'x"] [data-testid="evil')).toBe(
      '[data-testid="x\\"] [data-testid=\\"evil"] [data-testid="submit"]');
    expect(testIdSelector('a"],[data-testid="b')).toBe(
      '[data-testid="a\\"],[data-testid=\\"b"]');
  });

  it("invalid action container fails closed without throwing or clicking", async () => {
    const browser = new StubBrowser();
    browser.nodes = [{ role: "button", name: "确认退款", testId: "refund-confirm-btn" }];
    const invalidContainer = "确认退款申请";
    browser.failedSnapshotSelector = testIdSelector(invalidContainer);
    const session = new AgentBrowserExplorationSession({
      runCommand: browser.run,
    });
    await session.start(CONTEXT);
    const result = await session.performAction({
      intent: "confirm refund",
      action: { kind: "click" },
      target: {
        scope: { app: "demo-shop", container: invalidContainer },
        semantic: {
          role: "button", accessible_name: "确认退款", purpose: "confirm refund",
        },
        locatorCandidates: [
          { strategy: "role_name", role: "button", name: "确认退款", exact: true },
        ],
      },
      expectedSideEffect: "L-WRITE",
    });
    expect(result.status).toBe("FAILED");
    expect(result.matches).toBe(0);
    expect(browser.count("click")).toBe(0);
  });

  it("malicious testId cannot click outside scope", async () => {
    const browser = new StubBrowser();
    browser.nodes = [];
    browser.countResult = 0;
    const session = new AgentBrowserExplorationSession({
      runCommand: browser.run,
    });
    await session.start(CONTEXT);
    const evil = 'submit"],[data-testid="outside';
    const result = await session.performAction({
      intent: "submit",
      action: { kind: "click" },
      target: {
        scope: { app: "demo-shop", container: "order-summary" },
        semantic: { role: "button", accessible_name: "提交订单", purpose: "submit" },
        locatorCandidates: [{ strategy: "test_id", value: evil }],
      },
      expectedSideEffect: "L-WRITE",
    });
    expect(result.status).toBe("FAILED");
    expect(browser.count("click")).toBe(0);
    const countCmd = browser.commands.find(
      (c) => c[0] === "get" && c[1] === "count");
    expect(countCmd?.[2]).toBe(
      '[data-testid="order-summary"] '
      + '[data-testid="submit\\"],[data-testid=\\"outside"]');
  });
});

describe("PR #10 press target binding", () => {
  function pressAction(key: string, targeted: boolean): ExploreAction {
    return {
      intent: `press ${key}`,
      action: { kind: "press", key },
      target: {
        scope: { app: "demo-shop" },
        semantic: { role: "textbox", accessible_name: "用户名", purpose: "submit" },
        locatorCandidates: targeted
          ? [{ strategy: "role_name", role: "textbox", name: "用户名", exact: true }]
          : [],
      },
      expectedSideEffect: "L-WRITE",
    };
  }

  it("targeted press pauses; focus mismatch can never spend authorization", async () => {
    const browser = new StubBrowser();
    browser.nodes = [{ role: "textbox", name: "用户名", testId: "username" }];
    const session = new AgentBrowserExplorationSession({
      runCommand: browser.run,
    });
    await session.start(CONTEXT);
    // Even though the target resolves, actual key recipient (focused
    // element) is unverifiable: no global press is sent.
    const targeted = await session.performAction(pressAction("Enter", true));
    expect(targeted.status).toBe("PAUSED_FOR_HUMAN");
    expect(targeted.reason).toMatch(/target-level press is not supported/);
    expect(browser.count("press")).toBe(0);
    // Untargeted Enter stays UNKNOWN fail-closed in policy.
    const enter = await session.performAction(pressAction("Enter", false));
    expect(enter.status).toBe("PAUSED_FOR_HUMAN");
    expect(browser.count("press")).toBe(0);
    // Untargeted navigation key is page-level L-READ and executes.
    const esc = await session.performAction(pressAction("Escape", false));
    expect(esc.status).toBe("EXECUTED");
    expect(browser.commands).toContainEqual(["press", "Escape"]);
  });
});

class LoopSessionStub implements ExplorationSession {
  performCalls = 0;
  async start(): Promise<void> { /* noop */ }
  async observe(): Promise<Observation> {
    return {
      url: CONTEXT.baseUrl, snapshot: [], fields: {},
      observedAt: new Date().toISOString(),
    };
  }
  async performAction(): Promise<ActionResult> {
    this.performCalls += 1;
    return { status: "EXECUTED", matches: 1 };
  }
  async collectTrace(): Promise<ExplorationTrace> {
    return { explorationId: CONTEXT.explorationId, events: [] };
  }
  async close(): Promise<void> { /* noop */ }
}

function actionProposal(): unknown {
  return {
    status: "action",
    gap: "g1",
    step: { stepKey: "s1" },
    action: {
      intent: "view orders",
      action: { kind: "click" },
      target: {
        scope: { app: "demo-shop" },
        semantic: { role: "button", accessible_name: "查看订单", purpose: "view" },
        locatorCandidates: [
          { strategy: "role_name", role: "button", name: "查看订单", exact: true },
        ],
      },
      expectedSideEffect: "L-READ",
    },
  };
}

describe("PR #10 budget hard limit", () => {
  it("maxTokens capped by remaining budget; over-budget action never executes", async () => {
    const session = new LoopSessionStub();
    let seenMaxTokens = -1;
    const provider: LlmProvider = {
      providerId: "fake", modelId: "fake-1",
      async complete(request: ProviderRequest): Promise<ProviderResponse> {
        seenMaxTokens = request.maxTokens;
        return {
          content: JSON.stringify(actionProposal()),
          structured: actionProposal(),
          // Actual usage pushes total past the 1,000-token budget.
          usage: { inputTokens: 1_100, outputTokens: 50 },
          provider: "fake", model: "fake-1", finishReason: "stop",
        };
      },
    };
    const result = await runExploration({
      provider, session, context: CONTEXT, intent: "view", gaps: ["g1"],
      budget: new ExplorationBudget({ tokens: 1_000 }),
    });
    // Output cap deducts the estimated input reserve (preflight).
    expect(seenMaxTokens).toBeGreaterThan(0);
    expect(seenMaxTokens).toBeLessThan(1_000);
    expect(result.status).toBe("budget_exhausted");
    expect(session.performCalls).toBe(0);
    expect(result.draftSteps).toHaveLength(0);
  });

  it("every HTTP attempt counts, including provider-internal retries", async () => {
    const session = new LoopSessionStub();
    let calls = 0;
    const provider = new OpenAiCompatibleProvider({
      model: "m", apiKey: "k", sleep: async () => undefined,
      fetchImpl: async () => {
        calls += 1;
        if (calls < 3) {
          return new Response(JSON.stringify({
            error: { message: "slow down" },
            usage: { prompt_tokens: 10, completion_tokens: 0 },
          }), { status: 429, headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({
          choices: [{
            message: { content: JSON.stringify({ status: "done" }) },
            finish_reason: "stop",
          }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    const result = await runExploration({
      provider, session, context: CONTEXT, intent: "view", gaps: ["g1"],
    });
    expect(result.cost.providerCalls).toBe(3);
    expect(result.cost.providerFailures).toBe(2);
    expect(result.cost.tokens).toBe(35);
  });

  it("action proposal missing step.stepKey fails before executing any action", async () => {
    const session = new LoopSessionStub();
    const missingStep = actionProposal() as Record<string, unknown>;
    delete missingStep.step;
    const provider: LlmProvider = {
      providerId: "fake", modelId: "fake-1",
      async complete(): Promise<ProviderResponse> {
        return {
          content: JSON.stringify(missingStep),
          structured: missingStep,
          usage: { inputTokens: 10, outputTokens: 5 },
          provider: "fake", model: "fake-1", finishReason: "stop",
        };
      },
    };
    const result = await runExploration({
      provider, session, context: CONTEXT, intent: "view", gaps: ["g1"],
    });
    expect(result.status).toBe("failed");
    expect(result.reason).toContain("missing non-empty step.stepKey");
    expect(result.draftSteps).toHaveLength(0);
    expect(session.performCalls).toBe(0);
  });

  it("invalid proposal retries are each counted once as provider calls", async () => {
    const session = new LoopSessionStub();
    const provider: LlmProvider = {
      providerId: "fake", modelId: "fake-1",
      async complete(): Promise<ProviderResponse> {
        return {
          content: "{}", structured: { status: "bogus" },
          usage: { inputTokens: 10, outputTokens: 5 },
          provider: "fake", model: "fake-1", finishReason: "stop",
        };
      },
    };
    const result = await runExploration({
      provider, session, context: CONTEXT, intent: "view", gaps: ["g1"],
    });
    expect(result.status).toBe("failed");
    // Initial proposal + 2 bounded shape-only correction retries; each
    // provider response is counted once (never also as a failed call).
    expect(result.cost.providerCalls).toBe(3);
    expect(result.cost.providerFailures).toBe(0);
    expect(result.cost.tokens).toBe(45);
  });

  it("maxAttemptsPerStep counts attempts including the first", () => {
    const budget = new ExplorationBudget({ maxAttemptsPerStep: 2 });
    budget.recordStep("a");
    budget.recordStep("a");
    expect(() => budget.recordStep("a")).toThrow(/attempts/);
    const alias = new ExplorationBudget({ retriesPerStep: 1 });
    alias.recordStep("a");
    expect(() => alias.recordStep("a")).toThrow(/attempts/);
  });
});

describe("PR #10 BYOK endpoint safety", () => {
  it("non-loopback HTTP and other schemes rejected; loopback HTTP allowed", () => {
    for (const baseUrl of [
      "http://api.example.com/v1",
      "http://192.168.1.10:11434/v1",
      "ftp://example.com/v1",
      "ws://example.com/v1",
    ]) {
      expect(() => new OpenAiCompatibleProvider({
        model: "m", apiKey: "k", baseUrl,
      })).toThrow(/HTTPS|not allowed/);
    }
    for (const baseUrl of [
      "https://api.example.com/v1",
      "http://localhost:11434/v1",
      "http://127.0.0.1:11434/v1",
      "http://[::1]:11434/v1",
    ]) {
      expect(new OpenAiCompatibleProvider({
        model: "m", apiKey: "k", baseUrl,
      }).modelId).toBe("m");
    }
  });

  it("remote error text is secret-scrubbed", async () => {
    const provider = new OpenAiCompatibleProvider({
      model: "m", apiKey: "sk-super-secret-value",
      fetchImpl: async () => new Response(JSON.stringify({
        error: {
          message: "bad key sk-super-secret-value Bearer sk-super-secret-value",
        },
      }), { status: 401, headers: { "content-type": "application/json" } }),
    });
    const err = await provider.complete({
      system: "s", messages: [], maxTokens: 10, timeoutMs: 1_000,
    }).catch((e: unknown) => e) as Error;
    expect(err.message).not.toContain("sk-super-secret-value");
    expect(err.message).toContain("<redacted>");
  });
});

describe("PR #10 trace finalization", () => {
  it("completed and blocked both return traceReference; NK only on failure", async () => {
    const ref = {
      storage: "local" as const,
      manifest: ".rift/explorations/x/manifest.json",
      manifest_sha256: "abc",
    };
    let finalizeCalls = 0;
    const done: LlmProvider = {
      providerId: "fake", modelId: "fake-1",
      async complete(): Promise<ProviderResponse> {
        return {
          content: "{}", structured: { status: "done" },
          usage: { inputTokens: 1, outputTokens: 1 },
          provider: "fake", model: "fake-1", finishReason: "stop",
        };
      },
    };
    // No gaps: completed before session start, still finalized.
    const completed = await runExploration({
      provider: done, session: new LoopSessionStub(), context: CONTEXT,
      intent: "view", gaps: [],
      finalizeTrace: () => { finalizeCalls += 1; return ref; },
    });
    expect(completed.status).toBe("completed");
    expect(completed.traceReference).toEqual(ref);
    expect(completed.negativeKnowledge).toBeUndefined();

    const blocked = await runExploration({
      provider: {
        providerId: "fake", modelId: "fake-1",
        async complete(): Promise<ProviderResponse> {
          return {
            content: "{}", structured: { status: "blocked", reason: "nope" },
            usage: { inputTokens: 1, outputTokens: 1 },
            provider: "fake", model: "fake-1", finishReason: "stop",
          };
        },
      },
      session: new LoopSessionStub(), context: CONTEXT,
      intent: "view", gaps: ["g1"],
      finalizeTrace: () => { finalizeCalls += 1; return ref; },
    });
    expect(blocked.status).toBe("blocked");
    expect(blocked.traceReference).toEqual(ref);
    expect(blocked.negativeKnowledge?.trace).toEqual(ref);
    expect(finalizeCalls).toBe(2);
  });
});

describe("PR #10 evidence bundle integrity", () => {
  function makeTrace(): { projectRoot: string; recorder: TraceRecorder } {
    const projectRoot = mkdtempSync(join(tmpdir(), "rift-bundle-"));
    const recorder = new TraceRecorder({
      projectRoot, explorationId: "exp-bundle",
      scenarioId: "s", environment: "local",
    });

    describe("PR #10 trace directory containment", () => {
      it.each(["../outside", "nested/trace", "/tmp/escape", ".."])(
        "rejects unsafe exploration id %s before creating trace files",
        (explorationId) => {
          const projectRoot = mkdtempSync(join(tmpdir(), "rift-trace-id-"));
          expect(() => new TraceRecorder({
            projectRoot, explorationId, scenarioId: "s", environment: "local",
          })).toThrow(/explorationId/);
          expect(existsSync(join(projectRoot, ".rift"))).toBe(false);
        },
      );

      it("rejects trace storage roots redirected outside the project", () => {
        const projectRoot = mkdtempSync(join(tmpdir(), "rift-trace-root-"));
        const outsideRoot = mkdtempSync(join(tmpdir(), "rift-trace-outside-"));
        mkdirSync(join(projectRoot, ".rift"), { recursive: true });
        symlinkSync(
          outsideRoot, join(projectRoot, ".rift", "explorations"), "dir");
        expect(() => new TraceRecorder({
          projectRoot, explorationId: "safe-id",
          scenarioId: "s", environment: "local",
        })).toThrow(/escapes the project root/);
        expect(existsSync(join(outsideRoot, "safe-id"))).toBe(false);
      });
    });
    recorder.addEvidence("dom_snapshot", "snapshots", "obs-01.txt", "snap");
    recorder.finalize();
    return { projectRoot, recorder };
  }

  function writeManifest(
    traceDir: string,
    evidence: Array<{ kind: string; path: string; sha256: string }>,
  ): void {
    writeFileSync(join(traceDir, "manifest.json"), JSON.stringify({
      explorationId: "exp-bundle", scenarioId: "s", environment: "local",
      createdAt: new Date().toISOString(), evidence,
    }));
  }

  it("unregistered files never enter the bundle", () => {
    const { projectRoot, recorder } = makeTrace();
    writeFileSync(join(recorder.dir, "screenshots", "evil.png"), "evil");
    const outDir = join(projectRoot, "bundle");
    const bundle = exportEvidenceBundle({ traceDir: recorder.dir, outDir });
    expect(bundle.files).not.toContain("screenshots/evil.png");
    expect(existsSync(join(outDir, "screenshots", "evil.png"))).toBe(false);
    expect(bundle.files).toContain("snapshots/obs-01.txt");
    expect(bundle.files).toContain("trace.json");
    expect(bundle.files).toContain("manifest.json");
  });

  it("traversal, absolute path, symlink escape, nested outDir rejected", () => {
    const { projectRoot, recorder } = makeTrace();
    const outside = join(projectRoot, "outside.txt");
    writeFileSync(outside, "outside");
    const hash = sha256Of("outside");

    writeManifest(recorder.dir, [
      { kind: "trace", path: "../outside.txt", sha256: hash },
    ]);
    expect(() => exportEvidenceBundle({
      traceDir: recorder.dir, outDir: join(projectRoot, "b1"),
    })).toThrow(/unsafe trace evidence path/);

    writeManifest(recorder.dir, [
      { kind: "trace", path: outside, sha256: hash },
    ]);
    expect(() => exportEvidenceBundle({
      traceDir: recorder.dir, outDir: join(projectRoot, "b2"),
    })).toThrow(/unsafe trace evidence path/);

    mkdirSync(join(recorder.dir, "snapshots"), { recursive: true });
    symlinkSync(outside, join(recorder.dir, "snapshots", "link.txt"));
    writeManifest(recorder.dir, [
      { kind: "dom_snapshot", path: "snapshots/link.txt", sha256: hash },
    ]);
    expect(() => exportEvidenceBundle({
      traceDir: recorder.dir, outDir: join(projectRoot, "b3"),
    })).toThrow(/escapes trace dir/);

    const fresh = makeTrace();
    expect(() => exportEvidenceBundle({
      traceDir: fresh.recorder.dir,
      outDir: join(fresh.recorder.dir, "bundle"),
    })).toThrow(/must not be inside traceDir/);
  });
});

describe("explore input valueRef allowlist", () => {
  function fillInputAction(ref: string): ExploreAction {
    return {
      intent: "fill comment",
      action: { kind: "fill" },
      target: {
        scope: { app: "demo-shop" },
        semantic: { role: "textbox", accessible_name: "Comment", purpose: "fill" },
        locatorCandidates: [{
          strategy: "role_name", role: "textbox", name: "Comment", exact: true,
        }],
      },
      input: { valueRef: ref },
      expectedSideEffect: "L-WRITE",
    };
  }
  const PLANNED_FILL: PlannedAction[] = [{
    stepKey: "fill-comment", intent: "fill comment", actionKind: "fill",
    target: {
      accessibleName: "Comment", role: "textbox", scope: { app: "demo-shop" },
    },
  }];

  it("resolves a declared valueRef and never records its value", async () => {
    const browser = new StubBrowser();
    browser.nodes = [{ role: "textbox", name: "Comment" }];
    const session = new AgentBrowserExplorationSession({
      runCommand: browser.run,
      plannedActions: PLANNED_FILL,
      plannedMatchMode: "resolved-target",
      secretRefs: { "test-input": "RIFT_SECRET_TEST_INPUT" },
      allowedInputRefs: ["test-input"],
      env: { RIFT_SECRET_TEST_INPUT: "declared input value" },
    });
    await session.start(CONTEXT);
    const result = await session.performAction(fillInputAction("test-input"));
    expect(result.status).toBe("EXECUTED");
    const fillCmd = browser.commands.find((c) => c[0] === "fill");
    expect(fillCmd?.[1]).toBe("@e1");
    expect(fillCmd?.[2]).toBe("declared input value");
    expect(JSON.stringify(await session.collectTrace()))
      .not.toContain("declared input value");
  });

  it("refuses an undeclared valueRef even when the env var exists", async () => {
    const browser = new StubBrowser();
    browser.nodes = [{ role: "textbox", name: "Comment" }];
    const session = new AgentBrowserExplorationSession({
      runCommand: browser.run,
      plannedActions: PLANNED_FILL,
      plannedMatchMode: "resolved-target",
      secretRefs: {
        "test-input": "RIFT_SECRET_TEST_INPUT",
        "provider-key": "RIFT_SECRET_PROVIDER_KEY",
      },
      allowedInputRefs: ["test-input"],
      env: {
        RIFT_SECRET_TEST_INPUT: "declared input value",
        RIFT_SECRET_PROVIDER_KEY: "should-not-leak",
      },
    });
    await session.start(CONTEXT);
    const result = await session.performAction(fillInputAction("provider-key"));
    expect(result.status).toBe("FAILED");
    expect(result.reason).toMatch(/not declared in scenario input_refs/);
    expect(browser.count("fill")).toBe(0);
    expect(JSON.stringify(await session.collectTrace()))
      .not.toContain("should-not-leak");
  });
});

describe("explore snapshot glyph normalization", () => {
  it("strips icon-font private-use glyphs from observed accessible names", async () => {
    const browser = new StubBrowser();
    browser.nodes = [{ role: "link", name: "\uf12cNew Article" }];
    const session = new AgentBrowserExplorationSession({
      runCommand: browser.run,
    });
    await session.start(CONTEXT);
    const observation = await session.observe();
    const link = observation.snapshot.find((n) => n.role === "link");
    expect(link?.accessibleName).toBe("New Article");
  });
});
