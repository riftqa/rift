import { describe, expect, it } from "vitest";
import {
  browserSessionName,
  candidateContentHash,
  canonicalize,
  isExplorationAllowed,
  negativeKnowledgeDedupKey,
  validateNewExploreCandidate,
  type Candidate,
} from "../../packages/contracts/src/index.js";
import {
  EXPLORE_ACTION_CATEGORIES,
  exploreActionCategory,
  type ExploreAction,
  type ExploreActionKind,
  type ExplorationPolicyEngine,
  type ExplorationSession,
  type LlmProvider,
} from "../../packages/explorer/src/index.js";
import { validate } from "../../packages/schema/src/index.js";
import { validateByokSecret, explorationDomainContext } from "../../apps/cli/src/project.js";

const sha = "a".repeat(64);
const baseCandidate = {
  id: "cand.refund-1",
  kind: "new",
  scenario: "order.refund_happy_path",
  recipe: { steps: [] },
};
const exploreCandidate = {
  ...baseCandidate,
  exploration: {
    exploration_id: "exp-20261219-001",
    explored_at: "2026-12-19T15:00:00+08:00",
    provider: "test-provider",
    model: "test-model",
    environment: "staging",
    side_effect_level: "L-WRITE",
    budget: { tokens: 100000, steps: 60, wall_clock_ms: 900000 },
    used: { tokens: 42310, steps: 23, wall_clock_ms: 214000 },
    reused_capabilities: ["identity.login"],
    reuse_decisions: [
      { capability: "identity.login", recipe_version: "1.0.0", lifecycle: "STABLE", health: "HEALTHY", decision: "reused", reason: "policy-pass" },
      { capability: "checkout.legacy_pay", lifecycle: "STABLE", health: "SUSPECT", decision: "rejected", reason: "suspect-health" },
    ],
    explored_gaps: ["order.request_refund"],
    trace: { storage: "local", manifest: ".rift/explorations/exp-20261219-001/manifest.json", manifest_sha256: sha },
    evidence: [
      { kind: "screenshot", path: "steps/03-final.png", sha256: sha },
      { kind: "dom_snapshot", path: "steps/03.snapshot.txt", sha256: sha },
    ],
  },
  review: {
    required: true, status: "approved", reviewed_by: "yi",
    reviewed_at: "2026-12-19T16:00:00+08:00",
    confirmed_content_sha256: sha, human_edits: 1,
    edit_log: [{ at: "2026-12-19T16:00:00+08:00", by: "yi", field: "steps[0].semantic.purpose", before: "x", after: "y" }],
  },
};

