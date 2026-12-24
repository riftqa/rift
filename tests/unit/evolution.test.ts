import { describe, expect, it } from "vitest";
import {
  buildRepairCandidate, checkRepairVerifyPrecheck, clusterDiagnoses,
  confirmRepairCandidate, createRepairDraftSnapshot, diagnoseRun,
  evaluateG3, evaluateG5, healthAfterDiagnoses, rejectRepairCandidate,
  type RunRecord,
} from "../../packages/evolution/src/index.js";
import {
  candidateContentHash, type Candidate, type ConfirmationRecord, type Recipe,
} from "../../packages/contracts/src/index.js";

function run(partial: Partial<RunRecord>): RunRecord {
  return {
    runId: "run-x", scenarioId: "checkout.happy_path", status: "FAILED",
    environment: "local", adapter: "web.agent-browser",
    steps: [], assertions: [], fields: {}, ...partial,
  };
}
const passedStep = {
  step_key: "checkout.submit_order", status: "PASSED",
  recipeId: "checkout.submit_order.web", recipeVersion: "1.0.0",
  scope: "shop-web/checkout/order-summary",
};

describe("Phase 3 failure classification (RFC §11.1)", () => {
  it("PRODUCT_BUG: steps passed, evidenced business state mismatches", () => {
    const d = diagnoseRun({ run: run({
      steps: [passedStep],
      fields: { order_id: "ORD-1", order_status: "已取消" },
      assertions: [{
        id: "order.created", kind: "business_state", status: "FAILED",
        message: 'field order_status: expected "待支付", got "已取消"',
      }],
    }) });
    expect(d.primary).toBe("PRODUCT_BUG");
    expect(d.diagnoses[0]?.health_action).toBe("none");
  });
  it("SCRIPT_BUG: ambiguous locator", () => {
    const d = diagnoseRun({ run: run({ steps: [{
      ...passedStep, status: "FAILED",
      error: { code: "AMBIGUOUS_LOCATOR", message: "matched 2 elements" },
    }] }) });
    expect(d.primary).toBe("SCRIPT_BUG");
  });
  it("KNOWLEDGE_STALE: locator not found", () => {
    const d = diagnoseRun({ run: run({ steps: [{
      ...passedStep, status: "FAILED",
      error: { code: "LOCATOR_NOT_FOUND", message: "no element matched" },
    }] }) });
    expect(d.primary).toBe("KNOWLEDGE_STALE");
  });
  it("ENVIRONMENT: adapter/binary unavailable", () => {
    const d = diagnoseRun({ run: run({ steps: [{
      ...passedStep, status: "ERROR",
      error: { code: "STEP_FAILED", message: 'agent-browser binary "x" not runnable: spawn ENOENT' },
    }] }) });
    expect(d.primary).toBe("ENVIRONMENT");
    expect(d.diagnoses[0]?.health_action).toBe("none");
  });
  it("DATA_ISSUE: precondition data missing", () => {
    const d = diagnoseRun({ run: run({ steps: [{
      ...passedStep, status: "FAILED",
      error: { code: "PRECONDITION_DATA_MISSING", message: "precondition data missing: cart seed" },
    }] }) });
    expect(d.primary).toBe("DATA_ISSUE");
  });
  it("REQUIREMENT_DRIFT: contract changed marker", () => {
    const d = diagnoseRun({ run: run({
      markers: { requirementDrift: true },
      steps: [passedStep],
      assertions: [{
        id: "order.created", kind: "business_state", status: "FAILED",
        message: "assertion contract changed: expected state 已支付",
      }],
    }) });
    expect(d.primary).toBe("REQUIREMENT_DRIFT");
    expect(d.diagnoses[0]?.health_action).toBe("requirement_change_flow");
  });
  it("FLAKY: intermittent history + timing failure", () => {
    const history = [
      run({ runId: "h1", status: "PASSED" }),
      run({ runId: "h2", status: "FAILED" }),
      run({ runId: "h3", status: "PASSED" }),
    ];
    const d = diagnoseRun({ history, run: run({ steps: [{
      ...passedStep, status: "FAILED",
      error: { code: "TIMEOUT", message: "timed out waiting" },
    }] }) });
    expect(d.primary).toBe("FLAKY");
    expect(d.diagnoses[0]?.health_action).toBe("stability_queue");
  });
  it("not FLAKY: one pass then consecutive identical failures (Conduit corpus)", () => {
    const history = [
      run({ runId: "h1", status: "PASSED" }),
      run({ runId: "h2", status: "FAILED" }),
      run({ runId: "h3", status: "FAILED" }),
    ];
    const d = diagnoseRun({ history, run: run({
      steps: [passedStep],
      assertions: [{
        id: "article.published", kind: "business_state", status: "FAILED",
        message: "missing required evidence: article_title",
        missingEvidence: ["article_title"],
      }],
    }) });
    expect(d.primary).toBe("UNKNOWN");
  });
  it("FLAKY: assertion failure with alternating history", () => {
    const history = [
      run({ runId: "h1", status: "PASSED" }),
      run({ runId: "h2", status: "FAILED" }),
      run({ runId: "h3", status: "PASSED" }),
    ];
    const d = diagnoseRun({ history, run: run({
      steps: [passedStep],
      assertions: [{
        id: "article.published", kind: "business_state", status: "FAILED",
        message: "missing required evidence: article_title",
        missingEvidence: ["article_title"],
      }],
    }) });
    expect(d.primary).toBe("FLAKY");
  });
  it("DATA_ISSUE: uniqueness conflict in evidence", () => {
    const d = diagnoseRun({ run: run({ steps: [{
      ...passedStep, status: "FAILED",
      error: { code: "STEP_FAILED", message: "422 title must be unique" },
    }] }) });
    expect(d.primary).toBe("DATA_ISSUE");
  });
  it("UNKNOWN: missing evidence cannot be attributed", () => {
    const d = diagnoseRun({ run: run({
      steps: [passedStep],
      assertions: [{
        id: "order.created", kind: "business_state", status: "FAILED",
        message: "missing required evidence: order_id",
        missingEvidence: ["order_id"],
      }],
    }) });
    expect(d.primary).toBe("UNKNOWN");
    expect(d.diagnoses[0]?.health_action).toBe("human_review");
  });
  it("passed run has no diagnoses", () => {
    const d = diagnoseRun({ run: run({
      status: "PASSED", steps: [passedStep],
      assertions: [{ id: "a", kind: "business_state", status: "PASSED", message: "ok" }],
    }) });
    expect(d.primary).toBe("PASSED");
    expect(d.diagnoses).toHaveLength(0);
  });
});

