import { execFileSync } from "node:child_process";
import {
  cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync,
  symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Candidate } from "../../packages/contracts/src/index.js";
import type {
  LlmProvider, ProviderRequest, ProviderResponse,
} from "../../packages/explorer/src/index.js";
import { validateCandidate } from "../../packages/schema/src/index.js";
import {
  TraceRecorder, checkExploreVerifyPrecheck, confirmExploreCandidate,
  exportEvidenceBundle, generateExploreCandidates,
  isValidAssertionContractId, pendingAssertionContractFile,
  runExploration, verifyEvidenceBundle,
  type ExplorationDraftStep, type ExplorationSession,
} from "../../packages/explorer/src/index.js";

const COST = {
  tokens: 100, inputTokens: 80, outputTokens: 20, estimatedTokens: 0,
  steps: 1, wallClockMs: 1000, providerCalls: 1, providerFailures: 0,
  actionsExecuted: 1, actionsDenied: 0, actionsPaused: 0,
};

function draftStep(
  overrides: Partial<ExplorationDraftStep> = {},
): ExplorationDraftStep {
  return {
    stepKey: "order.request_refund",
    gap: "order.request_refund",
    intent: "request a refund",
    scope: { app: "demo-shop", page: "order-detail", container: "order-actions" },
    semantic: { role: "button", accessible_name: "申请退款", purpose: "refund" },
    locatorCandidates: [
      { strategy: "role_name", role: "button", name: "申请退款", exact: true },
    ],
    action: { kind: "click" },
    assertionContracts: ["refund.requested"],
    ...overrides,
  };
}

function generate(overrides: Record<string, unknown> = {}) {
  return generateExploreCandidates({
    scenarioId: "order.refund_happy_path",
    explorationId: "exp-20261220-001",
    exploredAt: "2026-12-20T00:00:00.000Z",
    provider: "fake", model: "fake-1", environment: "local",
    sideEffectLevel: "L-WRITE",
    draftSteps: [draftStep()],
    gapRecords: [],
    exploredGaps: ["order.request_refund"],
    completedGaps: ["order.request_refund"],
    explorationStatus: "completed",
    reuseDecisions: [], reusedCapabilities: [],
    budget: { tokens: 100_000, steps: 60, wallClockMs: 900_000 },
    cost: COST, existingAssertionKinds: {},
    ...overrides,
  } as Parameters<typeof generateExploreCandidates>[0]);
}