describe("RFC-0002 Step 1 contracts", () => {
  it("old candidate without exploration stays valid (backward compat)", () => {
    expect(validate("candidate", baseCandidate).valid).toBe(true);
    const repair = { ...baseCandidate, kind: "repair", review: { required: true, status: "pending" } };
    expect(validate("candidate", repair).valid).toBe(true);
  });
  it("explore candidate with provenance + review audit is valid", () => {
    const r = validate("candidate", exploreCandidate);
    expect(r.errors).toEqual([]);
    expect(r.valid).toBe(true);
  });
  it("rejects absolute trace/evidence paths", () => {
    const bad = structuredClone(exploreCandidate);
    bad.exploration.trace.manifest = "/home/someone/.rift/manifest.json";
    expect(validate("candidate", bad).valid).toBe(false);
    const bad2 = structuredClone(exploreCandidate);
    bad2.exploration.evidence[0]!.path = "/tmp/x.png";
    expect(validate("candidate", bad2).valid).toBe(false);
    for (const absolute of [
      "C:\\\\tmp\\\\manifest.json",
      "C:/tmp/manifest.json",
      "\\\\\\\\server\\\\share\\\\manifest.json",
      "https://example.test/manifest.json",
    ]) {
      const badPath = structuredClone(exploreCandidate);
      badPath.exploration.trace.manifest = absolute;
      expect(validate("candidate", badPath).valid).toBe(false);
      const badEvidence = structuredClone(exploreCandidate);
      badEvidence.exploration.evidence[0]!.path = absolute;
      expect(validate("candidate", badEvidence).valid).toBe(false);
    }
  });
  it("rejects unknown evidence kind and bad hash", () => {
    const bad = structuredClone(exploreCandidate);
    (bad.exploration.evidence[0] as { kind: string }).kind = "snapshot";
    expect(validate("candidate", bad).valid).toBe(false);
    const bad2 = structuredClone(exploreCandidate);
    bad2.review.confirmed_content_sha256 = "not-a-hash";
    expect(validate("candidate", bad2).valid).toBe(false);
  });
  it("project: exploration allowed + BYOK secret ref; old profile still valid", () => {
    const profile = {
      schemaVersion: "0.1", project: { name: "p" },
      framework: { version: "0.1.0", ai: { enabled: true, provider: "x", model: "y", api_key_secret: "llm-api-key" } },
      runners: ["web"], lifecycle: { passesToTested: 1, passesToStable: 2, agingDays: 14 },
      regression: { llm: false, failOnUnknown: true },
      evolution: { autoPromote: false, requireIndependentVerification: true, preserveStableVersions: true },
      environments: { staging: { baseUrl: "https://staging.example.test", exploration: { allowed: true } } },
    };
    expect(validate("project", profile).valid).toBe(true);
    const old = structuredClone(profile) as Record<string, unknown>;
    delete (old.framework as { ai?: unknown }).ai;
    (old.environments as Record<string, Record<string, unknown>>).staging = { baseUrl: "https://staging.example.test" };
    expect(validate("project", old).valid).toBe(true);
  });
  it("negative knowledge schema + dedup key", () => {
    const nk = {
      id: "nk.order-refund", scenario: "order.refund_happy_path", gap: "order.request_refund",
      reason: "AMBIGUOUS_LOCATOR" as const, tried: ["role_name 申请退款"],
      first_seen_at: "2026-12-19T15:00:00+08:00", last_seen_at: "2026-12-19T15:00:00+08:00",
      occurrence_count: 1, status: "open",
      trace: { storage: "local", manifest: ".rift/explorations/exp-1/manifest.json", manifest_sha256: sha },
    };
    expect(validate("negative-knowledge", nk).valid).toBe(true);
    expect(validate("negative-knowledge", { ...nk, reason: "WHATEVER" }).valid).toBe(false);
    expect(negativeKnowledgeDedupKey(nk)).toBe("order.refund_happy_path+order.request_refund+AMBIGUOUS_LOCATOR");
  });
});

