/**
 * RFC-0002 Q1 / Step 3: first provider adapter behind the LlmProvider
 * contract. OpenAI-compatible HTTP chat completions with structured
 * output; explorer domain logic never depends on a concrete model SDK.
 * The BYOK key arrives only via secret reference resolution and is
 * never logged, traced, or included in errors.
 */
import { randomUUID } from "node:crypto";
import type {
  LlmProvider, ProviderErrorKind, ProviderRequest, ProviderResponse,
  ProviderUsage,
} from "./index.js";
import { estimateInputTokens } from "./budget.js";

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status?: number;
  /** Set when the onAttempt budget callback forbade further internal
   *  retries: the stop reason is budget exhaustion, not the raw
   *  provider failure, and callers must classify it as such. */
  readonly retryStopReason?: "budget_exhausted";
  /** Token usage when the provider reported it before failing, or a
   *  local input-token estimate (usage.estimated) when a failed
   *  response reported none. */
  readonly usage?: ProviderUsage;
  constructor(
    kind: ProviderErrorKind,
    message: string,
    options: {
      status?: number;
      usage?: ProviderUsage;
      retryStopReason?: "budget_exhausted";
    } = {},
  ) {
    super(message);
    this.name = "ProviderError";
    this.kind = kind;
    if (options.status !== undefined) this.status = options.status;
    if (options.usage) this.usage = options.usage;
    if (options.retryStopReason) this.retryStopReason = options.retryStopReason;
  }
  get retryable(): boolean {
    return this.kind === "RATE_LIMIT" || this.kind === "TIMEOUT"
      || this.kind === "UNAVAILABLE";
  }
}

/** framework.ai config shape (project schema, Step 1). */
export interface FrameworkAiConfig {
  enabled?: boolean;
  provider?: string;
  model?: string;
  api_key_secret?: string;
  /** OpenAI-compatible endpoint; non-loopback must be HTTPS
   *  (validateProviderBaseUrl enforces at construction). */
  base_url?: string;
}

