import type { FailureCategory, Health, Lifecycle, LifecyclePolicy } from "@rift/contracts";

const ORDER: Lifecycle[] = ["UNVERIFIED", "TESTED", "STABLE"];
export function canTransition(from: Lifecycle, to: Lifecycle): boolean {
  if (to === "RETIRED") return from !== "RETIRED";
  if (from === "RETIRED") return false;
  // Promotion one step at a time; aging demotion STABLE -> TESTED allowed (RFC §9.3).
  return ORDER.indexOf(to) === ORDER.indexOf(from) + 1
    || (from === "STABLE" && to === "TESTED");
}
export function lifecycleAfterVerification(
  current: Lifecycle, successfulIndependentRuns: number, policy: LifecyclePolicy,
): Lifecycle {
  if (current === "RETIRED") return current;
  if (successfulIndependentRuns >= policy.passesToStable) return "STABLE";
  if (successfulIndependentRuns >= policy.passesToTested) return "TESTED";
  return current;
}
export interface AgingInput {
  lifecycle: Lifecycle; health: Health;
  daysSinceLastSuccess: number; successfulRunsDuringWindow: number; agingDays: number;
}
/** RFC §9.3 double condition: aged only if beyond agingDays AND no success in window. */
export function applyAging(input: AgingInput): { lifecycle: Lifecycle; health: Health; aged: boolean } {
  const aged = input.daysSinceLastSuccess > input.agingDays
    && input.successfulRunsDuringWindow === 0;
  if (!aged) return { lifecycle: input.lifecycle, health: input.health, aged: false };
  return {
    lifecycle: input.lifecycle === "STABLE" ? "TESTED" : input.lifecycle,
    health: input.health === "BROKEN" ? "BROKEN" : "AGING",
    aged: true,
  };
}
export type HealthAction = "none" | "suspect" | "requirement_change_flow" | "stability_queue" | "human_review";
/** RFC §11.3: a single PRODUCT_BUG/ENVIRONMENT failure must not degrade recipe health. */
export function healthAfterFailure(
  category: FailureCategory, current: Health,
): { health: Health; action: HealthAction } {
  switch (category) {
    case "PRODUCT_BUG": case "ENVIRONMENT": case "DATA_ISSUE":
      return { health: current, action: "none" };
    case "SCRIPT_BUG": case "KNOWLEDGE_STALE":
      return { health: current === "BROKEN" ? "BROKEN" : "SUSPECT", action: "suspect" };
    case "REQUIREMENT_DRIFT":
      return { health: current, action: "requirement_change_flow" };
    case "FLAKY":
      return { health: current, action: "stability_queue" };
    case "UNKNOWN":
      return { health: current, action: "human_review" };
  }
}
export type GateId = "G1" | "G2" | "G3" | "G4" | "G5" | "G6";
export type GateRequirement = "required" | "optional" | "not_applicable";
export interface GateContext { kind: "new" | "repair"; ambiguous: boolean; dynamicValueLocator?: boolean; }
/** RFC §10.8 gate matrix. */
export function gateMatrix(ctx: GateContext): Record<GateId, GateRequirement> {
  return {
    G1: "required",
    G2: "required",
    G3: ctx.ambiguous ? "required" : "optional",
    G4: ctx.dynamicValueLocator ? "required" : "optional",
    G5: ctx.kind === "repair" ? "required" : "not_applicable",
    G6: "required",
  };
}
export function gatesSatisfied(
  ctx: GateContext, results: Partial<Record<GateId, boolean>>,
): { satisfied: boolean; missing: GateId[] } {
  const matrix = gateMatrix(ctx);
  const missing = (Object.keys(matrix) as GateId[])
    .filter((g) => matrix[g] === "required" && results[g] !== true);
  return { satisfied: missing.length === 0, missing };
}
