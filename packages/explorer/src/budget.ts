/**
 * RFC-0002 §6 / Step 3: four-dimension exploration budget with cost
 * accounting that includes failures. Draft values are configurable
 * starting points, not settled defaults (Q7: measure first).
 */

export interface ExplorationBudgetLimits {
  tokens: number;
  steps: number;
  wallClockMs: number;
  /** Maximum attempts for one step, INCLUDING the first attempt
   *  (not retries-after-first; PR #10 naming clarification). */
  maxAttemptsPerStep: number;
}

export interface ExplorationCost {
  /** Total tokens charged against the budget: provider-reported
   *  input+output PLUS estimatedTokens. */
  tokens: number;
  /** Provider-reported input tokens only (never estimates). */
  inputTokens: number;
  /** Provider-reported output tokens only (never invented). */
  outputTokens: number;
  /** Locally estimated tokens for failed responses that reported no
   *  usage (PR #10). Counted in `tokens` for budget enforcement but
   *  kept distinct from provider-reported usage — not billing data. */
  estimatedTokens: number;
  steps: number;
  wallClockMs: number;
  providerCalls: number;
  providerFailures: number;
  actionsExecuted: number;
  actionsDenied: number;
  actionsPaused: number;
}

export type BudgetDimension = "tokens" | "steps" | "wall_clock" | "attempts";

export class BudgetExceededError extends Error {
  readonly dimension: BudgetDimension;
  readonly cost: ExplorationCost;
  constructor(dimension: BudgetDimension, cost: ExplorationCost, detail: string) {
    super(`exploration budget exhausted (${dimension}): ${detail}`);
    this.name = "BudgetExceededError";
    this.dimension = dimension;
    this.cost = cost;
  }
}

/** RFC §6.1 draft values — configurable, not yet calibrated defaults. */
export const DRAFT_BUDGET: ExplorationBudgetLimits = {
  tokens: 100_000,
  steps: 60,
  wallClockMs: 15 * 60_000,
  maxAttemptsPerStep: 3,
};

/**
 * Preflight input-token ESTIMATE (PR #10): conservative per-script
 * density, NOT a uniform 4 chars/token. CJK text tokenizes at
 * roughly 1-1.5 chars/token in common BPE tokenizers, JSON/code
 * punctuation and digits are far denser than English prose, and a
 * safety margin is applied on top. This is still an approximation —
 * real tokenizers differ by model and content — so it cannot
 * guarantee a call stays under budget; it only refuses requests
 * that are very likely oversized before spending. Actual provider
 * usage remains the accounting truth after the call.
 */