export interface OpenAiCompatibleProviderOptions {
  model: string;
  /** Resolved BYOK key value. Callers resolve the secret reference;
   *  prefer createProviderFromConfig so plaintext stays out of config. */
  apiKey: string;
  providerId?: string;
  /** OpenAI-compatible base URL; default https://api.openai.com/v1. */
  baseUrl?: string;
  /** Retries for retryable errors (rate limit / timeout / unavailable). */
  maxRetries?: number;
  /** Stable conversation id sent as x-opencode-session to OpenCode Go. */
  sessionId?: string;
  /** Identifying user agent for provider request routing. */
  userAgent?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

interface ChatCompletionBody {
  model?: string;
  choices?: Array<{
    message?: { content?: string | null };
    finish_reason?: string;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; type?: string; code?: string };
}

function errorKindForStatus(status: number): ProviderErrorKind {
  if (status === 401 || status === 403) return "AUTH";
  if (status === 429) return "RATE_LIMIT";
  if (status === 408) return "TIMEOUT";
  if (status >= 500) return "UNAVAILABLE";
  return "INVALID_RESPONSE";
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * BYOK endpoint safety (PR #10): the API key must never travel over
 * plaintext HTTP to a non-loopback host. HTTPS anywhere; HTTP only
 * for explicitly recognized loopback (local model servers); every
 * other scheme is rejected at construction, before any request.
 */
export function validateProviderBaseUrl(baseUrl: string): string {
  let url: URL;
  try { url = new URL(baseUrl); } catch {
    throw new ProviderError("AUTH", `provider baseUrl is not a valid URL: ${baseUrl}`);
  }
  if (url.username || url.password) {
    throw new ProviderError(
      "AUTH", "provider baseUrl must not embed credentials");
  }
  if (url.protocol === "https:") return baseUrl.replace(/\/+$/, "");
  if (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) {
    return baseUrl.replace(/\/+$/, "");
  }
  throw new ProviderError(
    "AUTH",
    `provider baseUrl ${url.origin} is not allowed: non-loopback `
    + "endpoints must use HTTPS (HTTP only for localhost/127.0.0.1/::1)");
}

/** Rough fallback when a compatible endpoint omits usage: accounting
 *  must never silently record zero for a call that consumed tokens. */
function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export class OpenAiCompatibleProvider implements LlmProvider {
  readonly providerId: string;
  readonly modelId: string;
  // ECMAScript private: never enumerable/serializable into logs or traces.
  readonly #apiKey: string;
  private readonly baseUrl: string;
  private readonly maxRetries: number;
  private readonly sessionId: string;
  private readonly userAgent: string;
  private readonly sendOpenCodeSession: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: OpenAiCompatibleProviderOptions) {
    if (!options.model) throw new ProviderError("AUTH", "provider model is required");
    if (!options.apiKey) {
      throw new ProviderError(
        "AUTH", "provider API key is missing (resolve the BYOK secret reference first)");
    }
    this.providerId = options.providerId ?? "openai-compatible";
    this.modelId = options.model;
    this.#apiKey = options.apiKey;
    this.baseUrl = validateProviderBaseUrl(
      options.baseUrl ?? "https://api.openai.com/v1");
    this.sessionId = options.sessionId ?? `rift-explore-${randomUUID()}`;
    this.userAgent = options.userAgent ?? "rift-explorer/0.1.0";
    const host = new URL(this.baseUrl).hostname.toLowerCase();
    // OpenCode Go requires a stable x-opencode-session on text-model
    // requests (https://opencode.ai/docs/console/go/#where-can-i-use-it).
    this.sendOpenCodeSession = host === "opencode.ai"
      || host.endsWith(".opencode.ai");
    this.maxRetries = options.maxRetries ?? 2;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep
      ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Remove the BYOK key and credential-shaped text from remote
   *  error messages before they reach logs/traces (PR #10). */
  private scrub(text: string): string {
    return text
      .replaceAll(this.#apiKey, "<redacted>")
      .replace(/Bearer\s+\S+/gi, "Bearer <redacted>")
      .replace(/sk-[A-Za-z0-9_-]{8,}/g, "<redacted>");
  }

  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    let lastError: ProviderError | undefined;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const response = await this.completeOnce(request);
        request.onAttempt?.({
          attempt: attempt + 1, failed: false, usage: response.usage,
        });
        return response;
      } catch (e) {
        const raw = e instanceof ProviderError
          ? e
          : new ProviderError("UNAVAILABLE", `provider call failed: ${(e as Error).message}`);
        // Unified failure accounting (PR #10): EVERY failed attempt
        // without usage — HTTP error, timeout/abort, network failure —
        // charges the conservative local input estimate, flagged
        // estimated. The request may have reached the provider, so
        // its cost is never assumed zero; otherwise transport
        // failures would bypass the token budget through retries.
        // Errors already carrying usage (provider-reported, or an
        // estimate attached by completeOnce) are never re-estimated
        // or double-counted. Output tokens are never invented.
        const err = raw.usage ? raw : new ProviderError(raw.kind, raw.message, {
          ...(raw.status !== undefined ? { status: raw.status } : {}),
          usage: {
            inputTokens: estimateInputTokens(request.system, request.messages),
            outputTokens: 0,
            estimated: true,
          },
        });
        lastError = err;
        const mayRetry = request.onAttempt?.({
          attempt: attempt + 1, failed: true,
          ...(err.usage ? { usage: err.usage } : {}),
        });
        // Budget callback is authoritative: an attempt that exhausts
        // the budget forbids further internal retries, however
        // retryable the error (PR #10 final review). The thrown error
        // carries the stop reason explicitly so the loop classifies
        // budget exhaustion instead of a generic provider failure;
        // usage was already reported via onAttempt exactly once.
        if (mayRetry === false) {
          throw new ProviderError(err.kind, err.message, {
            ...(err.status !== undefined ? { status: err.status } : {}),
            ...(err.usage ? { usage: err.usage } : {}),
            retryStopReason: "budget_exhausted",
          });
        }
        if (!err.retryable || attempt === this.maxRetries) throw err;
        await this.sleep(Math.min(2_000, 250 * 2 ** attempt));
      }
    }
    throw lastError ?? new ProviderError("UNAVAILABLE", "provider call failed");
  }

  private async completeOnce(request: ProviderRequest): Promise<ProviderResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), request.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${this.#apiKey}`,
          "user-agent": this.userAgent,
          ...(this.sendOpenCodeSession
            ? { "x-opencode-session": this.sessionId } : {}),
        },
        body: JSON.stringify({
          model: this.modelId,
          max_tokens: request.maxTokens,
          messages: [
            { role: "system", content: request.system },
            ...request.messages,
          ],
          ...(request.responseSchema
            ? {
                response_format: {
                  type: "json_schema",
                  json_schema: {
                    name: "rift_explore_response",
                    strict: true,
                    schema: request.responseSchema,
                  },
                },
              }
            : {}),
        }),
      });
    } catch (e) {
      if ((e as Error).name === "AbortError") {
        throw new ProviderError(
          "TIMEOUT", `provider timed out after ${request.timeoutMs}ms`);
      }
      throw new ProviderError(
        "UNAVAILABLE",
        `provider endpoint unreachable: ${this.scrub((e as Error).message)}`);
    } finally {
      clearTimeout(timer);
    }

    const text = await response.text();
    let body: ChatCompletionBody | undefined;
    try { body = JSON.parse(text) as ChatCompletionBody; } catch { body = undefined; }
    if (!response.ok) {
      const kind = errorKindForStatus(response.status);
      // Never echo the request or key; remote error text is scrubbed
      // of credential-shaped content and truncated (PR #10).
      const detail = this.scrub(
        body?.error?.message?.slice(0, 200) ?? `HTTP ${response.status}`);
      // A failed response without usage must not record zero tokens:
      // the request still consumed input, and zero would let failed
      // retries bypass the token budget (PR #10). Fall back to the
      // conservative local input estimate, flagged estimated (budget
      // accounting only, never billing data); output is not invented.
      // A response WITH usage is recorded as reported, never also
      // estimated (no double counting).
      const usage: ProviderUsage = body?.usage
        ? {
            inputTokens: body.usage.prompt_tokens ?? 0,
            outputTokens: body.usage.completion_tokens ?? 0,
          }
        : {
            inputTokens: estimateInputTokens(
              request.system, request.messages),
            outputTokens: 0,
            estimated: true,
          };
      throw new ProviderError(kind, `provider error (${kind}): ${detail}`,
        { status: response.status, usage });
    }
    const choice = body?.choices?.[0];
    const content = choice?.message?.content;
    if (!body || typeof content !== "string") {
      // Preserve provider-reported usage and reason metadata even when
      // the model returned only reasoning/truncated output (finish=length):
      // failures must not under-count tokens or hide why content is absent.
      const usage: ProviderUsage | undefined = body?.usage
        ? {
            inputTokens: body.usage.prompt_tokens ?? 0,
            outputTokens: body.usage.completion_tokens ?? 0,
          }
        : undefined;
      const detail: string[] = [];
      if (choice?.finish_reason) detail.push(`finish_reason=${choice.finish_reason}`);
      const reasoning = (choice?.message as { reasoning_content?: unknown } | undefined)
        ?.reasoning_content;
      if (typeof reasoning === "string" && reasoning.length > 0) {
        detail.push("reasoning_content only, no final content");
      }
      throw new ProviderError(
        "INVALID_RESPONSE",
        `provider response has no message content`
        + (detail.length > 0 ? ` (${detail.join("; ")})` : ""),
        usage ? { usage } : {},
      );
    }
    const usage = {
      inputTokens: body.usage?.prompt_tokens
        ?? estimateTokens(request.system
          + request.messages.map((m) => m.content).join("")),
      outputTokens: body.usage?.completion_tokens ?? estimateTokens(content),
    };
    let structured: unknown;
    if (request.responseSchema) {
      try {
        structured = JSON.parse(content) as unknown;
      } catch {
        throw new ProviderError(
          "INVALID_RESPONSE",
          "provider structured output is not valid JSON",
          { usage });
      }
      if (structured === null || typeof structured !== "object") {
        throw new ProviderError(
          "INVALID_RESPONSE",
          "provider structured output is not a JSON object",
          { usage });
      }
    }
    return {
      content,
      ...(structured !== undefined ? { structured } : {}),
      usage,
      provider: this.providerId,
      model: body.model ?? this.modelId,
      finishReason: choice?.finish_reason === "length" ? "max_tokens" : "stop",
    };
  }
}