describe("Phase 3 health management (RFC §11.3)", () => {
  it("single PRODUCT_BUG / ENVIRONMENT never degrades health", () => {
    for (const category of ["PRODUCT_BUG", "ENVIRONMENT", "DATA_ISSUE", "UNKNOWN"] as const) {
      const h = healthAfterDiagnoses({
        current: "HEALTHY", diagnoses: [{ category }],
      });
      expect(h.health, category).toBe("HEALTHY");
    }
  });
  it("script/stale -> SUSPECT, BROKEN only at threshold", () => {
    expect(healthAfterDiagnoses({
      current: "HEALTHY", diagnoses: [{ category: "SCRIPT_BUG" }],
    }).health).toBe("SUSPECT");
    expect(healthAfterDiagnoses({
      current: "SUSPECT",
      diagnoses: [{ category: "SCRIPT_BUG" }, { category: "KNOWLEDGE_STALE" }],
    }).health).toBe("SUSPECT");
    expect(healthAfterDiagnoses({
      current: "SUSPECT",
      diagnoses: [
        { category: "SCRIPT_BUG" }, { category: "KNOWLEDGE_STALE" },
        { category: "SCRIPT_BUG" },
      ],
    }).health).toBe("BROKEN");
  });
});

describe("Phase 3 clustering, G3, G5, repair candidate", () => {
  it("clusters by signature+scope+adapter+env+version", () => {
    const mk = (runId: string) => diagnoseRun({ run: run({
      runId, steps: [{
        ...passedStep, status: "FAILED",
        error: { code: "AMBIGUOUS_LOCATOR", message: "matched 2 elements" },
      }],
    }) }).diagnoses[0] as NonNullable<ReturnType<typeof diagnoseRun>["diagnoses"][number]>;
    const clusters = clusterDiagnoses([
      { diagnosis: mk("r1"), adapter: "web.agent-browser", environment: "local" },
      { diagnosis: mk("r2"), adapter: "web.agent-browser", environment: "local" },
      { diagnosis: mk("r3"), adapter: "web.agent-browser", environment: "staging" },
    ]);
    expect(clusters).toHaveLength(2);
    expect(clusters[0]?.count).toBe(2);
    expect(clusters[0]?.runIds).toEqual(["r1", "r2"]);
  });
  it("cluster category is majority, not first seen", () => {
    const base = diagnoseRun({ run: run({ steps: [{
      ...passedStep, status: "FAILED",
      error: { code: "AMBIGUOUS_LOCATOR", message: "matched 2 elements" },
    }] }) }).diagnoses[0] as NonNullable<ReturnType<typeof diagnoseRun>["diagnoses"][number]>;
    const clusters = clusterDiagnoses([
      { diagnosis: { ...base, runId: "r1", category: "UNKNOWN" } },
      { diagnosis: { ...base, runId: "r2" } },
      { diagnosis: { ...base, runId: "r3" } },
    ]);
    expect(clusters[0]?.category).toBe("SCRIPT_BUG");
    expect(clusters[0]?.count).toBe(3);
  });
  it("G3: scoped-unique among global duplicates passes; ambiguous fails", () => {
    expect(evaluateG3({ steps: [{
      step_key: "checkout.submit_order", status: "PASSED",
      locator: { strategy: "role_name", matches: 1, globalMatches: 2, container: "order-summary" },
    }] })).toMatchObject({ required: true, passed: true });
    expect(evaluateG3({ steps: [{
      step_key: "checkout.submit_order", status: "FAILED",
      error: { code: "AMBIGUOUS_LOCATOR", message: "matched 2" },
    }] })).toMatchObject({ required: true, passed: false });
    expect(evaluateG3({ steps: [passedStep] }))
      .toMatchObject({ required: false, passed: true });
  });
  it("G5: old must reproduce, candidate pass, adjacent pass", () => {
    expect(evaluateG5({
      oldRunPassed: false, candidateRunPassed: true,
      adjacent: [{ scenarioId: "a", passed: true }],
    }).passed).toBe(true);
    expect(evaluateG5({
      oldRunPassed: true, candidateRunPassed: true, adjacent: [],
    }).passed).toBe(false);
    expect(evaluateG5({
      oldRunPassed: false, candidateRunPassed: true,
      adjacent: [{ scenarioId: "a", passed: false }],
    }).passed).toBe(false);
  });
  it("repair candidate reuses scoped variant, never overwrites STABLE", () => {
    const recipe: Recipe = {
      id: "checkout.submit_order.web", capabilityId: "checkout.submit_order",
      platform: "web", adapter: "web.agent-browser", version: "1.0.0",
      lifecycle: "STABLE", health: "HEALTHY",
      steps: [{
        step_key: "checkout.submit_order",
        scope: { app: "shop-web", page: "checkout" },
        semantic: { role: "button", accessible_name: "提交订单", purpose: "submit" },
        locator_candidates: [{ strategy: "role_name", role: "button", name: "提交订单", exact: true }],
        assertions: [],
      }],
    };
    const scoped: Recipe = JSON.parse(JSON.stringify(recipe)) as Recipe;
    (scoped.steps[0] as Recipe["steps"][number]).scope.container = "order-summary";
    const diagnosis = diagnoseRun({ run: run({ steps: [{
      ...passedStep, status: "FAILED",
      error: { code: "AMBIGUOUS_LOCATOR", message: "matched 2 elements" },
    }] }) }).diagnoses[0] as NonNullable<ReturnType<typeof diagnoseRun>["diagnoses"][number]>;
    const candidate = buildRepairCandidate({
      diagnosis, recipe, scenarioId: "checkout.happy_path",
      knowledgeRecipes: [scoped],
    });
    expect(candidate.kind).toBe("repair");
    expect(candidate.recipe.lifecycle).toBe("UNVERIFIED");
    expect(candidate.recipe.version).toBe("1.0.1");
    expect(candidate.recipe.steps[0]?.scope.container).toBe("order-summary");
    expect(candidate.repair_of?.recipe_version).toBe("1.0.0");
    expect(candidate.review).toMatchObject({ required: true, status: "pending" });
    expect(recipe.lifecycle).toBe("STABLE");
    expect(recipe.steps[0]?.scope.container).toBeUndefined();
  });
  it("repair candidate reuses a scope_semantic knowledge variant (real Conduit shape)", () => {
    const recipe: Recipe = {
      id: "article.favorite.web", capabilityId: "article.favorite",
      platform: "web", adapter: "web.agent-browser", version: "1.0.0",
      lifecycle: "TESTED", health: "HEALTHY",
      steps: [{
        step_key: "article.favorite_seeded",
        scope: { app: "conduit", page: "home" },
        semantic: {
          role: "button", accessible_name: "( 0 )",
          purpose: "Favorite the seeded article",
        },
        locator_candidates: [{
          strategy: "role_name", role: "button", name: "( 0 )", exact: true,
        }],
        assertions: [],
      }],
    };
    const scoped: Recipe = JSON.parse(JSON.stringify(recipe)) as Recipe;
    const scopedStep = scoped.steps[0] as Recipe["steps"][number];
    scoped.version = "2.0.0";
    scopedStep.semantic = {
      role: "button", accessible_name: "Favorite seeded article",
      purpose: "Favorite the seeded article in a multi-article feed",
    };
    scopedStep.locator_candidates = [{
      strategy: "scope_semantic", role: "button",
      description: "Seeded article for favorite",
    }];
    const diagnosis = diagnoseRun({ run: run({
      scenarioId: "article.favorite_flow",
      steps: [{
        ...passedStep,
        step_key: "article.favorite_seeded",
        recipeId: "article.favorite.web",
        status: "FAILED",
        error: { code: "AMBIGUOUS_LOCATOR", message: "matched 3 elements" },
      }],
    }) }).diagnoses[0] as NonNullable<ReturnType<typeof diagnoseRun>["diagnoses"][number]>;
    const candidate = buildRepairCandidate({
      diagnosis, recipe, scenarioId: "article.favorite_flow",
      knowledgeRecipes: [recipe, scoped],
    });
    const repaired = candidate.recipe.steps[0] as Recipe["steps"][number];
    expect(repaired.locator_candidates).toEqual([{
      strategy: "scope_semantic", role: "button",
      description: "Seeded article for favorite",
    }]);
    expect(repaired.semantic.accessible_name).toBe("Favorite seeded article");
    expect(repaired.disambiguation).toBeUndefined();
    expect(candidate.review?.suggestions?.[0]).toContain("scope_semantic");
    expect(recipe.steps[0]?.semantic.accessible_name).toBe("( 0 )");
    expect(recipe.steps[0]?.locator_candidates[0]?.strategy).toBe("role_name");
  });
  it("repair candidate ignores incompatible capability/platform variants", () => {
    const recipe: Recipe = {
      id: "article.favorite.web", capabilityId: "article.favorite",
      platform: "web", adapter: "web.agent-browser", version: "1.0.0",
      lifecycle: "TESTED", health: "HEALTHY",
      steps: [{
        step_key: "article.favorite_seeded",
        scope: { app: "conduit", page: "home" },
        semantic: {
          role: "button", accessible_name: "( 0 )", purpose: "favorite",
        },
        locator_candidates: [{
          strategy: "role_name", role: "button", name: "( 0 )", exact: true,
        }],
        assertions: [],
      }],
    };
    const other: Recipe = JSON.parse(JSON.stringify(recipe)) as Recipe;
    other.capabilityId = "other.capability";
    (other.steps[0] as Recipe["steps"][number]).locator_candidates = [{
      strategy: "scope_semantic", role: "button", description: "other",
    }];
    const diagnosis = diagnoseRun({ run: run({
      scenarioId: "article.favorite_flow",
      steps: [{
        ...passedStep, step_key: "article.favorite_seeded",
        recipeId: "article.favorite.web", status: "FAILED",
        error: { code: "AMBIGUOUS_LOCATOR", message: "matched 3 elements" },
      }],
    }) }).diagnoses[0] as NonNullable<ReturnType<typeof diagnoseRun>["diagnoses"][number]>;
    const candidate = buildRepairCandidate({
      diagnosis, recipe, scenarioId: "article.favorite_flow",
      knowledgeRecipes: [recipe, other],
    });
    expect(candidate.recipe.steps[0]?.locator_candidates[0]?.strategy).toBe("role_name");
    expect(candidate.review?.suggestions?.[0]).toContain("no scoped variant");
  });
});