const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af\uff00-\uffef]/;
const STRUCTURAL = /[{}[\]":,;()=<>/\\|@#$%^&*+~`]/;

function estimateTextTokens(text: string): number {
  let tokens = 0;
  let structural = 0;
  for (const ch of text) {
    if (CJK.test(ch)) tokens += 1; // ~1 char/token, conservative end
    else if (STRUCTURAL.test(ch)) { tokens += 0.5; structural += 1; }
    else if (ch.charCodeAt(0) > 127) tokens += 0.5; // other scripts/emoji
    else if (/[0-9]/.test(ch)) tokens += 0.5; // digits tokenize densely
    else tokens += 0.25; // ASCII prose ~4 chars/token
  }
  // JSON/code density uplift: symbol-heavy content (long JSON,
  // source code) tokenizes denser than the per-char classes above.
  if (text.length > 0 && structural / text.length > 0.08) tokens *= 1.5;
  return tokens;
}

export function estimateInputTokens(
  system: string,
  messages: Array<{ role: string; content: string }>,
): number {
  const raw = estimateTextTokens(system)
    + messages.reduce(
      (sum, m) => sum + estimateTextTokens(m.content)
        + estimateTextTokens(m.role), 0);
  // 15% safety margin + per-message framing overhead.
  return Math.ceil(raw * 1.15) + 4 * (messages.length + 1);
}

export class ExplorationBudget {
  private readonly limits: ExplorationBudgetLimits;
  private readonly now: () => number;
  private readonly startedAt: number;
  private tokens = 0;
  private inputTokens = 0;
  private outputTokens = 0;
  private estimatedTokens = 0;
  private steps = 0;
  private providerCalls = 0;
  private providerFailures = 0;
  private actionsExecuted = 0;
  private actionsDenied = 0;
  private actionsPaused = 0;
  private readonly stepAttempts = new Map<string, number>();

  constructor(
    limits: Partial<ExplorationBudgetLimits>
      & { /** @deprecated alias for maxAttemptsPerStep */ retriesPerStep?: number } = {},
    options: { now?: () => number } = {},
  ) {
    const { retriesPerStep, ...rest } = limits;
    this.limits = {
      ...DRAFT_BUDGET, ...rest,
      ...(rest.maxAttemptsPerStep === undefined && retriesPerStep !== undefined
        ? { maxAttemptsPerStep: retriesPerStep } : {}),
    };
    this.now = options.now ?? Date.now;
    this.startedAt = this.now();
  }

  get limitValues(): ExplorationBudgetLimits { return { ...this.limits }; }

  cost(): ExplorationCost {
    return {
      tokens: this.tokens,
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      estimatedTokens: this.estimatedTokens,
      steps: this.steps,
      wallClockMs: Math.max(0, this.now() - this.startedAt),
      providerCalls: this.providerCalls,
      providerFailures: this.providerFailures,
      actionsExecuted: this.actionsExecuted,
      actionsDenied: this.actionsDenied,
      actionsPaused: this.actionsPaused,
    };
  }

  /** Throws BudgetExceededError when any dimension is exhausted.
   *  Checked before spending more (provider call / action). */
  assertWithinBudget(): void {
    const cost = this.cost();
    if (cost.tokens >= this.limits.tokens) {
      throw new BudgetExceededError(
        "tokens", cost, `${cost.tokens}/${this.limits.tokens} tokens used`);
    }
    if (cost.steps >= this.limits.steps) {
      throw new BudgetExceededError(
        "steps", cost, `${cost.steps}/${this.limits.steps} steps used`);
    }
    if (cost.wallClockMs >= this.limits.wallClockMs) {
      throw new BudgetExceededError(
        "wall_clock", cost,
        `${cost.wallClockMs}/${this.limits.wallClockMs}ms elapsed`);
    }
  }

  /** Tokens still available; loop caps each request's maxTokens at
   *  this so a single call cannot request beyond the hard limit. */
  /** Non-throwing budget check for provider retry callbacks. */
  canContinue(): boolean {
    try { this.assertWithinBudget(); return true; }
    catch { return false; }
  }

  remainingTokens(): number {
    return Math.max(0, this.limits.tokens - this.tokens);
  }

  /** Record one provider HTTP attempt, success or failure. Every
   *  attempt counts, including internal retries (PR #10): cost
   *  accounting includes failures (RFC §6.2). Usage is recorded when
   *  the provider reported it, even on failure. Estimated usage
   *  (failed response without reported usage) charges the budget
   *  total but is tracked separately in estimatedTokens, never
   *  merged into provider-reported input/output. */
  recordProviderCall(
    usage: {
      inputTokens: number; outputTokens: number; estimated?: boolean;
    } | undefined,
    failed: boolean,
  ): void {
    this.providerCalls += 1;
    if (failed) this.providerFailures += 1;
    if (usage) {
      this.tokens += usage.inputTokens + usage.outputTokens;
      if (usage.estimated) {
        this.estimatedTokens += usage.inputTokens + usage.outputTokens;
      } else {
        this.inputTokens += usage.inputTokens;
        this.outputTokens += usage.outputTokens;
      }
    }
  }

  /** Record one exploration step attempt. Throws when the step budget
   *  or the per-step max-attempts ceiling is exhausted. */
  recordStep(stepKey: string): void {
    this.steps += 1;
    const attempts = (this.stepAttempts.get(stepKey) ?? 0) + 1;
    this.stepAttempts.set(stepKey, attempts);
    if (attempts > this.limits.maxAttemptsPerStep) {
      throw new BudgetExceededError(
        "attempts", this.cost(),
        `step "${stepKey}" attempted ${attempts} times `
        + `(max attempts per step ${this.limits.maxAttemptsPerStep})`);
    }
    if (this.steps > this.limits.steps) {
      throw new BudgetExceededError(
        "steps", this.cost(), `${this.steps}/${this.limits.steps} steps used`);
    }
  }

  recordActionOutcome(status: "EXECUTED" | "DENIED" | "PAUSED_FOR_HUMAN" | "FAILED"): void {
    if (status === "EXECUTED") this.actionsExecuted += 1;
    else if (status === "DENIED") this.actionsDenied += 1;
    else if (status === "PAUSED_FOR_HUMAN") this.actionsPaused += 1;
  }
}