/**
 * Build the Step 3 provider from framework.ai config. The BYOK secret
 * reference resolves through the same convention as the rest of RIFT:
 * secretRefs[ref] names the environment variable, defaulting to
 * RIFT_SECRET_<REF>. Only the reference name appears in errors.
 */
export function createProviderFromConfig(
  config: FrameworkAiConfig | undefined,
  options: {
    secretRefs?: Record<string, string>;
    env?: Record<string, string | undefined>;
    baseUrl?: string;
    maxRetries?: number;
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): LlmProvider {
  if (!config?.enabled) {
    throw new ProviderError(
      "AUTH", "framework.ai.enabled is not true; exploration provider is disabled");
  }
  if (!config.model) {
    throw new ProviderError("AUTH", "framework.ai.model is not configured");
  }
  const providerId = config.provider ?? "openai-compatible";
  if (providerId !== "openai-compatible" && providerId !== "openai") {
    throw new ProviderError(
      "AUTH",
      `framework.ai.provider "${providerId}" has no Step 3 adapter (only openai-compatible)`);
  }
  const ref = config.api_key_secret;
  if (!ref) {
    throw new ProviderError(
      "AUTH", "framework.ai.api_key_secret is not configured (BYOK secret reference required)");
  }
  const env = options.env ?? process.env;
  const envName = options.secretRefs?.[ref]
    ?? `RIFT_SECRET_${ref.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
  const apiKey = env[envName];
  if (!apiKey) {
    throw new ProviderError(
      "AUTH",
      `BYOK secret reference "${ref}" is not set in the environment (${envName})`);
  }
  return new OpenAiCompatibleProvider({
    model: config.model,
    apiKey,
    providerId,
    ...(options.baseUrl ?? config.base_url
      ? { baseUrl: options.baseUrl ?? config.base_url } : {}),
    ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.sleep ? { sleep: options.sleep } : {}),
  });
}