describe("Phase 3 repair review gate (RFC §11.4)", () => {
  const at = "2026-12-23T08:00:00.000Z";
  function repairFixture(): Candidate {
    const recipe: Recipe = {
      id: "checkout.submit_order.web", capabilityId: "checkout.submit_order",
      platform: "web", adapter: "web.agent-browser", version: "1.0.0",
      lifecycle: "TESTED", health: "HEALTHY",
      steps: [{
        step_key: "checkout.submit_order",
        scope: { app: "shop-web", page: "checkout" },
        semantic: { role: "button", accessible_name: "提交订单", purpose: "submit" },
        locator_candidates: [{
          strategy: "role_name", role: "button", name: "提交订单", exact: true,
        }],
        assertions: [{ kind: "step_visible" }],
      }],
    };
    const diagnosis = diagnoseRun({ run: run({ steps: [{
      ...passedStep, status: "FAILED",
      error: { code: "AMBIGUOUS_LOCATOR", message: "matched 2 elements" },
    }] }) }).diagnoses[0] as NonNullable<ReturnType<typeof diagnoseRun>["diagnoses"][number]>;
    return buildRepairCandidate({
      diagnosis, recipe, scenarioId: "checkout.happy_path",
    });
  }
  function record(candidate: Candidate, by = "yi"): ConfirmationRecord {
    return {
      candidate_id: candidate.id,
      confirmed_content_sha256: candidate.review?.confirmed_content_sha256 ?? "",
      reviewed_by: by, reviewed_at: at, tool_version: "0.1.0",
    };
  }

  it("confirm records approved review, edit_log, hash, and ignores verification metadata", () => {
    const base = repairFixture();
    const snapshot = createRepairDraftSnapshot(base, at);
    const edited = structuredClone(base);
    const step = edited.recipe.steps[0] as Recipe["steps"][number];
    step.semantic.accessible_name = "提交订单（旧）";
    step.locator_candidates = [{
      strategy: "role_name", role: "button", name: "提交订单（旧）", exact: true,
    }];
    const result = confirmRepairCandidate(edited, snapshot, { by: "yi", at });
    expect(result.editLog.map((e) => e.field).sort()).toEqual([
      "recipe.steps.0.locator_candidates.0.name",
      "recipe.steps.0.semantic.accessible_name",
    ]);
    expect(result.editLog.every((e) => e.by === "yi" && e.at === at)).toBe(true);
    expect(result.candidate.review).toMatchObject({
      required: true, status: "approved", reviewed_by: "yi", reviewed_at: at,
      human_edits: 2,
    });
    const hash = result.candidate.review?.confirmed_content_sha256 as string;
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(candidateContentHash(result.candidate)).toBe(hash);
    // Verification/promotion metadata written after approval must not invalidate it.
    const afterVerify = structuredClone(result.candidate);
    afterVerify.verification = {
      verifier: "rift verify", verified_at: at, run_id: "run-v",
      evidence_index: "evidence/run-v.json", gates: { G1: true, G5: true },
    };
    afterVerify.verification_attempts = [{
      verified_at: at, run_id: "run-v", passed: true, gates: { G1: true, G5: true },
    }];
    afterVerify.promoted = {
      promoted_at: at, recipe_id: "checkout.submit_order.web",
      recipe_file: "recipes/checkout.submit_order.web.yaml",
    };
    expect(candidateContentHash(afterVerify)).toBe(hash);
    expect(checkRepairVerifyPrecheck(afterVerify, record(afterVerify))).toEqual([]);
    // The original generated candidate is untouched.
    expect(base.review?.status).toBe("pending");
    expect(base.recipe.steps[0]?.semantic.accessible_name).toBe("提交订单");
  });

  it("confirm refuses tampering and protected binding rewrites", () => {
    const base = repairFixture();
    const snapshot = createRepairDraftSnapshot(base, at);
    const badSnapshot = { ...structuredClone(snapshot), content_sha256: "0".repeat(64) };
    expect(() => confirmRepairCandidate(base, badSnapshot, { by: "yi", at }))
      .toThrow(/tampered/);
    const rebound = structuredClone(base);
    (rebound.repair_of as { recipe_version: string }).recipe_version = "9.9.9";
    expect(() => confirmRepairCandidate(rebound, snapshot, { by: "yi", at }))
      .toThrow(/binding metadata differs/);
    const renamed = structuredClone(base);
    renamed.recipe.capabilityId = "other.capability";
    expect(() => confirmRepairCandidate(renamed, snapshot, { by: "yi", at }))
      .toThrow(/binding metadata differs/);
    const rejected = rejectRepairCandidate(base, {
      by: "yi", at, reason: "wrong target",
    });
    expect(rejected.review).toMatchObject({
      required: true, status: "rejected",
      rejection_reason: "wrong target", reviewed_by: "yi", reviewed_at: at,
    });
    expect(() => confirmRepairCandidate(rejected, snapshot, { by: "yi", at }))
      .toThrow(/rejected/);
    const approved = confirmRepairCandidate(base, snapshot, { by: "yi", at }).candidate;
    expect(() => rejectRepairCandidate(approved, { by: "yi", at, reason: "x" }))
      .toThrow(/already approved/);
  });

  it("verify precheck blocks pending, rejected, tampered, and unconfirmed repairs", () => {
    const base = repairFixture();
    expect(checkRepairVerifyPrecheck(base).join(" ")).toContain("not approved");
    const snapshot = createRepairDraftSnapshot(base, at);
    const approved = confirmRepairCandidate(base, snapshot, { by: "yi", at }).candidate;
    const confirmation = record(approved);
    expect(checkRepairVerifyPrecheck(approved, confirmation)).toEqual([]);
    // Hand-edited review metadata without a Confirmation Record is blocked.
    expect(checkRepairVerifyPrecheck(approved).join(" "))
      .toContain("no Confirmation Record");
    expect(checkRepairVerifyPrecheck(approved, {
      ...confirmation, confirmed_content_sha256: "0".repeat(64),
    }).join(" ")).toContain("Confirmation Record hash");
    expect(checkRepairVerifyPrecheck(approved, {
      ...confirmation, reviewed_by: "someone-else",
    }).join(" ")).toContain("reviewer does not match");
    const tampered = structuredClone(approved);
    const step = tampered.recipe.steps[0] as Recipe["steps"][number];
    step.semantic.accessible_name = "被改了";
    expect(checkRepairVerifyPrecheck(tampered, record(tampered)).join(" "))
      .toContain("changed after approval");
    const rejected = rejectRepairCandidate(base, {
      by: "yi", at, reason: "wrong target",
    });
    expect(checkRepairVerifyPrecheck(rejected, confirmation).join(" "))
      .toContain("rejected");
    const approvedMissingAudit = structuredClone(approved) as Candidate;
    (approvedMissingAudit.review as Record<string, unknown>).human_edits = 9;
    expect(checkRepairVerifyPrecheck(approvedMissingAudit, confirmation).join(" "))
      .toContain("does not match edit_log");
    const nonRepair = { id: "x", scenario: "s", recipe: base.recipe, kind: "new" as const };
    expect(checkRepairVerifyPrecheck(nonRepair)).toEqual([]);
  });
});