describe("P1-1 assertion id path traversal", () => {
  it("accepts normal ids, rejects traversal/absolute/windows ids", () => {
    expect(isValidAssertionContractId("refund.requested")).toBe(true);
    for (const bad of [
      "../outside", "../../../../tmp/payload", "/etc/passwd",
      "..\\outside", "C:\\payload", "a/b", "a..b", ".hidden",
      "UPPER.case", "a.", "",
    ]) {
      expect(isValidAssertionContractId(bad), bad).toBe(false);
      expect(() => generate({
        draftSteps: [draftStep({ assertionContracts: [bad] })],
      }), bad).toThrow(/invalid assertion contract id/);
    }
    expect(pendingAssertionContractFile("cand-1", "refund.requested"))
      .toBe(".rift/pending-assertions/cand-1/refund.requested.yaml");
    expect(() => pendingAssertionContractFile("../x", "refund.requested"))
      .toThrow(/invalid candidate id/);
  });

  function cliProject(): string {
    const root = mkdtempSync(join(tmpdir(), "rift-pr11-cli-"));
    cpSync(resolve("examples/demo-shop/project"), root, { recursive: true });
    return root;
  }
  function writeCandidate(root: string, candidate: Candidate): void {
    writeFileSync(
      join(root, "candidates", `${candidate.id}.yaml`),
      JSON.stringify(candidate));
  }
  function writeSnapshot(root: string, snapshot: unknown, id: string): void {
    const path = join(root, ".rift", "candidate-drafts", `${id}.json`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(snapshot));
  }
  function runCli(root: string, args: string[]): { code: number; out: string } {
    try {
      const out = execFileSync(
        "node", [resolve("apps/cli/dist/main.js"), ...args,
          "--project", root],
        { encoding: "utf8" });
      return { code: 0, out };
    } catch (e) {
      const err = e as { status?: number; stdout?: string; stderr?: string };
      return { code: err.status ?? 1, out: `${err.stdout ?? ""}${err.stderr ?? ""}` };
    }
  }

  it("confirm refuses tampered pending.file pointing outside", () => {
    const root = cliProject();
    const [g] = generate();
    const candidate = structuredClone(g?.candidate) as Candidate;
    const pending = candidate.exploration?.pending_assertion_contracts?.[0];
    if (pending) pending.file = "../../outside.yaml";
    writeCandidate(root, candidate);
    writeSnapshot(root, g?.draftSnapshot, candidate.id);
    const { code, out } = runCli(root, ["explore", "--confirm", candidate.id]);
    expect(code).toBe(1);
    expect(out).toMatch(/exploration metadata differs|framework-derived path/);
    expect(existsSync(join(root, "assertions", "refund.requested.yaml")))
      .toBe(false);
  });

  it("confirm refuses symlinked pending file escaping the project", () => {
    const root = cliProject();
    const outside = mkdtempSync(join(tmpdir(), "rift-pr11-outside-"));
    const [g] = generate();
    const candidate = g?.candidate as Candidate;
    writeCandidate(root, candidate);
    writeSnapshot(root, g?.draftSnapshot, candidate.id);
    const pendingRel = pendingAssertionContractFile(
      candidate.id, "refund.requested");
    const pendingPath = join(root, pendingRel);
    mkdirSync(dirname(pendingPath), { recursive: true });
    const payload = join(outside, "payload.yaml");
    writeFileSync(payload, JSON.stringify(
      g?.pendingAssertionContracts[0]?.contract));
    symlinkSync(payload, pendingPath);
    const { code, out } = runCli(root, ["explore", "--confirm", candidate.id]);
    expect(code).toBe(1);
    expect(out).toMatch(/symlink|escapes/);
    expect(existsSync(join(root, "assertions", "refund.requested.yaml")))
      .toBe(false);
  });
});

class ScriptedProvider implements LlmProvider {
  readonly providerId = "fake";
  readonly modelId = "fake-1";
  private index = 0;
  constructor(private readonly proposals: unknown[]) {}
  async complete(_r: ProviderRequest): Promise<ProviderResponse> {
    const proposal = this.proposals[this.index++];
    if (proposal === undefined) throw new Error("script exhausted");
    return {
      content: JSON.stringify(proposal), structured: proposal,
      usage: { inputTokens: 10, outputTokens: 5 },
      provider: this.providerId, model: this.modelId, finishReason: "stop",
    };
  }
}

function fakeSession(): ExplorationSession {
  return {
    async start() {},
    async observe() {
      return { url: "http://127.0.0.1:4173/", snapshot: "", fields: {} };
    },
    async performAction() { return { status: "EXECUTED" as const }; },
    async collectTrace() { return { explorationId: "exp-x", events: [] }; },
    async close() {},
  } as unknown as ExplorationSession;
}
const CONTEXT = {
  explorationId: "exp-x", scenarioId: "s", environment: "local",
  baseUrl: "http://127.0.0.1:4173/",
  scenarioAuthorization: "L-WRITE" as const,
  budget: { tokens: 100_000, steps: 60, wallClockMs: 900_000 },
};
function actionProposal(gap: string, stepKey: string, gapCompleted = false) {
  return {
    status: "action", gap, gapCompleted,
    step: { stepKey, assertionContracts: [] },
    action: {
      intent: stepKey, action: { kind: "click" },
      target: {
        scope: { app: "demo-shop", page: "p" },
        semantic: { role: "button", accessible_name: "Go", purpose: "go" },
        locatorCandidates: [
          { strategy: "role_name", role: "button", name: "Go", exact: true },
        ],
      },
      expectedSideEffect: "L-READ",
    },
  };
}