describe("browser session name budget", () => {
  it("keeps short names unchanged and deterministically bounds long names", () => {
    expect(browserSessionName("rift-run-amb-1")).toBe("rift-run-amb-1");
    expect(browserSessionName("rift-explore-exp-20261223123456"))
      .toBe("rift-explore-exp-20261223123456");
    const long = "rift-run-2026-12-23T05-04-34-459Z-verify-"
      + "repair-article-favorite-web-conduit-repair2-fail-1";
    const bounded = browserSessionName(long);
    expect(bounded.length).toBeLessThanOrEqual(48);
    expect(bounded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(browserSessionName(long)).toBe(bounded);
    expect(browserSessionName(`${long}-other`)).not.toBe(bounded);
    const explorationId = "exp-" + "x".repeat(100);
    expect(browserSessionName(`rift-explore-${explorationId}`))
      .toBe(browserSessionName(`rift-${`explore-${explorationId}`}`));
    expect(browserSessionName("rift--bad chars")).toBe("rift--bad-chars");
  });
});

describe("exploration domain context", () => {
  it("is deterministic, bounded, and redacts configured secret values", () => {
    process.env.RIFT_SECRET_DOMAIN_TEST = "domain-secret-value-123";
    try {
      const project = {
        domain: [
          { file: "domain/b.md", id: "domain.b", text: "B rule mentions domain-secret-value-123" },
          { file: "domain/a.md", id: "domain.a", title: "A rules", text: "A rule" },
          { file: "domain/c.md", id: "domain.c", text: "x".repeat(10_000) },
        ],
        profile: { credentials: { domain: { secret: "domain-test" } } },
      } as unknown as Parameters<typeof explorationDomainContext>[0];
      const ctx = explorationDomainContext(project);
      expect(ctx.map((d) => d.id)).toEqual(["domain.a", "domain.b", "domain.c"]);
      expect(ctx[0]).toEqual({ id: "domain.a", title: "A rules", text: "A rule" });
      expect(ctx[1]?.text).toContain("<redacted>");
      expect(ctx[1]?.text).not.toContain("domain-secret-value-123");
      expect(ctx.reduce((n, d) => n + d.text.length, 0)).toBeLessThanOrEqual(4_000);
    } finally {
      delete process.env.RIFT_SECRET_DOMAIN_TEST;
    }
  });
});

describe("canonical content hash (RFC-0002 §7.2)", () => {
  const cand = exploreCandidate as unknown as Candidate;
  it("canonicalize sorts keys, keeps array order", () => {
    expect(canonicalize({ b: 1, a: [2, 1] })).toBe('{"a":[2,1],"b":1}');
    expect(canonicalize({ a: undefined, b: 1 })).toBe('{"b":1}');
  });
  it("excludes confirmation metadata (no circularity)", () => {
    const h1 = candidateContentHash(cand);
    const changed = structuredClone(cand);
    changed.review!.confirmed_content_sha256 = "b".repeat(64);
    changed.review!.reviewed_by = "someone-else";
    changed.review!.status = "pending";
    changed.review!.human_edits = 99;
    changed.review!.rejection_reason = "changed rejection";
    expect(candidateContentHash(changed)).toBe(h1);
  });
  it("business field change changes hash", () => {
    const h1 = candidateContentHash(cand);
    const changed = structuredClone(cand);
    changed.exploration!.explored_gaps = ["order.other_gap"];
    expect(candidateContentHash(changed)).not.toBe(h1);
    const changed2 = structuredClone(cand);
    changed2.scenario = "order.other";
    expect(candidateContentHash(changed2)).not.toBe(h1);
  });
  it("key order in source does not matter", () => {
    const reordered = JSON.parse(
      JSON.stringify(Object.fromEntries(Object.entries(cand).reverse())),
    ) as Candidate;
    expect(candidateContentHash(reordered)).toBe(candidateContentHash(cand));
  });
});

describe("explore candidate conditional validation (PR #7 hardening)", () => {
  const pending = () => {
    const c = structuredClone(exploreCandidate) as Record<string, unknown>;
    c.review = { required: true, status: "pending" };
    return c;
  };
  it("explore candidate pending and approved-with-audit are valid", () => {
    expect(validate("candidate", pending()).valid).toBe(true);
    expect(validate("candidate", exploreCandidate).valid).toBe(true);
  });
  it("exploration without review is rejected", () => {
    const c = pending(); delete c.review;
    expect(validate("candidate", c).valid).toBe(false);
  });
  it("explore candidate review.required=false is rejected", () => {
    const c = pending(); (c.review as Record<string, unknown>).required = false;
    expect(validate("candidate", c).valid).toBe(false);
  });
  it("approved without audit fields is rejected", () => {
    for (const field of ["reviewed_by", "reviewed_at", "confirmed_content_sha256"]) {
      const c = structuredClone(exploreCandidate) as unknown as Record<string, Record<string, unknown>>;
      delete c.review![field];
      expect(validate("candidate", c).valid, field).toBe(false);
    }
  });
  it("non-explore candidates unaffected (old + repair approved w/o audit)", () => {
    expect(validate("candidate", baseCandidate).valid).toBe(true);
    const repair = { ...baseCandidate, kind: "repair", review: { required: false, status: "approved" } };
    expect(validate("candidate", repair).valid).toBe(true);
  });
  it("rejected explore candidate requires non-empty rejection_reason", () => {
    const noReason = pending();
    noReason.review = { required: true, status: "rejected" };
    expect(validate("candidate", noReason).valid).toBe(false);
    const empty = pending();
    empty.review = { required: true, status: "rejected", rejection_reason: "  " };
    expect(validate("candidate", empty).valid).toBe(false);
    const ok = pending();
    ok.review = { required: true, status: "rejected", rejection_reason: "locator too brittle" };
    expect(validate("candidate", ok).valid).toBe(true);
  });
  it("pending, approved, and rejected explore candidates reject incompatible audit fields", () => {
    const pendingWithConfirmed = pending();
    pendingWithConfirmed.review = {
      required: true,
      status: "pending",
      confirmed_content_sha256: "a".repeat(64),
    };
    expect(validate("candidate", pendingWithConfirmed).valid).toBe(false);

    const pendingWithRejected = pending();
    pendingWithRejected.review = {
      required: true,
      status: "pending",
      rejection_reason: "leftover",
    };
    expect(validate("candidate", pendingWithRejected).valid).toBe(false);

    const approvedWithRejected = structuredClone(exploreCandidate);
    (approvedWithRejected.review as Record<string, unknown>).rejection_reason = "not allowed";
    expect(validate("candidate", approvedWithRejected).valid).toBe(false);

    const rejectedWithConfirmed = pending();
    rejectedWithConfirmed.review = {
      required: true,
      status: "rejected",
      rejection_reason: "brittle",
      confirmed_content_sha256: "a".repeat(64),
    };
    expect(validate("candidate", rejectedWithConfirmed).valid).toBe(false);
  });
  it("non-explore rejected candidate without reason stays compatible", () => {
    const repair = { ...baseCandidate, kind: "repair", review: { required: true, status: "rejected" } };
    expect(validate("candidate", repair).valid).toBe(true);
    expect(validate("candidate", baseCandidate).valid).toBe(true);
  });
  it("generation-time: new explore candidate must start pending", () => {
    expect(validateNewExploreCandidate(pending() as unknown as Candidate)).toEqual([]);
    expect(validateNewExploreCandidate(exploreCandidate as unknown as Candidate).length).toBeGreaterThan(0);
    const noReview = pending(); delete noReview.review;
    expect(validateNewExploreCandidate(noReview as unknown as Candidate).length).toBeGreaterThan(0);
    const pendingWithConfirmed = pending();
    pendingWithConfirmed.review = {
      required: true,
      status: "pending",
      confirmed_content_sha256: "a".repeat(64),
    };
    expect(validateNewExploreCandidate(pendingWithConfirmed as unknown as Candidate).length).toBeGreaterThan(0);
  });
});

describe("exploration default-off (RFC-0002 §5.2)", () => {
  it("missing block/field => false, explicit false => false, explicit true => true", () => {
    expect(isExplorationAllowed(undefined)).toBe(false);
    expect(isExplorationAllowed({})).toBe(false);
    expect(isExplorationAllowed({ exploration: {} })).toBe(false);
    expect(isExplorationAllowed({ exploration: { allowed: false } })).toBe(false);
    expect(isExplorationAllowed({ exploration: { allowed: true } })).toBe(true);
    expect(isExplorationAllowed({ exploration: { allowed: "true" } })).toBe(false);
  });
  it("BYOK api_key_secret must reference a credential secret", () => {
    const profile = {
      framework: { ai: { api_key_secret: "llm-api-key" } },
      credentials: { llm: { secret: "llm-api-key" } },
    };
    expect(validateByokSecret(profile)).toEqual([]);
    expect(validateByokSecret({
      framework: { ai: { api_key_secret: "missing-key" } },
      credentials: { llm: { secret: "llm-api-key" } },
    })).toHaveLength(1);
  });
});

describe("negative knowledge trace required (RFC-0002 §6.3)", () => {
  it("record without trace reference is rejected", () => {
    const nk = {
      id: "nk.x", scenario: "order.refund_happy_path", gap: "order.request_refund",
      reason: "ENV_UNAVAILABLE", first_seen_at: "2026-12-19T15:00:00+08:00",
      last_seen_at: "2026-12-19T15:00:00+08:00", occurrence_count: 1, status: "open",
    };
    expect(validate("negative-knowledge", nk).valid).toBe(false);
  });
  it("negative knowledge trace paths must be relative", () => {
    const nk = {
      id: "nk.x", scenario: "order.refund_happy_path", gap: "order.request_refund",
      reason: "ENV_UNAVAILABLE", first_seen_at: "2026-12-19T15:00:00+08:00",
      last_seen_at: "2026-12-19T15:00:00+08:00", occurrence_count: 1, status: "open",
      trace: { storage: "local", manifest: ".rift/trace.json", manifest_sha256: sha },
    };
    expect(validate("negative-knowledge", nk).valid).toBe(true);
    for (const manifest of [
      "/tmp/trace.json",
      "C:\\\\tmp\\\\trace.json",
      "\\\\\\\\server\\\\trace.json",
      "https://example.test/trace.json",
    ]) {
      expect(validate("negative-knowledge", {
        ...nk,
        trace: { ...nk.trace, manifest },
      }).valid).toBe(false);
    }
  });
});

describe("ExploreActionKind whitelist + compile-time contract", () => {
  it("web MVP kinds only; categories distinguish interaction/observation/assertion", () => {
    expect(Object.keys(EXPLORE_ACTION_CATEGORIES).sort()).toEqual(
      ["assert", "click", "fill", "observe", "open", "press", "wait_visible"]);
    expect(exploreActionCategory("click")).toBe("interaction");
    expect(exploreActionCategory("observe")).toBe("observation");
    expect(exploreActionCategory("assert")).toBe("assertion");
    // @ts-expect-error http (api/perf) is not an explore action kind
    const bad: ExploreActionKind = "http";
    expect(bad).toBe("http");
  });
  it("mock implementations satisfy session/policy/provider interfaces", async () => {
    // Compile-time contract test only. Runtime contract tests (real
    // Observation shape, whitelist enforcement, policy denial semantics,
    // trace completeness) are Step 2/3 deliverables, not done here.
    const session: ExplorationSession = {
      start: async () => undefined,
      observe: async () => ({ url: "https://staging.example.test/", snapshot: [], fields: {}, observedAt: "2026-12-19T15:00:00+08:00" }),
      performAction: async (_a: ExploreAction) => ({ status: "DENIED", reason: "contract-test" }),
      collectTrace: async () => ({ explorationId: "exp-1", events: [] }),
      close: async () => undefined,
    };
    const policy: ExplorationPolicyEngine = {
      evaluate: async () => ({ decision: "PAUSE_FOR_HUMAN", reason: "contract-test" }),
      consumeAuthorization: () => ({ ok: false, reason: "contract-test" }),
      closeSession: () => undefined,
    };
    const provider: LlmProvider = {
      providerId: "mock", modelId: "mock",
      complete: async () => ({ content: "{}", usage: { inputTokens: 1, outputTokens: 1 }, provider: "mock", model: "mock", finishReason: "stop" }),
    };
    expect((await session.observe()).url).toContain("staging");
    expect((await policy.evaluate({} as ExploreAction, {} as never)).decision).toBe("PAUSE_FOR_HUMAN");
    expect(policy.consumeAuthorization("id", {} as ExploreAction, {} as never).ok).toBe(false);
    policy.closeSession("exp-1");
    expect((await provider.complete({ system: "", messages: [], maxTokens: 1, timeoutMs: 1 })).usage.inputTokens).toBe(1);
  });
});
