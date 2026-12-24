import { execFileSync } from "node:child_process";
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const CLI = "apps/cli/dist/main.js";
const FAKE = resolve("tests/fixtures/fake-agent-browser.mjs");
const EXAMPLE = resolve("examples/demo-shop/project");

function freshProject(): { project: string; stateDir: string } {
  const base = mkdtempSync(join(tmpdir(), "rift-phase2-"));
  const project = join(base, "project");
  cpSync(EXAMPLE, project, { recursive: true });
  return { project, stateDir: join(base, "fake-state") };
}
function run(
  args: string[], stateDir?: string,
): { code: number; out: string } {
  const env = {
    ...process.env,
    ...(stateDir ? {
      RIFT_AGENT_BROWSER_BIN: FAKE,
      FAKE_AGENT_BROWSER_STATE_DIR: stateDir,
      RIFT_SECRET_DEMO_USERNAME: "demo-user",
      RIFT_SECRET_DEMO_PASSWORD: "demo-pass",
      RIFT_LOCATE_TIMEOUT_MS: "800",
    } : {}),
  };
  try {
    return { code: 0, out: execFileSync("node", [CLI, ...args], { encoding: "utf8", env }) };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, out: `${err.stdout}${err.stderr}` };
  }
}

describe("Phase 2 RSI knowledge reuse loop (CLI)", () => {
  it("index/list/inspect/resolve/impact/metrics on the example project", () => {
    const { project } = freshProject();
    const index = run(["knowledge", "index", "--project", project]);
    expect(index.code, index.out).toBe(0);
    const indexJson = JSON.parse(readFileSync(
      join(project, "knowledge/index.json"), "utf8")) as {
      entries: Array<{ id: string; kind: string; lifecycle?: string }>;
      counts: Record<string, number>;
    };
    expect(indexJson.counts).toMatchObject({
      capability: 6, recipe: 15, scenario: 7, candidate: 1, domain: 1,
    });
    expect(indexJson.entries.find((e) => e.id === "checkout-submit-order-v2"))
      .toMatchObject({ kind: "candidate", lifecycle: "UNVERIFIED" });
    // Rebuilding is byte-identical (deterministic, no timestamps).
    const first = readFileSync(join(project, "knowledge/index.json"), "utf8");
    run(["knowledge", "index", "--project", project]);
    expect(readFileSync(join(project, "knowledge/index.json"), "utf8")).toBe(first);

    const list = run(["knowledge", "list", "--kind", "recipe", "--project", project]);
    expect(list.code).toBe(0);
    expect(list.out).toContain("recipe identity.login.web lifecycle=STABLE");
    expect(list.out).toContain("reuse=5");
    const scoped = run(["knowledge", "list", "--scope", "order-summary", "--project", project]);
    expect(scoped.out).toContain("checkout.submit_order.web");
    expect(scoped.out).not.toContain("identity.login.web");
    const queried = run(["knowledge", "list", "--query", "identity.login", "--project", project]);
    expect(queried.out).toContain("capability identity.login match=exact-id");

    const l0 = run(["knowledge", "inspect", "identity.login.web", "--level", "0", "--project", project]);
    expect(l0.code, l0.out).toBe(0);
    expect(l0.out).toContain('"level": 0');
    expect(l0.out).toContain('"lifecycle": "STABLE"');
    const l2 = run(["knowledge", "inspect", "checkout.submit_order.web", "--level", "2", "--project", project]);
    expect(l2.code, l2.out).toBe(0);
    expect(l2.out).toContain("checkout.submit_order");
    expect(l2.out).toContain("order.created");
    // Capability and scenario share an id: ambiguity is explicit.
    const ambiguous = run(["knowledge", "inspect", "account.view_orders", "--project", project]);
    expect(ambiguous.code).toBe(1);
    expect(ambiguous.out).toContain("ambiguous");
    expect(run(["knowledge", "inspect", "account.view_orders", "--kind", "capability", "--project", project]).code).toBe(0);

    const resolved = run(["knowledge", "resolve", "checkout.cart_ready", "--project", project]);
    expect(resolved.code, resolved.out).toBe(0);
    expect(resolved.out).toContain("reused identity.login -> identity.login.web");
    expect(resolved.out).toContain("zero gaps");
    expect(resolved.out).toContain("no exploration needed");

    const impact = run(["knowledge", "impact", "identity.login.web", "--project", project]);
    expect(impact.code, impact.out).toBe(0);
    expect(impact.out).toContain(
      "affected scenarios: account.view_orders, checkout.cart_ready, checkout.cross_validated, checkout.happy_path, checkout.with_factory");

    const metrics = run(["metrics", "--project", project]);
    expect(metrics.code, metrics.out).toBe(0);
    expect(metrics.out).toContain("Knowledge Reuse Rate: 84.2% (16/19)");
    expect(metrics.out).toContain("Exploration Ratio: 0.0% (0/19)");
    expect(metrics.out).toContain("Cache Hit Rate: 100.0% (19/19)");
    expect(metrics.out).toContain("Knowledge Coverage: 100.0% (6/6)");
    expect(metrics.out).toContain("Token per Scenario: n/a");
    expect(metrics.out).toContain("Regression LLM Calls: 0");
    expect(metrics.out).toContain("Verification Success Rate: n/a (0/0)");
    const metricsJson = JSON.parse(run(
      ["metrics", "--json", "--project", project]).out) as {
      knowledgeReuseRate: { numerator: number; denominator: number };
    };
    expect(metricsJson.knowledgeReuseRate).toMatchObject(
      { numerator: 16, denominator: 19 });
  }, 60_000);

  it("resolve reports gaps and exits non-zero; metrics reflect exploration", () => {
    const { project } = freshProject();
    writeFileSync(join(project, "scenarios/payment.gap.yaml"),
      "id: payment.gap\nname: Gap scenario\ncapabilities:\n"
      + "  - identity.login\n  - payment.pay\nassertions:\n"
      + "  - identity.authenticated\n");
    const resolved = run(["knowledge", "resolve", "payment.gap", "--project", project]);
    expect(resolved.code).toBe(1);
    expect(resolved.out).toContain("gap payment.pay [missing_capability]");
    expect(resolved.out).toContain("exploration required");
    const metrics = run(["metrics", "--project", project]);
    expect(metrics.out).toContain("Exploration Ratio: 4.8% (1/21)");
  }, 60_000);

  it("metrics loads knowledge/negative and reports failed exploration cost", () => {
    const { project } = freshProject();
    mkdirSync(join(project, "knowledge/negative"), { recursive: true });
    writeFileSync(
      join(project, "knowledge/negative/nk.checkout.pay.budget_exhausted.yaml"),
      "id: nk.checkout.pay.budget_exhausted\n"
      + "scenario: checkout.happy_path\n"
      + "gap: checkout.pay\n"
      + "reason: BUDGET_EXHAUSTED\n"
      + "tokens_used: 400\n"
      + "first_seen_at: 2026-12-20T00:00:00Z\n"
      + "last_seen_at: 2026-12-20T00:00:00Z\n"
      + "occurrence_count: 2\n"
      + "trace:\n"
      + "  storage: local\n"
      + "  manifest: trace/manifest.json\n"
      + `  manifest_sha256: ${"0".repeat(64)}\n`
      + "status: open\n");
    const metricsJson = JSON.parse(run(
      ["metrics", "--json", "--project", project]).out) as {
      counts: { scenarios: number };
      tokenPerScenario: {
        value: number; recordedExplorationTokens: number;
        successfulExplorationTokens: number | null;
        failedExplorationTokens: number | null;
        totalExplorationTokens: number; sources: string[];
      };
    };
    expect(metricsJson.tokenPerScenario).toMatchObject({
      recordedExplorationTokens: 400,
      successfulExplorationTokens: null,
      failedExplorationTokens: 400,
      totalExplorationTokens: 400,
      sources: ["knowledge/negative/nk.checkout.pay.budget_exhausted.yaml"],
    });
    expect(metricsJson.tokenPerScenario.value)
      .toBeCloseTo(400 / metricsJson.counts.scenarios);
    const text = run(["metrics", "--project", project]);
    expect(text.code, text.out).toBe(0);
    expect(text.out).toContain(
      "total 400 = successful n/a + failed 400");
    expect(text.out).toContain(
      "knowledge/negative/nk.checkout.pay.budget_exhausted.yaml");
  }, 60_000);

  it("compile --check passes, deliberate drift fails, restore passes", () => {
    const { project } = freshProject();
    expect(run(["compile", "--check", "--project", project]).code).toBe(0);
    const planPath = join(project, "generated/checkout.cart_ready.plan.json");
    const original = readFileSync(planPath, "utf8");
    const plan = JSON.parse(original) as { steps: Array<{ step_key: string }> };
    (plan.steps[0] as { step_key: string }).step_key = "tampered.step";
    writeFileSync(planPath, `${JSON.stringify(plan, null, 2)}\n`);
    const drift = run(["compile", "--check", "--project", project]);
    expect(drift.code).toBe(1);
    expect(drift.out).toContain("drift checkout.cart_ready");
    writeFileSync(planPath, original);
    expect(run(["compile", "--check", "--project", project]).code).toBe(0);
    // Missing artifact is drift too; recompiling repairs it.
    rmSync(planPath);
    const missing = run(["compile", "--check", "--project", project]);
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("is missing");
    expect(run(["compile", "checkout.cart_ready", "--project", project]).code).toBe(0);
    expect(run(["compile", "--check", "--project", project]).code).toBe(0);
  }, 60_000);

  it("promote refuses UNVERIFIED; retire requires a reason", () => {
    const { project } = freshProject();
    const promote = run(
      ["knowledge", "promote", "checkout-submit-order-v2", "--project", project]);
    expect(promote.code).toBe(1);
    expect(promote.out).toContain("refusing to promote");
    expect(promote.out).toContain("UNVERIFIED");
    expect(promote.out).toContain("never automatic");
    const retire = run(
      ["knowledge", "retire", "cart.add_item.web", "--project", project]);
    expect(retire.code).toBe(1);
    expect(retire.out).toContain("--reason <text> is required");
    // Neither refusal mutated the assets.
    expect(readFileSync(join(project, "recipes/cart.add_item.web.yaml"), "utf8"))
      .toContain("lifecycle: STABLE");
  }, 60_000);

  it("promote TESTED candidate into recipes/ with provenance; then drift+recompile", () => {
    const { project } = freshProject();
    const candidatePath = join(project, "candidates/checkout-submit-order-v2.yaml");
    writeFileSync(candidatePath, readFileSync(candidatePath, "utf8")
      .replace("lifecycle: UNVERIFIED", "lifecycle: TESTED")
      + "verification:\n"
      + "  verifier: rift verify (independent rerun, zero LLM)\n"
      + "  verified_at: 2026-12-19T00:00:00.000Z\n"
      + "  run_id: run-verify-test\n"
      + "  evidence_index: evidence/run-verify-test.json\n"
      + "  gates:\n    G1: true\n    G2: true\n    G4: true\n    G6: true\n");
    const promote = run(
      ["knowledge", "promote", "checkout-submit-order-v2", "--project", project]);
    expect(promote.code, promote.out).toBe(0);
    expect(promote.out).toContain("promoted candidate checkout-submit-order-v2");
    const recipe = readFileSync(
      join(project, "recipes/checkout.submit_order.web.yaml"), "utf8");
    expect(recipe).toContain("version: 1.1.0");
    expect(recipe).toContain("lifecycle: TESTED");
    expect(recipe).toContain("from_candidate: checkout-submit-order-v2");
    expect(recipe).toContain("evidence: evidence/run-verify-test.json");
    expect(readFileSync(candidatePath, "utf8")).toContain("promoted:");
    expect(run(["validate", project]).code).toBe(0);
    // Promoting twice is refused; plans drift until recompiled.
    expect(run(["knowledge", "promote", "checkout-submit-order-v2", "--project", project]).code).toBe(1);
    const drift = run(["compile", "--check", "--project", project]);
    expect(drift.code).toBe(1);
    expect(drift.out).toContain("drift checkout.happy_path");
    expect(run(["compile", "--project", project]).code).toBe(0);
    expect(run(["compile", "--check", "--project", project]).code).toBe(0);
    const metrics = run(["metrics", "--project", project]);
    expect(metrics.out).toContain("Verification Success Rate: 100.0% (1/1)");
  }, 60_000);

  it("retire with reason keeps file/history and breaks resolution explicitly", () => {
    const { project } = freshProject();
    const badReplacement = run(["knowledge", "retire", "cart.add_item.web",
      "--reason", "superseded", "--replaced-by", "nope.missing",
      "--project", project]);
    expect(badReplacement.code).toBe(1);
    const retire = run(["knowledge", "retire", "cart.add_item.web",
      "--reason", "cart UI replaced by new flow", "--project", project]);
    expect(retire.code, retire.out).toBe(0);
    expect(retire.out).toContain("affected scenarios: checkout.cart_ready, checkout.cross_validated, checkout.happy_path, checkout.with_factory");
    const recipePath = join(project, "recipes/cart.add_item.web.yaml");
    expect(existsSync(recipePath)).toBe(true);
    const recipe = readFileSync(recipePath, "utf8");
    expect(recipe).toContain("lifecycle: RETIRED");
    expect(recipe).toContain("reason: cart UI replaced by new flow");
    const resolved = run(
      ["knowledge", "resolve", "checkout.cart_ready", "--project", project]);
    expect(resolved.code).toBe(1);
    expect(resolved.out).toContain("gap cart.add_item [retired_recipe]");
    expect(run(["knowledge", "retire", "cart.add_item.web",
      "--reason", "again", "--project", project]).code).toBe(1);
  }, 60_000);

  it("third scenario executes deterministically reusing login + cart", () => {
    const { project, stateDir } = freshProject();
    const regression = run(["regression", "checkout.cart_ready",
      "--project", project, "--run-id", "run-cart-ready"], stateDir);
    expect(regression.code, regression.out).toBe(0);
    expect(regression.out).toContain("assertion cart.checkout_ready");
    expect(regression.out).toContain("regression PASSED: checkout.cart_ready");
    const index = JSON.parse(readFileSync(
      join(project, "evidence/run-cart-ready.json"), "utf8")) as {
      llmCalls: number; fields: Record<string, string>;
    };
    expect(index.llmCalls).toBe(0);
    expect(index.fields.summary_count).toBe("1");
  }, 60_000);
});