describe("P1-2 gap completion is explicit, multi-step", () => {
  it("three actions needed: first two successes do not complete", async () => {
    const provider = new ScriptedProvider([
      actionProposal("cap.a", "a.one"),
      actionProposal("cap.a", "a.two"),
      actionProposal("cap.a", "a.three"),
      { status: "done", gap: "cap.a" },
    ]);
    const result = await runExploration({
      provider, session: fakeSession(), context: CONTEXT,
      intent: "do a", gaps: ["cap.a"],
    });
    expect(result.status).toBe("completed");
    expect(result.draftSteps.map((s) => s.stepKey))
      .toEqual(["a.one", "a.two", "a.three"]);
    expect(result.gapStates).toEqual({ "cap.a": "completed" });
    expect(result.completedGaps).toEqual(["cap.a"]);
    expect(result.unresolvedGaps).toEqual([]);
  });

  it("gapCompleted on final action completes; other gap stays open", async () => {
    const provider = new ScriptedProvider([
      actionProposal("cap.a", "a.one", true),
      { status: "blocked", gap: "cap.b", reason: "no anchor" },
    ]);
    const result = await runExploration({
      provider, session: fakeSession(), context: CONTEXT,
      intent: "do a+b", gaps: ["cap.a", "cap.b"],
    });
    expect(result.status).toBe("blocked");
    expect(result.gapStates).toEqual({
      "cap.a": "completed", "cap.b": "unresolved",
    });
    expect(result.unresolvedGaps).toEqual(["cap.b"]);
  });

  it("done without naming a gap among several does not complete all", async () => {
    const provider = new ScriptedProvider([
      actionProposal("cap.a", "a.one"),
      { status: "done" },
    ]);
    const result = await runExploration({
      provider, session: fakeSession(), context: CONTEXT,
      intent: "do a+b", gaps: ["cap.a", "cap.b"],
    });
    expect(result.status).toBe("blocked");
    expect(result.completedGaps).toEqual([]);
  });
});

describe("P1-3 incomplete exploration never confirmable", () => {
  it.each(["failed", "blocked", "budget_exhausted"] as const)(
    "%s terminal: partial steps stay unresolved and block confirm",
    (status) => {
      const [g] = generate({
        completedGaps: [], explorationStatus: status,
      });
      expect(g?.unresolvedGaps.join(" ")).toContain("did not complete");
      expect(g?.candidate.exploration?.completed_gaps).toEqual([]);
      expect(() => confirmExploreCandidate(
        g?.candidate as Candidate, g?.draftSnapshot as never,
        { by: "yi", at: "2026-12-20T01:00:00.000Z", toolVersion: "0.1.0" },
      )).toThrow(/unresolved gaps/);
    });

  it("one gap completed, other not: completed candidate stays clean", () => {
    const generated = generate({
      draftSteps: [
        draftStep(),
        draftStep({
          stepKey: "order.view", gap: "order.view",
          assertionContracts: ["order.viewed"],
        }),
      ],
      exploredGaps: ["order.request_refund", "order.view"],
      completedGaps: ["order.request_refund"],
      explorationStatus: "blocked",
    });
    const refund = generated.find(
      (g) => g.candidate.recipe.capabilityId === "order.request_refund");
    const view = generated.find(
      (g) => g.candidate.recipe.capabilityId === "order.view");
    expect(refund?.unresolvedGaps).toEqual([]);
    expect(view?.unresolvedGaps.join(" ")).toContain("did not complete");
  });

  it("manually deleting unresolved_gaps is detected at confirm+verify", () => {
    const [g] = generate({ completedGaps: [], explorationStatus: "failed" });
    const tampered = structuredClone(g?.candidate) as Candidate;
    if (tampered.exploration) delete tampered.exploration.unresolved_gaps;
    expect(() => confirmExploreCandidate(
      tampered, g?.draftSnapshot as never,
      { by: "yi", at: "2026-12-20T01:00:00.000Z", toolVersion: "0.1.0" },
    )).toThrow(/exploration metadata differs.*unresolved_gaps/);
    const errors = checkExploreVerifyPrecheck(tampered, undefined);
    expect(errors.join(" ")).toContain("not recorded unresolved");
  });

  it("all gaps completed generates confirmable candidate", () => {
    const [g] = generate();
    expect(g?.unresolvedGaps).toEqual([]);
    const result = confirmExploreCandidate(
      g?.candidate as Candidate, g?.draftSnapshot as never,
      { by: "yi", at: "2026-12-20T01:00:00.000Z", toolVersion: "0.1.0" });
    expect(result.candidate.review?.status).toBe("approved");
  });
});

