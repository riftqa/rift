import { describe, expect, it } from "vitest";
import {
  AgentBrowserExplorationSession,
  ExplorationBudget,
  OpenAiCompatibleProvider,
  estimateInputTokens,
  redactUrl,
  runExploration,
  type ActionResult,
  type ExploreContext,
  type ExplorationSession,
  type ExplorationTrace,
  type LlmProvider,
  type Observation,
  type ProviderRequest,
  type ProviderResponse,
} from "../../packages/explorer/src/index.js";

const CONTEXT: ExploreContext = {
  explorationId: "exp-final",
  scenarioId: "s",
  environment: "local",
  baseUrl: "http://127.0.0.1:4173/",
  scenarioAuthorization: "L-WRITE",
  budget: { tokens: 100_000, steps: 60, wallClockMs: 900_000 },
};

class SessionStub implements ExplorationSession {
  performCalls = 0;
  closeCalls = 0;
  startError: Error | undefined;
  url = CONTEXT.baseUrl;
  async start(): Promise<void> {
    if (this.startError) throw this.startError;
  }
  async observe(): Promise<Observation> {
    return {
      url: this.url, snapshot: [], fields: {},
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
  async close(): Promise<void> { this.closeCalls += 1; }
}

function doneProvider(
  seen?: (request: ProviderRequest) => void,
): LlmProvider {
  return {
    providerId: "fake", modelId: "fake-1",
    async complete(request: ProviderRequest): Promise<ProviderResponse> {
      seen?.(request);
      return {
        content: "{}", structured: { status: "done" },
        usage: { inputTokens: 1, outputTokens: 1 },
        provider: "fake", model: "fake-1", finishReason: "stop",
      };
    },
  };
}

describe("PR #10 provider retry budget enforcement", () => {
  it("first 429 exhausting budget forbids any further HTTP attempt", async () => {
    const session = new SessionStub();
    let httpCalls = 0;
    const provider = new OpenAiCompatibleProvider({
      model: "m", apiKey: "k", sleep: async () => undefined,
      fetchImpl: async () => {
        httpCalls += 1;
        return new Response(JSON.stringify({
          error: { message: "slow down" },
          // One attempt alone exhausts the 1,000-token budget.
          usage: { prompt_tokens: 2_000, completion_tokens: 0 },
        }), { status: 429, headers: { "content-type": "application/json" } });
      },
    });
    const result = await runExploration({
      provider, session, context: CONTEXT, intent: "view", gaps: ["g1"],
      budget: new ExplorationBudget({ tokens: 1_000 }),
    });
    expect(httpCalls).toBe(1);
    expect(result.cost.providerCalls).toBe(1);
    expect(result.cost.providerFailures).toBe(1);
    expect(session.performCalls).toBe(0);
  });

  it("onAttempt returning false stops provider-internal retry directly", async () => {
    let httpCalls = 0;
    const provider = new OpenAiCompatibleProvider({
      model: "m", apiKey: "k", sleep: async () => undefined,
      fetchImpl: async () => {
        httpCalls += 1;
        return new Response(JSON.stringify({
          error: { message: "slow down" },
        }), { status: 429, headers: { "content-type": "application/json" } });
      },
    });
    await expect(provider.complete({
      system: "s", messages: [], maxTokens: 10, timeoutMs: 1_000,
      onAttempt: () => false,
    })).rejects.toThrow(/RATE_LIMIT/);
    expect(httpCalls).toBe(1);
  });
});

describe("PR #10 input token preflight", () => {
  it("long history/intent exceeding input budget never calls provider", async () => {
    const session = new SessionStub();
    let providerCalls = 0;
    const result = await runExploration({
      provider: doneProvider(() => { providerCalls += 1; }),
      session, context: CONTEXT,
      // ~40k chars of intent alone estimates ~10k input tokens.
      intent: "x".repeat(40_000), gaps: ["g1"],
      budget: new ExplorationBudget({ tokens: 1_000 }),
    });
    expect(providerCalls).toBe(0);
    expect(result.status).toBe("budget_exhausted");
    expect(result.reason).toMatch(/provider not called/);
    expect(result.cost.providerCalls).toBe(0);
  });

  it("output maxTokens deducts the estimated input reserve", async () => {
    const session = new SessionStub();
    let seenMaxTokens = -1;
    let seenMessages: ProviderRequest["messages"] = [];
    let seenSystem = "";
    const result = await runExploration({
      provider: doneProvider((request) => {
        seenMaxTokens = request.maxTokens;
        seenMessages = request.messages.map((m) => ({ ...m }));
        seenSystem = request.system;
      }),
      session, context: CONTEXT, intent: "view orders", gaps: ["g1"],
      budget: new ExplorationBudget({ tokens: 1_000 }),
    });
    const estimate = estimateInputTokens(seenSystem, seenMessages);
    expect(estimate).toBeGreaterThan(0);
    expect(seenMaxTokens).toBe(1_000 - estimate);
    expect(seenMaxTokens).toBeLessThan(1_000);
    // Actual usage accounting unchanged by the estimate.
    expect(result.cost.tokens).toBe(2);
  });
});

describe("PR #10 URL secret redaction", () => {
  it("redacts userinfo and sensitive query/fragment params", () => {
    const redacted = redactUrl(
      "https://user:p4ss@example.com/cb?access_token=tok123&code=abc"
      + "&secret=s3&session=ses9&next=/orders#id_token=xyz");
    for (const secret of ["p4ss", "tok123", "abc", "s3", "ses9", "xyz", "user:"]) {
      expect(redacted).not.toContain(secret);
    }
    expect(redacted).toContain("access_token=REDACTED");
    expect(redacted).toContain("next=%2Forders");
    expect(redactUrl("/orders?session_id=zzz&page=2"))
      .toBe("/orders?session_id=REDACTED&page=2");
    expect(redactUrl("/orders?page=2")).toBe("/orders?page=2");
  });

  it("observation, trace, and prompt never expose URL credentials", async () => {
    const secretUrl = "http://127.0.0.1:4173/cb?access_token=tok123&code=abc";
    const commands: string[][] = [];
    const run = async (args: string[]) => {
      const cmd = args.slice(2);
      commands.push(cmd);
      const json = (data: unknown) => ({
        code: 0,
        stdout: JSON.stringify({ success: true, data }), stderr: "",
      });
      if (cmd[0] === "get") return json({ url: secretUrl });
      if (cmd[0] === "snapshot") return json({ refs: {}, snapshot: "" });
      return { code: 0, stdout: "ok", stderr: "" };
    };
    const session = new AgentBrowserExplorationSession({ runCommand: run });
    await session.start(CONTEXT);
    const observation = await session.observe();
    expect(observation.url).not.toContain("tok123");
    expect(observation.url).toContain("access_token=REDACTED");
    const trace = await session.collectTrace();
    expect(JSON.stringify(trace)).not.toContain("tok123");
    expect(JSON.stringify(trace)).not.toContain("code=abc");
    await session.close();

    // Loop prompt: even a stub session returning a raw secret URL is
    // redacted before it reaches the provider.
    const stub = new SessionStub();
    stub.url = secretUrl;
    let prompt = "";
    await runExploration({
      provider: doneProvider((request) => {
        prompt = request.messages.map((m) => m.content).join("\n");
      }),
      session: stub, context: CONTEXT, intent: "view", gaps: ["g1"],
    });
    expect(prompt).not.toContain("tok123");
    expect(prompt).toContain("access_token=REDACTED");
  });

  it("sanitizedAction open path is redacted in trace", async () => {
    const run = async (args: string[]) => {
      const cmd = args.slice(2);
      const json = (data: unknown) => ({
        code: 0,
        stdout: JSON.stringify({ success: true, data }), stderr: "",
      });
      if (cmd[0] === "get") return json({ url: CONTEXT.baseUrl });
      if (cmd[0] === "snapshot") return json({ refs: {}, snapshot: "" });
      return { code: 0, stdout: "ok", stderr: "" };
    };
    const session = new AgentBrowserExplorationSession({
      runCommand: run,
      policyRules: { readPaths: ["/cb?access_token=tok123&secret=s3"] },
    });
    await session.start(CONTEXT);
    const result = await session.performAction({
      intent: "open callback",
      action: { kind: "open", path: "/cb?access_token=tok123&secret=s3" },
      target: {
        scope: { app: "demo-shop" },
        semantic: { role: "link", purpose: "open" },
        locatorCandidates: [],
      },
      expectedSideEffect: "L-READ",
    });
    expect(result.status).toBe("EXECUTED");
    const trace = await session.collectTrace();
    expect(JSON.stringify(trace)).not.toContain("tok123");
    expect(JSON.stringify(trace)).not.toContain("secret=s3");
    await session.close();
  });
});

describe("PR #10 session lifecycle", () => {
  it("start failure closes, finalizes trace, returns failed terminal", async () => {
    const session = new SessionStub();
    session.startError = new Error("browser failed to launch");
    const ref = {
      storage: "local" as const,
      manifest: ".rift/explorations/x/manifest.json",
      manifest_sha256: "abc",
    };
    let finalizeCalls = 0;
    const result = await runExploration({
      provider: doneProvider(), session, context: CONTEXT,
      intent: "view", gaps: ["g1"],
      finalizeTrace: () => { finalizeCalls += 1; return ref; },
    });
    expect(result.status).toBe("failed");
    expect(result.reason).toMatch(/session start failed/);
    expect(session.closeCalls).toBe(1);
    expect(finalizeCalls).toBe(1);
    expect(result.traceReference).toEqual(ref);
    expect(result.negativeKnowledge?.trace).toEqual(ref);
  });

  it("finalize failure on start failure fakes no trace reference", async () => {
    const session = new SessionStub();
    session.startError = new Error("boom");
    const result = await runExploration({
      provider: doneProvider(), session, context: CONTEXT,
      intent: "view", gaps: ["g1"],
      finalizeTrace: () => { throw new Error("disk full"); },
    });
    expect(result.status).toBe("failed");
    expect(session.closeCalls).toBe(1);
    expect(result.traceReference).toBeUndefined();
    expect(result.negativeKnowledge).toBeUndefined();
  });
});

describe("PR #10 retry budget exhaustion classification", () => {
  it("429 usage exactly exhausting budget ends budget_exhausted, no retry, no double count", async () => {
    const session = new SessionStub();
    let httpCalls = 0;
    const provider = new OpenAiCompatibleProvider({
      model: "m", apiKey: "k", sleep: async () => undefined,
      fetchImpl: async () => {
        httpCalls += 1;
        return new Response(JSON.stringify({
          error: { message: "slow down" },
          // Exactly the 1,000-token budget: exhausted, not exceeded.
          usage: { prompt_tokens: 1_000, completion_tokens: 0 },
        }), { status: 429, headers: { "content-type": "application/json" } });
      },
    });
    const ref = {
      storage: "local" as const,
      manifest: ".rift/explorations/x/manifest.json",
      manifest_sha256: "abc",
    };
    const result = await runExploration({
      provider, session, context: CONTEXT, intent: "view", gaps: ["g1"],
      budget: new ExplorationBudget({ tokens: 1_000 }),
      finalizeTrace: () => ref,
    });
    expect(httpCalls).toBe(1);
    expect(result.status).toBe("budget_exhausted");
    expect(result.negativeKnowledge?.reason).toBe("BUDGET_EXHAUSTED");
    // Attempt and usage recorded exactly once.
    expect(result.cost.providerCalls).toBe(1);
    expect(result.cost.providerFailures).toBe(1);
    expect(result.cost.tokens).toBe(1_000);
    expect(session.performCalls).toBe(0);
  });

  it("provider surfaces retryStopReason when onAttempt forbids retry", async () => {
    const provider = new OpenAiCompatibleProvider({
      model: "m", apiKey: "k", sleep: async () => undefined,
      fetchImpl: async () => new Response(JSON.stringify({
        error: { message: "slow down" },
        usage: { prompt_tokens: 10, completion_tokens: 0 },
      }), { status: 429, headers: { "content-type": "application/json" } }),
    });
    const err = await provider.complete({
      system: "s", messages: [], maxTokens: 10, timeoutMs: 1_000,
      onAttempt: () => false,
    }).catch((e: unknown) => e) as { retryStopReason?: string; kind?: string };
    expect(err.kind).toBe("RATE_LIMIT");
    expect(err.retryStopReason).toBe("budget_exhausted");
  });
});

describe("PR #10 conservative input token estimation", () => {
  const estimate = (content: string) =>
    estimateInputTokens("", [{ role: "user", content }]);

  it("CJK is not estimated at 4 chars/token", () => {
    const cjk = "查看订单详情并申请退款".repeat(10); // 110 CJK chars
    // Uniform 4 chars/token would say ~28; conservative ~1 char/token.
    expect(estimate(cjk)).toBeGreaterThanOrEqual(cjk.length);
  });

  it("mixed Chinese/English and long JSON/code are not underestimated", () => {
    const mixed = "view orders 查看历史订单详情 refund 申请退款 ".repeat(10);
    expect(estimate(mixed)).toBeGreaterThan(mixed.length / 4 * 1.5);
    const json = JSON.stringify({
      orders: Array.from({ length: 50 }, (_, i) => ({
        id: `ORD-${1000 + i}`, status: "待支付", total: 199.99,
        items: [{ sku: "A-1", qty: 2 }],
      })),
    });
    expect(estimate(json)).toBeGreaterThan(json.length / 3);
    const code = "const x = items.filter((i) => i.qty > 0).map((i) => i.sku);"
      .repeat(20);
    expect(estimate(code)).toBeGreaterThan(code.length / 4 * 1.3);
    // Plain English prose stays near the classic density.
    const prose = "the quick brown fox jumps over the lazy dog ".repeat(10);
    expect(estimate(prose)).toBeLessThan(prose.length / 3);
  });

  it("CJK intent that uniform estimation would pass is refused preflight", async () => {
    const session = new SessionStub();
    let providerCalls = 0;
    const result = await runExploration({
      provider: doneProvider(() => { providerCalls += 1; }),
      session, context: CONTEXT,
      // 900 CJK chars: uniform estimate ~225 tokens (would call),
      // conservative estimate ~900+ tokens (refused at 1,000 budget
      // once system prompt + observation are included).
      intent: "查".repeat(900), gaps: ["g1"],
      budget: new ExplorationBudget({ tokens: 1_000 }),
    });
    expect(providerCalls).toBe(0);
    expect(result.status).toBe("budget_exhausted");
  });
});

describe("PR #10 failed provider usage fallback", () => {
  const ref = {
    storage: "local" as const,
    manifest: ".rift/explorations/x/manifest.json",
    manifest_sha256: "abc",
  };

  function failingProvider(
    status: number,
    body: unknown,
    options: { maxRetries?: number; onCall?: () => void } = {},
  ): OpenAiCompatibleProvider {
    return new OpenAiCompatibleProvider({
      model: "m", apiKey: "k", sleep: async () => undefined,
      maxRetries: options.maxRetries ?? 0,
      fetchImpl: async () => {
        options.onCall?.();
        return new Response(JSON.stringify(body), {
          status, headers: { "content-type": "application/json" },
        });
      },
    });
  }

  it("429 without usage: estimated input enters budget, flagged estimated", async () => {
    const attempts: Array<{ failed: boolean; usage?: unknown }> = [];
    const provider = failingProvider(429, { error: { message: "slow down" } });
    const system = "propose one action";
    const messages = [{ role: "user" as const, content: "查看订单详情 ".repeat(20) }];
    const err = await provider.complete({
      system, messages, maxTokens: 10, timeoutMs: 1_000,
      onAttempt: (info) => { attempts.push(info); },
    }).catch((e: unknown) => e) as {
      kind?: string;
      usage?: { inputTokens: number; outputTokens: number; estimated?: boolean };
    };
    const estimate = estimateInputTokens(system, messages);
    expect(err.kind).toBe("RATE_LIMIT");
    // Estimated input only: output is never invented for a failure.
    expect(err.usage).toEqual({
      inputTokens: estimate, outputTokens: 0, estimated: true,
    });
    expect(attempts).toEqual([{ attempt: 1, failed: true, usage: err.usage }]);

    const budget = new ExplorationBudget({ tokens: 100_000 });
    budget.recordProviderCall(err.usage, true);
    const cost = budget.cost();
    expect(cost.tokens).toBe(estimate);
    expect(cost.estimatedTokens).toBe(estimate);
    // Distinct from provider-reported usage, never billing data.
    expect(cost.inputTokens).toBe(0);
    expect(cost.outputTokens).toBe(0);
    expect(cost.providerFailures).toBe(1);
  });

  it("500 without usage: loop charges estimate, NK and failures correct", async () => {
    const session = new SessionStub();
    const result = await runExploration({
      provider: failingProvider(500, { error: { message: "boom" } }),
      session, context: CONTEXT, intent: "view", gaps: ["g1"],
      finalizeTrace: () => ref,
    });
    expect(result.status).toBe("failed");
    expect(result.cost.providerCalls).toBe(1);
    expect(result.cost.providerFailures).toBe(1);
    expect(result.cost.estimatedTokens).toBeGreaterThan(0);
    expect(result.cost.tokens).toBe(result.cost.estimatedTokens);
    expect(result.cost.inputTokens).toBe(0);
    expect(result.cost.outputTokens).toBe(0);
    expect(result.negativeKnowledge?.reason).toBe("ENV_UNAVAILABLE");
    expect(result.negativeKnowledge?.tokens_used).toBe(result.cost.tokens);
    expect(session.performCalls).toBe(0);
  });

  it("consecutive no-usage failures exhaust budget and stop HTTP retries", async () => {
    const session = new SessionStub();
    let httpCalls = 0;
    let perAttemptEstimate = 0;
    const provider = new OpenAiCompatibleProvider({
      model: "m", apiKey: "k", sleep: async () => undefined,
      maxRetries: 5,
      fetchImpl: async (_url, init) => {
        httpCalls += 1;
        const body = JSON.parse(String(init?.body)) as {
          messages: Array<{ role: string; content: string }>;
        };
        const [system, ...messages] = body.messages;
        perAttemptEstimate = estimateInputTokens(
          system?.content ?? "",
          messages as Array<{ role: "user" | "assistant"; content: string }>);
        return new Response(JSON.stringify({
          error: { message: "boom" },
        }), { status: 500, headers: { "content-type": "application/json" } });
      },
    });
    const result = await runExploration({
      provider, session, context: CONTEXT, intent: "view", gaps: ["g1"],
      // One estimated failure fits within 2,000 tokens; the next exhausts
      // internal retries must stop long before maxRetries is reached.
      budget: new ExplorationBudget({ tokens: 2_000 }),
      finalizeTrace: () => ref,
    });
    expect(perAttemptEstimate).toBeGreaterThan(0);
    expect(httpCalls).toBeGreaterThanOrEqual(1);
    expect(httpCalls).toBeLessThan(6);
    expect(result.status).toBe("budget_exhausted");
    expect(result.negativeKnowledge?.reason).toBe("BUDGET_EXHAUSTED");
    expect(result.cost.providerCalls).toBe(httpCalls);
    expect(result.cost.providerFailures).toBe(httpCalls);
    expect(result.cost.estimatedTokens).toBe(httpCalls * perAttemptEstimate);
    expect(result.cost.tokens).toBe(result.cost.estimatedTokens);
    expect(result.cost.inputTokens).toBe(0);
    expect(result.cost.outputTokens).toBe(0);
    expect(session.performCalls).toBe(0);
  });

  it("failure with actual usage is never also estimated or double-counted", async () => {
    const session = new SessionStub();
    const result = await runExploration({
      provider: failingProvider(500, {
        error: { message: "boom" },
        usage: { prompt_tokens: 40, completion_tokens: 0 },
      }),
      session, context: CONTEXT, intent: "view", gaps: ["g1"],
      finalizeTrace: () => ref,
    });
    expect(result.status).toBe("failed");
    expect(result.cost.providerCalls).toBe(1);
    expect(result.cost.providerFailures).toBe(1);
    expect(result.cost.tokens).toBe(40);
    expect(result.cost.inputTokens).toBe(40);
    expect(result.cost.outputTokens).toBe(0);
    expect(result.cost.estimatedTokens).toBe(0);
    expect(result.negativeKnowledge?.tokens_used).toBe(40);
  });

  function transportFailingProvider(
    failure: () => Error,
    options: { maxRetries?: number; onCall?: () => void } = {},
  ): OpenAiCompatibleProvider {
    return new OpenAiCompatibleProvider({
      model: "m", apiKey: "k", sleep: async () => undefined,
      maxRetries: options.maxRetries ?? 0,
      fetchImpl: async () => {
        options.onCall?.();
        throw failure();
      },
    });
  }

  it("TIMEOUT without usage: estimated input enters budget", async () => {
    const attempts: Array<{ failed: boolean; usage?: unknown }> = [];
    const abort = new Error("aborted");
    abort.name = "AbortError";
    const provider = transportFailingProvider(() => abort);
    const system = "propose one action";
    const messages = [{ role: "user" as const, content: "查看订单详情 ".repeat(20) }];
    const err = await provider.complete({
      system, messages, maxTokens: 10, timeoutMs: 1_000,
      onAttempt: (info) => { attempts.push(info); },
    }).catch((e: unknown) => e) as {
      kind?: string;
      usage?: { inputTokens: number; outputTokens: number; estimated?: boolean };
    };
    const estimate = estimateInputTokens(system, messages);
    expect(err.kind).toBe("TIMEOUT");
    expect(err.usage).toEqual({
      inputTokens: estimate, outputTokens: 0, estimated: true,
    });
    expect(attempts).toEqual([{ attempt: 1, failed: true, usage: err.usage }]);
    const budget = new ExplorationBudget({ tokens: 100_000 });
    budget.recordProviderCall(err.usage, true);
    expect(budget.cost().tokens).toBe(estimate);
    expect(budget.cost().estimatedTokens).toBe(estimate);
    expect(budget.cost().inputTokens).toBe(0);
    expect(budget.cost().providerFailures).toBe(1);
  });

  it("UNAVAILABLE without usage: loop charges estimate, NK correct", async () => {
    const session = new SessionStub();
    const result = await runExploration({
      provider: transportFailingProvider(
        () => new TypeError("fetch failed")),
      session, context: CONTEXT, intent: "view", gaps: ["g1"],
      finalizeTrace: () => ref,
    });
    expect(result.status).toBe("failed");
    expect(result.cost.providerCalls).toBe(1);
    expect(result.cost.providerFailures).toBe(1);
    expect(result.cost.estimatedTokens).toBeGreaterThan(0);
    expect(result.cost.tokens).toBe(result.cost.estimatedTokens);
    expect(result.cost.inputTokens).toBe(0);
    expect(result.cost.outputTokens).toBe(0);
    expect(result.negativeKnowledge?.reason).toBe("ENV_UNAVAILABLE");
    expect(result.negativeKnowledge?.tokens_used).toBe(result.cost.tokens);
    expect(session.performCalls).toBe(0);
  });

  it("consecutive network failures exhaust budget and stop HTTP retries", async () => {
    const session = new SessionStub();
    let httpCalls = 0;
    const result = await runExploration({
      provider: transportFailingProvider(
        () => new TypeError("fetch failed"),
        { maxRetries: 5, onCall: () => { httpCalls += 1; } }),
      session, context: CONTEXT, intent: "view", gaps: ["g1"],
      budget: new ExplorationBudget({ tokens: 2_000 }),
      finalizeTrace: () => ref,
    });
    expect(httpCalls).toBeGreaterThanOrEqual(1);
    expect(httpCalls).toBeLessThan(6);
    expect(result.status).toBe("budget_exhausted");
    expect(result.negativeKnowledge?.reason).toBe("BUDGET_EXHAUSTED");
    expect(result.cost.providerCalls).toBe(httpCalls);
    expect(result.cost.providerFailures).toBe(httpCalls);
    expect(result.cost.tokens).toBe(result.cost.estimatedTokens);
    expect(result.cost.estimatedTokens).toBeGreaterThanOrEqual(300);
    expect(result.cost.inputTokens).toBe(0);
    expect(session.performCalls).toBe(0);
  });

  it("already-estimated usage is never re-estimated or double-counted", async () => {
    // 429 without usage gets its estimate in completeOnce; the
    // unified failure layer must pass it through untouched, exactly
    // once per attempt, even across retries.
    let httpCalls = 0;
    const attempts: Array<{ usage?: { inputTokens: number; estimated?: boolean } }> = [];
    const provider = failingProvider(
      429, { error: { message: "slow down" } },
      { maxRetries: 2, onCall: () => { httpCalls += 1; } });
    const system = "propose one action";
    const messages = [{ role: "user" as const, content: "view orders" }];
    await provider.complete({
      system, messages, maxTokens: 10, timeoutMs: 1_000,
      onAttempt: (info) => { attempts.push(info); },
    }).catch(() => undefined);
    const estimate = estimateInputTokens(system, messages);
    expect(httpCalls).toBe(3);
    expect(attempts).toHaveLength(3);
    for (const a of attempts) {
      expect(a.usage).toEqual({
        inputTokens: estimate, outputTokens: 0, estimated: true,
      });
    }
  });
});
