import { execFileSync } from "node:child_process";
import {
  cpSync, existsSync, mkdtempSync, readFileSync, readdirSync,
  statSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Candidate } from "../../packages/contracts/src/index.js";
import {
  TraceRecorder, checkExploreVerifyPrecheck, confirmExploreCandidate,
  exportEvidenceBundle, generateExploreCandidates,
  type ExplorationDraftStep,
} from "../../packages/explorer/src/index.js";

const COST = {
  tokens: 1234, inputTokens: 1000, outputTokens: 234, estimatedTokens: 0,
  steps: 2, wallClockMs: 5000, providerCalls: 2, providerFailures: 0,
  actionsExecuted: 2, actionsDenied: 0, actionsPaused: 0,
};

function draftStep(
  overrides: Partial<ExplorationDraftStep> = {},
): ExplorationDraftStep {
  return {
    stepKey: "order.request_refund",
    gap: "order.request_refund",
    intent: "request a refund for the paid order",
    scope: { app: "demo-shop", page: "order-detail", container: "order-actions" },
    semantic: {
      role: "button", accessible_name: "申请退款",
      purpose: "对已支付订单发起退款申请",
    },
    locatorCandidates: [
      { strategy: "test_id", value: "refund-btn" },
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
    provider: "openai-compatible", model: "test-model",
    environment: "local", sideEffectLevel: "L-WRITE",
    draftSteps: [draftStep()],
    gapRecords: [],
    exploredGaps: ["order.request_refund"],
    completedGaps: ["order.request_refund"],
    explorationStatus: "completed",
    reuseDecisions: [{
      capability: "identity.login", recipe_version: "1.0.0",
      lifecycle: "STABLE", health: "HEALTHY",
      decision: "reused", reason: "policy-pass",
    }],
    reusedCapabilities: ["identity.login"],
    budget: { tokens: 100_000, steps: 60, wallClockMs: 900_000 },
    cost: COST,
    existingAssertionKinds: {},
    scenarioAssertions: ["identity.authenticated"],
    ...overrides,
  } as Parameters<typeof generateExploreCandidates>[0]);
}

