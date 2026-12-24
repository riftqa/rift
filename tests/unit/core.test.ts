import { describe, expect, it } from "vitest";
import {
  applyAging, canTransition, gatesSatisfied, healthAfterFailure, lifecycleAfterVerification,
} from "../../packages/core/src/index.js";

const policy = { passesToTested: 1, passesToStable: 2, agingDays: 14 };
describe("core lifecycle/health/gates", () => {
  it("promotion thresholds", () => {
    expect(lifecycleAfterVerification("UNVERIFIED", 0, policy)).toBe("UNVERIFIED");
    expect(lifecycleAfterVerification("UNVERIFIED", 1, policy)).toBe("TESTED");
    expect(lifecycleAfterVerification("TESTED", 2, policy)).toBe("STABLE");
    expect(lifecycleAfterVerification("RETIRED", 5, policy)).toBe("RETIRED");
  });
  it("transitions are stepwise, retirement explicit", () => {
    expect(canTransition("UNVERIFIED", "TESTED")).toBe(true);
    expect(canTransition("UNVERIFIED", "STABLE")).toBe(false);
    expect(canTransition("STABLE", "TESTED")).toBe(true);
    expect(canTransition("RETIRED", "TESTED")).toBe(false);
  });
  it("aging needs BOTH conditions (RFC §9.3)", () => {
    const base = { lifecycle: "STABLE" as const, health: "HEALTHY" as const, agingDays: 14 };
    expect(applyAging({ ...base, daysSinceLastSuccess: 30, successfulRunsDuringWindow: 1 }).aged).toBe(false);
    expect(applyAging({ ...base, daysSinceLastSuccess: 10, successfulRunsDuringWindow: 0 }).aged).toBe(false);
    const aged = applyAging({ ...base, daysSinceLastSuccess: 30, successfulRunsDuringWindow: 0 });
    expect(aged).toEqual({ lifecycle: "TESTED", health: "AGING", aged: true });
  });
  it("single PRODUCT_BUG/ENVIRONMENT does not degrade health (RFC §11.3)", () => {
    expect(healthAfterFailure("PRODUCT_BUG", "HEALTHY").health).toBe("HEALTHY");
    expect(healthAfterFailure("ENVIRONMENT", "HEALTHY").health).toBe("HEALTHY");
    expect(healthAfterFailure("KNOWLEDGE_STALE", "HEALTHY").health).toBe("SUSPECT");
    expect(healthAfterFailure("UNKNOWN", "HEALTHY").action).toBe("human_review");
  });
  it("gate matrix (RFC §10.8)", () => {
    expect(gatesSatisfied({ kind: "new", ambiguous: false }, { G1: true, G2: true, G6: true }).satisfied).toBe(true);
    expect(gatesSatisfied({ kind: "repair", ambiguous: true }, { G1: true, G2: true, G6: true }).missing).toEqual(["G3", "G5"]);
  });
});