describe("P2-1 bundle manifest integrity incl. draft snapshot", () => {
  function exportedBundle() {
    const root = mkdtempSync(join(tmpdir(), "rift-pr11-bundle-"));
    const recorder = new TraceRecorder({
      projectRoot: root, explorationId: "exp-20261220-001",
      scenarioId: "order.refund_happy_path", environment: "local",
    });
    recorder.record("action", { kind: "click" });
    recorder.addEvidence(
      "dom_snapshot", "snapshots", "step-01.snapshot.txt", "snapshot");
    recorder.finalize();
    const [g] = generate();
    const outDir = join(root, "bundle");
    const bundle = exportEvidenceBundle({
      traceDir: recorder.dir, outDir,
      candidateYaml: JSON.stringify(g?.candidate),
      confirmation: { candidate_id: g?.candidate.id },
      draftSnapshot: JSON.stringify(g?.draftSnapshot, null, 2),
      candidateId: g?.candidate.id,
    });
    return { root, outDir, bundle, g };
  }

  it("manifest registers snapshot+candidate+confirmation+trace; verifies", () => {
    const { outDir, bundle, g } = exportedBundle();
    const snapshotRel =
      `exploration-drafts/${g?.candidate.id}.draft.json`;
    expect(bundle.files).toContain(snapshotRel);
    expect(bundle.files).toContain("bundle-manifest.json");
    const manifest = JSON.parse(
      readFileSync(join(outDir, "bundle-manifest.json"), "utf8"));
    const paths = manifest.files.map((f: { path: string }) => f.path);
    for (const expected of [
      "candidate.yaml", "confirmation.json", "manifest.json",
      "trace.json", snapshotRel,
    ]) expect(paths).toContain(expected);
    for (const f of manifest.files) {
      expect(f.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(verifyEvidenceBundle(outDir)).toEqual(bundle.files);
  });

  it("tampered snapshot fails verification", () => {
    const { outDir, g } = exportedBundle();
    writeFileSync(
      join(outDir, "exploration-drafts", `${g?.candidate.id}.draft.json`),
      "{}");
    expect(() => verifyEvidenceBundle(outDir)).toThrow(/hash mismatch/);
  });

  it("unregistered extra file cannot bypass verification", () => {
    const { outDir } = exportedBundle();
    writeFileSync(join(outDir, "sneaky.txt"), "extra");
    expect(() => verifyEvidenceBundle(outDir))
      .toThrow(/unregistered file/);
  });
});

describe("P2-2 reject flow aligns with candidate schema", () => {
  it("rejected with reviewer+reason and no hash validates", () => {
    const [g] = generate();
    const candidate = structuredClone(g?.candidate) as Candidate;
    candidate.review = {
      required: true, status: "rejected",
      rejection_reason: "locator too fragile",
      reviewed_by: "yi", reviewed_at: "2026-12-20T01:00:00.000Z",
    };
    expect(validateCandidate(candidate).errors).toEqual([]);
  });

  it("rejected without reason or with confirm hash fails schema", () => {
    const [g] = generate();
    const noReason = structuredClone(g?.candidate) as Candidate;
    noReason.review = { required: true, status: "rejected" };
    expect(validateCandidate(noReason).errors.length).toBeGreaterThan(0);
    const withHash = structuredClone(g?.candidate) as Candidate;
    withHash.review = {
      required: true, status: "rejected", rejection_reason: "no",
      reviewed_by: "yi", reviewed_at: "2026-12-20T01:00:00.000Z",
      confirmed_content_sha256: "a".repeat(64),
    };
    expect(validateCandidate(withHash).errors.length).toBeGreaterThan(0);
  });

  it("CLI pending->rejected validates; approved->rejected refused", () => {
    const root = mkdtempSync(join(tmpdir(), "rift-pr11-reject-"));
    cpSync(resolve("examples/demo-shop/project"), root, { recursive: true });
    const [g] = generate();
    const candidate = g?.candidate as Candidate;
    candidate.scenario = "checkout.happy_path";
    writeFileSync(
      join(root, "candidates", `${candidate.id}.yaml`),
      JSON.stringify(candidate));
    const cli = (args: string[]) => {
      try {
        return {
          code: 0,
          out: execFileSync("node",
            [resolve("apps/cli/dist/main.js"), ...args, "--project", root],
            { encoding: "utf8" }),
        };
      } catch (e) {
        const err = e as { status?: number; stdout?: string; stderr?: string };
        return {
          code: err.status ?? 1,
          out: `${err.stdout ?? ""}${err.stderr ?? ""}`,
        };
      }
    };
    const rejected = cli([
      "explore", "--reject", candidate.id, "--reason", "not good enough",
      "--by", "yi",
    ]);
    expect(rejected.code, rejected.out).toBe(0);
    const validated = cli(["validate"]);
    expect(validated.code, validated.out).toBe(0);
    // Approved candidate cannot be rejected.
    const approved = structuredClone(candidate);
    approved.id = `${candidate.id}-approved`;
    approved.review = {
      required: true, status: "approved", reviewed_by: "yi",
      reviewed_at: "2026-12-20T01:00:00.000Z",
      confirmed_content_sha256: "b".repeat(64),
    };
    writeFileSync(
      join(root, "candidates", `${approved.id}.yaml`),
      JSON.stringify(approved));
    const refused = cli([
      "explore", "--reject", approved.id, "--reason", "changed my mind",
    ]);
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("already confirmed");
  });
});

describe("P1 exploration metadata is immutable at confirm", () => {
  const CONFIRM = {
    by: "yi", at: "2026-12-20T01:00:00.000Z", toolVersion: "0.1.0",
  };
  const TRACE = {
    storage: "local" as const,
    manifest: ".rift/explorations/exp-20261220-001/manifest.json",
    manifest_sha256: "c".repeat(64),
  };

  it("editing completed_gaps + deleting unresolved_gaps still fails", () => {
    const [g] = generate({
      completedGaps: [], explorationStatus: "blocked",
      traceReference: TRACE,
    });
    const tampered = structuredClone(g?.candidate) as Candidate;
    if (tampered.exploration) {
      tampered.exploration.completed_gaps = ["order.request_refund"];
      delete tampered.exploration.unresolved_gaps;
    }
    // Internally consistent now — only the snapshot comparison
    // catches that exploration never completed this gap.
    expect(() => confirmExploreCandidate(
      tampered, g?.draftSnapshot as never, CONFIRM,
    )).toThrow(/exploration metadata differs.*completed_gaps.*unresolved_gaps/);
  });

  it.each([
    ["explored_gaps", (c: Candidate) => {
      if (c.exploration) c.exploration.explored_gaps = [];
    }],
    ["completed_gaps", (c: Candidate) => {
      if (c.exploration) c.exploration.completed_gaps = [];
    }],
    ["unresolved_gaps", (c: Candidate) => {
      if (c.exploration) {
        c.exploration.unresolved_gaps = ["order.request_refund: invented"];
      }
    }],
    ["exploration_id", (c: Candidate) => {
      if (c.exploration) c.exploration.exploration_id = "exp-forged";
    }],
    ["trace", (c: Candidate) => {
      if (c.exploration?.trace) {
        c.exploration.trace.manifest_sha256 = "d".repeat(64);
      }
    }],
    ["pending_assertion_contracts", (c: Candidate) => {
      if (c.exploration?.pending_assertion_contracts?.[0]) {
        c.exploration.pending_assertion_contracts[0].sha256 =
          "e".repeat(64);
      }
    }],
    ["provider", (c: Candidate) => {
      if (c.exploration) c.exploration.provider = "forged-provider";
    }],
    ["model", (c: Candidate) => {
      if (c.exploration) c.exploration.model = "forged-model";
    }],
    ["environment", (c: Candidate) => {
      if (c.exploration) c.exploration.environment = "production";
    }],
    ["side_effect_level", (c: Candidate) => {
      if (c.exploration) c.exploration.side_effect_level = "L-READ";
    }],
    ["explored_at", (c: Candidate) => {
      if (c.exploration) {
        c.exploration.explored_at = "2026-12-19T00:00:00.000Z";
      }
    }],
    ["budget", (c: Candidate) => {
      if (c.exploration?.budget) c.exploration.budget.tokens = 1;
    }],
    ["used", (c: Candidate) => {
      if (c.exploration?.used) c.exploration.used.tokens = 0;
    }],
    ["reused_capabilities", (c: Candidate) => {
      if (c.exploration) {
        c.exploration.reused_capabilities = ["identity.login"];
      }
    }],
    ["reuse_decisions", (c: Candidate) => {
      if (c.exploration) {
        c.exploration.reuse_decisions = [{
          capability: "identity.login", decision: "reused",
          reason: "forged reuse claim",
        }];
      }
    }],
    ["evidence", (c: Candidate) => {
      if (c.exploration) {
        c.exploration.evidence = [{
          kind: "screenshot", path: "forged.png",
          sha256: "f".repeat(64),
        }];
      }
    }],
  ])("tampering %s is refused at confirm", (field, tamper) => {
    const [g] = generate({ traceReference: TRACE });
    const tampered = structuredClone(g?.candidate) as Candidate;
    tamper(tampered);
    expect(() => confirmExploreCandidate(
      tampered, g?.draftSnapshot as never, CONFIRM,
    )).toThrow(new RegExp(`exploration metadata differs.*${field}`));
  });

  it("business content edits remain confirmable and logged", () => {
    const [g] = generate({ traceReference: TRACE });
    const edited = structuredClone(g?.candidate) as Candidate;
    const step = edited.recipe.steps[0];
    if (step) {
      step.semantic.purpose = "human-clarified refund purpose";
      step.locator_candidates = [
        { strategy: "test_id", value: "refund-button" },
      ];
    }
    edited.assertions = ["refund.requested"];
    const result = confirmExploreCandidate(
      edited, g?.draftSnapshot as never, CONFIRM);
    expect(result.candidate.review?.status).toBe("approved");
    expect(result.editLog.length).toBeGreaterThan(0);
  });
});

describe("P2 gapCompleted in provider structured-output schema", () => {
  it("schema accepts gapCompleted, rejects unknown fields", async () => {
    const { createRequire } = await import("node:module");
    const { EXPLORATION_PROPOSAL_SCHEMA } = await import(
      "../../packages/explorer/src/index.js");
    const requireFromSchema = createRequire(
      resolve("packages/schema/package.json"));
    const { Ajv2020 } = requireFromSchema("ajv/dist/2020.js") as {
      Ajv2020: new (opts: object) => {
        compile: (schema: unknown) => (data: unknown) => boolean;
      };
    };
    const validate = new Ajv2020({ strict: false })
      .compile(EXPLORATION_PROPOSAL_SCHEMA);
    const proposal = actionProposal("cap.a", "a.one", true);
    expect(validate(proposal)).toBe(true);
    expect(validate({ ...proposal, gapCompleted: "yes" })).toBe(false);
    expect(validate({ ...proposal, invented: true })).toBe(false);
    expect(validate({
      ...proposal, step: { assertionContracts: [] },
    })).toBe(false);
    expect(validate({
      ...proposal, step: { stepKey: "", assertionContracts: [] },
    })).toBe(false);
    // Conditional schema requirement: status=action must include the
    // top-level action object (providers previously omitted it).
    const { action: _omitted, ...withoutAction } = proposal as
      Record<string, unknown>;
    expect(validate(withoutAction)).toBe(false);
    expect(validate({ status: "done", gap: "cap.a" })).toBe(true);
    expect(validate({ status: "blocked", gap: "cap.a", reason: "stop" })).toBe(true);
  });

  it("gapCompleted for a non-remaining gap completes nothing", async () => {
    const provider = new ScriptedProvider([
      // Names a gap that is not being explored: must not complete
      // cap.a (or anything) by association.
      actionProposal("cap.other", "a.one", true),
      { status: "blocked", gap: "cap.a", reason: "stop" },
    ]);
    const result = await runExploration({
      provider, session: fakeSession(), context: CONTEXT,
      intent: "do a", gaps: ["cap.a"],
    });
    expect(result.completedGaps).toEqual([]);
    expect(result.gapStates).toEqual({ "cap.a": "unresolved" });
  });
});