describe("Step 4 candidate generation from fake exploration", () => {
  it("builds pending candidate, pending contract, snapshot, diff", () => {
    const [g] = generate();
    expect(g).toBeDefined();
    const c = g?.candidate as Candidate;
    expect(c.review).toEqual({ required: true, status: "pending" });
    expect(c.recipe.lifecycle).toBe("UNVERIFIED");
    expect(c.recipe.steps).toHaveLength(1);
    const step = c.recipe.steps[0];
    // Pending-contract evidence fields are extracted by derived
    // test_id so verify can evidence the business state (Step 5).
    expect(step?.action).toEqual({
      kind: "click",
      extract: {
        refund_status: { strategy: "test_id", value: "refund-status" },
      },
    });
    // Quality-first locator order: role_name before test_id.
    expect(step?.locator_candidates.map((l) => l.strategy))
      .toEqual(["role_name", "test_id"]);
    expect(step?.assertions).toEqual([
      { kind: "business_state", contract: "refund.requested" }]);
    expect(step?.disambiguation?.description).toContain("order-actions");
    expect(c.exploration?.reused_capabilities).toEqual(["identity.login"]);
    expect(c.exploration?.used?.tokens).toBe(1234);
    expect(c.explorationTokens).toBe(1234);
    expect(g?.pendingAssertionContracts).toHaveLength(1);
    expect(g?.pendingAssertionContracts[0]?.contract.evidence.required)
      .toEqual(["refund_status"]);
    expect(c.exploration?.pending_assertion_contracts?.[0]?.sha256)
      .toBe(g?.pendingAssertionContracts[0]?.sha256);
    expect(g?.draftSnapshot.content_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(g?.diffSummary).toContain("Pending assertion contract");
    expect(g?.diffSummary).toContain("identity.login");
    expect(g?.unresolvedGaps).toEqual([]);
  });

  it("uses scenario-declared extract locators for pending evidence (apps without test ids)", () => {
    const [g] = generate({
      assertionSpecs: {
        "refund.requested": {
          kind: "business_state",
          description: "Refund accepted",
          expected: { entity: "refund", state: "退款处理中" },
          evidenceRequired: ["refund_status"],
          extract: {
            refund_status: {
              strategy: "role_name", role: "heading",
              name: "退款处理中", exact: true,
            },
          },
        },
      },
    });
    expect(g?.candidate.recipe.steps[0]?.action).toEqual({
      kind: "click",
      extract: {
        refund_status: {
          strategy: "role_name", role: "heading",
          name: "退款处理中", exact: true,
        },
      },
    });
    expect(g?.pendingAssertionContracts[0]?.contract.evidence.required)
      .toEqual(["refund_status"]);
  });

  it("materializes fill input.valueRef as value_from.secret", () => {
    const [g] = generate({
      draftSteps: [draftStep({
        action: { kind: "fill" },
        input: { valueRef: "conduit-comment" },
      })],
    });
    expect(g?.candidate.recipe.steps[0]?.action).toEqual({
      kind: "fill",
      value_from: { secret: "conduit-comment" },
      extract: {
        refund_status: { strategy: "test_id", value: "refund-status" },
      },
    });
  });

  it("empty step assertionContracts stay unresolved (recipe schema minItems 1)", () => {
    const [g] = generate({
      draftSteps: [draftStep({
        stepKey: "order.open_detail",
        intent: "open detail",
        assertionContracts: [],
      })],
    });
    expect(g?.unresolvedGaps.join(" ")).toContain(
      "no assertionContracts referenced");
    expect(g?.candidate.recipe.steps).toHaveLength(0);
    expect(() => confirmExploreCandidate(
      g?.candidate as Candidate, g?.draftSnapshot as never,
      { by: "yi", at: "2026-12-20T01:00:00.000Z", toolVersion: "0.1.0" },
    )).toThrow(/unresolved gaps/);
  });

  it("confirm refuses a candidate edited to drop a step's assertions", () => {
    const [g] = generate();
    const edited = structuredClone(g?.candidate as Candidate);
    const first = edited.recipe.steps[0] as NonNullable<
      Candidate["recipe"]["steps"][number]>;
    first.assertions = [];
    expect(() => confirmExploreCandidate(
      edited, g?.draftSnapshot as never,
      { by: "yi", at: "2026-12-20T01:00:00.000Z", toolVersion: "0.1.0" },
    )).toThrow(/no assertions/);
  });

  it("unreferenced scenario assertion_specs fail closed before confirm/verify", () => {
    const [g] = generate({
      draftSteps: [draftStep({ assertionContracts: [] })],
      assertionSpecs: {
        "refund.requested": {
          kind: "business_state",
          description: "Refund accepted",
          expected: { entity: "refund", state: "退款处理中" },
          evidenceRequired: ["refund_status"],
        },
      },
    });
    expect(g?.unresolvedGaps.join(" ")).toContain(
      'assertion_specs declares "refund.requested"');
    expect(g?.candidate.exploration?.unresolved_gaps?.length)
      .toBeGreaterThan(0);
    expect(g?.candidate.exploration?.pending_assertion_contracts)
      .toBeUndefined();
    expect(() => confirmExploreCandidate(
      g?.candidate as Candidate, g?.draftSnapshot as never,
      { by: "yi", at: "2026-12-20T01:00:00.000Z", toolVersion: "0.1.0" },
    )).toThrow(/unresolved gaps/);
    const errors = checkExploreVerifyPrecheck(
      g?.candidate as Candidate, undefined);
    expect(errors.join(" ")).toContain("unresolved gaps");
  });

  it("incomplete/dynamic/literal steps stay gaps and block confirm+verify", () => {
    const [g] = generate({
      draftSteps: [
        draftStep(),
        draftStep({
          stepKey: "order.bad_anchor",
          locatorCandidates: [{
            strategy: "role_name", role: "button",
            name: "共 3 件", exact: true,
          }],
        }),
        draftStep({
          stepKey: "order.fill_literal",
          action: { kind: "fill" },
          input: { literal: "<redacted>" },
        }),
      ],
      gapRecords: [{
        gap: "order.request_refund",
        reason: "confirm step ambiguous", tried: ["role_name 确认"],
      }],
    });
    expect(g?.candidate.recipe.steps).toHaveLength(1);
    expect(g?.unresolvedGaps.join(" ")).toContain("dynamic-value anchor");
    expect(g?.unresolvedGaps.join(" ")).toContain("literal");
    expect(g?.candidate.exploration?.unresolved_gaps?.length)
      .toBeGreaterThan(0);
    expect(() => confirmExploreCandidate(
      g?.candidate as Candidate, g?.draftSnapshot as never,
      { by: "yi", at: "2026-12-20T01:00:00.000Z", toolVersion: "0.1.0" },
    )).toThrow(/unresolved gaps/);
    const errors = checkExploreVerifyPrecheck(
      g?.candidate as Candidate, undefined);
    expect(errors.join(" ")).toContain("unresolved gaps");
    expect(errors.join(" ")).toContain("not confirmed");
  });
});

describe("Step 4 confirm flow and hash binding", () => {
  it("confirm records edit_log from snapshot diff and issues record", () => {
    const [g] = generate();
    const edited = structuredClone(g?.candidate) as Candidate;
    const step = edited.recipe.steps[0];
    if (step) step.semantic.purpose = "发起退款并等待审核";
    const result = confirmExploreCandidate(
      edited, g?.draftSnapshot as never,
      { by: "yi", at: "2026-12-20T01:00:00.000Z", toolVersion: "0.1.0" });
    expect(result.candidate.review?.status).toBe("approved");
    expect(result.candidate.review?.human_edits).toBe(1);
    expect(result.editLog[0]?.field)
      .toBe("recipe.steps.0.semantic.purpose");
    expect(result.confirmation.candidate_id).toBe(edited.id);
    // Installed pending contract hash matches: precheck passes.
    const installed: Record<string, string> = {};
    for (const p of g?.pendingAssertionContracts ?? []) {
      installed[p.contract.id] = p.sha256;
    }
    expect(checkExploreVerifyPrecheck(
      result.candidate, result.confirmation, installed)).toEqual([]);
  });

  it("post-confirm edit breaks hash; hand-approved YAML has no record", () => {
    const [g] = generate();
    const result = confirmExploreCandidate(
      g?.candidate as Candidate, g?.draftSnapshot as never,
      { by: "yi", at: "2026-12-20T01:00:00.000Z", toolVersion: "0.1.0" });
    const tampered = structuredClone(result.candidate);
    const step = tampered.recipe.steps[0];
    if (step) step.semantic.accessible_name = "别的按钮";
    const errors = checkExploreVerifyPrecheck(
      tampered, result.confirmation, {});
    expect(errors.join(" ")).toContain("changed after confirmation");
    // Hand-flipping status without --confirm: no record, blocked.
    const handApproved = structuredClone(g?.candidate) as Candidate;
    if (handApproved.review) handApproved.review.status = "approved";
    const handErrors = checkExploreVerifyPrecheck(handApproved, undefined);
    expect(handErrors.join(" ")).toContain("no Confirmation Record");
    expect(handErrors.join(" ")).toContain("confirmed_content_sha256");
  });

  it("tampered draft snapshot is refused at confirm", () => {
    const [g] = generate();
    const snapshot = structuredClone(g?.draftSnapshot) as never as {
      candidate: Candidate;
    };
    snapshot.candidate.recipe.version = "9.9.9";
    expect(() => confirmExploreCandidate(
      g?.candidate as Candidate, snapshot as never,
      { by: "yi", at: "2026-12-20T01:00:00.000Z", toolVersion: "0.1.0" },
    )).toThrow(/snapshot/);
  });
});

describe("Step 4 evidence bundle export contents", () => {
  it("bundle carries candidate, confirmation, manifest, trace, drafts", () => {
    const root = mkdtempSync(join(tmpdir(), "rift-step4-"));
    const recorder = new TraceRecorder({
      projectRoot: root, explorationId: "exp-20261220-001",
      scenarioId: "order.refund_happy_path", environment: "local",
    });
    recorder.record("action", { kind: "click" });
    recorder.addEvidence(
      "dom_snapshot", "snapshots", "step-01.snapshot.txt", "snapshot");
    const traceRef = recorder.finalize();
    const [g] = generate({ traceReference: traceRef });
    const result = confirmExploreCandidate(
      g?.candidate as Candidate, g?.draftSnapshot as never,
      { by: "yi", at: "2026-12-20T01:00:00.000Z", toolVersion: "0.1.0" });
    const outDir = join(root, "bundle");
    const bundle = exportEvidenceBundle({
      traceDir: join(root, ".rift", "explorations", "exp-20261220-001"),
      outDir,
      candidateYaml: JSON.stringify(result.candidate),
      confirmation: result.confirmation as unknown as Record<string, unknown>,
    });
    expect(bundle.files).toContain("candidate.yaml");
    expect(bundle.files).toContain("confirmation.json");
    expect(bundle.files).toContain("manifest.json");
    expect(bundle.files).toContain("trace.json");
    expect(bundle.files).toContain("snapshots/step-01.snapshot.txt");
    const confirmation = JSON.parse(
      readFileSync(join(outDir, "confirmation.json"), "utf8"));
    expect(confirmation.candidate_id).toBe(result.candidate.id);
    const candidate = JSON.parse(
      readFileSync(join(outDir, "candidate.yaml"), "utf8")) as Candidate;
    expect(candidate.review?.status).toBe("approved");
  });
});

describe("Step 4 CLI dry-run and unconfirmed verify block", () => {
  function copyDemoProject(): string {
    const root = mkdtempSync(join(tmpdir(), "rift-step4-cli-"));
    cpSync(resolve("examples/demo-shop/project"), root, { recursive: true });
    return root;
  }
  function snapshotTree(root: string): string[] {
    const out: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir).sort()) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) walk(p);
        else out.push(p.slice(root.length + 1));
      }
    };
    walk(root);
    return out;
  }

  it("dry-run default shows plan and writes nothing", () => {
    const root = copyDemoProject();
    const before = snapshotTree(root);
    const out = execFileSync(
      "node",
      [resolve("apps/cli/dist/main.js"), "explore",
        "checkout.happy_path", "--project", root],
      { encoding: "utf8" });
    expect(out).toContain("explore plan");
    expect(out).toContain("plannedWrites");
    expect(out).toContain("dry-run: no model call, no browser, no writes");
    expect(snapshotTree(root)).toEqual(before);
    expect(existsSync(join(root, ".rift"))).toBe(false);
  });

  it("verify blocks unconfirmed explore candidate before gates", () => {
    const root = copyDemoProject();
    const [g] = generate();
    const candidate = g?.candidate as Candidate;
    candidate.scenario = "checkout.happy_path";
    writeFileSync(
      join(root, "candidates", `${candidate.id}.yaml`),
      JSON.stringify(candidate));
    let output = "";
    try {
      execFileSync(
        "node",
        [resolve("apps/cli/dist/main.js"), "verify",
          candidate.id, "--project", root],
        { encoding: "utf8" });
      throw new Error("verify should have failed");
    } catch (e) {
      const err = e as { stdout?: string; stderr?: string };
      output = `${err.stdout ?? ""}${err.stderr ?? ""}`;
    }
    expect(output).toContain("verify blocked for explore candidate");
    expect(output).toContain("not confirmed");
    expect(output).not.toContain("G1 uniqueness");
  });
});
