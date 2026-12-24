import { describe, expect, it } from "vitest";
import {
  assertCapabilities, missingCapabilities, type RunnerAdapter,
} from "../../packages/runner-protocol/src/index.js";
import { checkAssertionStrength } from "../../packages/assertion/src/index.js";

describe("runner protocol + assertion strength", () => {
  it("capability check fails before execution", () => {
    const declared = {
      semantic_locator: true, screenshot: true, trace: false,
      network_capture: false, video_recording: false, parallel_execution: true,
    };
    expect(missingCapabilities(["semantic_locator", "trace"], declared)).toEqual(["trace"]);
    expect(() => assertCapabilities(["trace"], declared)).toThrow(/trace/);
    expect(() => assertCapabilities(["screenshot"], declared)).not.toThrow();
  });
  it("a mock adapter satisfies the RunnerAdapter contract shape", async () => {
    const adapter: RunnerAdapter = {
      initialize: async () => undefined,
      healthcheck: async () => ({ ok: true }),
      getCapabilities: async () => ({
        semantic_locator: true, screenshot: false, trace: false,
        network_capture: false, video_recording: false, parallel_execution: false,
      }),
      execute: async (plan, ctx) => ({
        runId: ctx.runId, status: "PASSED", startedAt: "t0", finishedAt: "t1",
        steps: plan.steps.map((s) => ({ step_key: s.step_key, status: "PASSED" as const, durationMs: 1, evidence: [] })),
        evidence: [],
      }),
      collectEvidence: async () => [],
      cancel: async () => undefined,
      cleanup: async () => undefined,
    };
    const result = await adapter.execute(
      {
        scenarioId: "example.login", platform: "web", capabilities: ["identity.login"],
        assertions: ["identity.authenticated"],
        steps: [{
          index: 0, step_key: "identity.submit_login", capabilityId: "identity.login",
          recipeId: "identity.login.web", recipeVersion: "0.1.0",
          scope: { app: "example-web", page: "login" },
          semantic: { role: "button", accessible_name: "Sign in", purpose: "Submit" },
          locator_candidates: [{ strategy: "role_name", role: "button", name: "Sign in", exact: true }],
          action: { kind: "click" }, assertions: [{ kind: "step_visible" }], dependsOn: [],
        }],
        requiredCapabilities: ["semantic_locator"],
        provenance: {
          scenario_hash: "sha256:x", recipe_versions: [{ id: "identity.login.web", version: "0.1.0" }],
          compiler_version: "0.1.0", adapter_version: "0.1.0",
          environment_profile_hash: "sha256:y", generated_at: "2026-12-19T00:00:00Z",
        },
      },
      { runId: "run-1", environment: "staging" },
    );
    expect(result.status).toBe("PASSED");
  });
  it("weak-only assertions fail G6 strength check", () => {
    expect(checkAssertionStrength([{ id: "a", kind: "element_visible" }]).ok).toBe(false);
    expect(checkAssertionStrength([
      { id: "a", kind: "element_visible" }, { id: "b", kind: "business_state" },
    ]).ok).toBe(true);
  });
});
