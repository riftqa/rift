import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validate } from "../../packages/schema/src/index.js";

const validRecipe = {
  id: "identity.login.web", capabilityId: "identity.login", platform: "web",
  adapter: "web.agent-browser", version: "0.1.0", lifecycle: "UNVERIFIED",
  steps: [{
    step_key: "identity.submit_login",
    scope: { app: "example-web", page: "login" },
    semantic: { role: "button", accessible_name: "Sign in", purpose: "Submit" },
    locator_candidates: [{ strategy: "role_name", role: "button", name: "Sign in", exact: true }],
    assertions: [{ kind: "business_state", contract: "identity.authenticated" }],
  }],
};
describe("schema validators", () => {
  it("accepts a valid recipe", () => {
    expect(validate("recipe", validRecipe).valid).toBe(true);
  });
  it.each(["ref", "coordinate", "index", "positional_css", "xpath"])(
    "rejects forbidden locator strategy %s", (strategy) => {
      const bad = structuredClone(validRecipe);
      const cand = bad.steps[0]?.locator_candidates[0] as { strategy: string } | undefined;
      if (cand) cand.strategy = strategy;
      expect(validate("recipe", bad).valid).toBe(false);
    });
  it("rejects free-form action+args steps", () => {
    const bad = structuredClone(validRecipe) as unknown as { steps: unknown[] };
    bad.steps = [{ action: "click", args: { x: 10, y: 20 } }];
    expect(validate("recipe", bad).valid).toBe(false);
  });
  it("rejects plaintext credential values in project profile", () => {
    const profile = {
      schemaVersion: "0.1", project: { name: "p" }, framework: { version: "0.1.0" },
      runners: ["web"], lifecycle: { passesToTested: 1, passesToStable: 2, agingDays: 14 },
      regression: { llm: false, failOnUnknown: true },
      evolution: { autoPromote: false, requireIndependentVerification: true, preserveStableVersions: true },
      environments: { staging: { baseUrl: "https://staging.example.test" } },
      credentials: { password: { value: "hunter2" } },
    };
    expect(validate("project", profile).valid).toBe(false);
  });
  it("scenario needs no platform field", () => {
    const s = { id: "a.b", name: "x", capabilities: ["identity.login"], assertions: ["identity.authenticated"] };
    expect(validate("scenario", s).valid).toBe(true);
  });
  it("scenario input_refs accepts descriptions and rejects malformed entries", () => {
    const base = {
      id: "a.b", name: "x", capabilities: ["identity.login"],
      assertions: ["identity.authenticated"],
    };
    expect(validate("scenario", {
      ...base,
      input_refs: {
        "test-input": { description: "Test comment body" },
      },
    }).valid).toBe(true);
    expect(validate("scenario", {
      ...base, input_refs: { "test-input": "plain string" },
    }).valid).toBe(false);
  });
  it("scenario assertion_specs accepts optional extract locators", () => {
    const base = {
      id: "a.b", name: "x", capabilities: ["identity.login"],
      assertions: ["identity.authenticated"],
    };
    const withExtract = {
      ...base,
      assertion_specs: {
        "order.created": {
          kind: "business_state",
          evidence_required: ["order_id"],
          extract: {
            order_id: {
              strategy: "role_name", role: "heading",
              name: "订单已创建", exact: true,
            },
          },
        },
      },
    };
    expect(validate("scenario", withExtract).valid).toBe(true);
    expect(validate("scenario", {
      ...withExtract,
      assertion_specs: {
        "order.created": {
          evidence_required: ["order_id"],
          extract: { order_id: { strategy: "coordinate" } },
        },
      },
    }).valid).toBe(false);
  });
  it("root schemas/ mirror packages/schema/schemas/ exactly", () => {
    for (const name of ["project", "scenario", "capability", "recipe", "assertion", "evidence", "candidate", "fixture", "negative-knowledge"]) {
      const a = readFileSync(`schemas/${name}.schema.json`, "utf8");
      const b = readFileSync(`packages/schema/schemas/${name}.schema.json`, "utf8");
      expect(a).toBe(b);
    }
  });
});
