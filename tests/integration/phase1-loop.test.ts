import { execFile } from "node:child_process";
import {
  cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const CLI = "apps/cli/dist/main.js";
const FAKE = resolve("tests/fixtures/fake-agent-browser.mjs");
const EXAMPLE = resolve("examples/demo-shop/project");

function freshProject(): { project: string; stateDir: string } {
  const base = mkdtempSync(join(tmpdir(), "rift-phase1-"));
  const project = join(base, "project");
  cpSync(EXAMPLE, project, { recursive: true });
  return { project, stateDir: join(base, "fake-state") };
}
async function run(
  args: string[], stateDir: string,
): Promise<{ code: number; out: string }> {
  const env = {
    ...process.env,
    RIFT_AGENT_BROWSER_BIN: FAKE,
    FAKE_AGENT_BROWSER_STATE_DIR: stateDir,
    RIFT_SECRET_DEMO_USERNAME: "demo-user",
    RIFT_SECRET_DEMO_PASSWORD: "demo-pass",
    RIFT_LOCATE_TIMEOUT_MS: "800",
  };
  try {
    const { stdout, stderr } = await execFileAsync(
      "node", [CLI, ...args], { encoding: "utf8", env });
    return { code: 0, out: `${stdout}${stderr}` };
  } catch (e) {
    const err = e as { code?: number | string; stdout?: string; stderr?: string };
    return {
      code: typeof err.code === "number" ? err.code : 1,
      out: `${err.stdout ?? ""}${err.stderr ?? ""}`,
    };
  }
}

describe("Phase 1 Web deterministic loop (fake agent-browser)", () => {
  it("validate + compile + regression + reuse scenario", async () => {
    const { project, stateDir } = freshProject();
    expect((await run(["validate", project], stateDir)).code).toBe(0);
    const compile = await run(["compile", "checkout.happy_path", "--project", project], stateDir);
    expect(compile.code).toBe(0);
    const plan = JSON.parse(readFileSync(
      join(project, "generated/checkout.happy_path.plan.json"), "utf8")) as {
        provenance: { scenario_hash: string; recipe_versions: unknown[] };
        steps: unknown[];
      };
    expect(plan.steps).toHaveLength(8);
    expect(plan.provenance.scenario_hash).toMatch(/^sha256:/);
    expect(plan.provenance.recipe_versions).toHaveLength(3);

    const regression = await run(
      ["regression", "checkout.happy_path", "--project", project, "--run-id", "run-it-1"],
      stateDir);
    expect(regression.code, regression.out).toBe(0);
    expect(regression.out).toContain("assertion order.created");
    expect(regression.out).toContain("evidence index:");
    const index = JSON.parse(readFileSync(
      join(project, "evidence/run-it-1.json"), "utf8")) as {
        status: string; fields: Record<string, string>;
        evidence: Array<{ kind: string; sha256: string; uri: string }>;
      };
    expect(index.status).toBe("PASSED");
    expect(index.fields.order_id).toBe("ORD-20261219-001");
    expect(index.fields.order_status).toBe("待支付");
    expect(index.evidence.map((e) => e.kind).sort())
      .toEqual(["dom_snapshot", "screenshot"]);
    for (const e of index.evidence) {
      expect(e.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(existsSync(join(project, e.uri))).toBe(true);
    }
    // Second scenario reuses identity.login (RFC §16 acceptance 7).
    const reuse = await run(
      ["regression", "account.view_orders", "--project", project, "--run-id", "run-it-2"],
      stateDir);
    expect(reuse.code, reuse.out).toBe(0);
    expect(reuse.out).toContain("identity.submit_login");
  }, 60_000);

  it("10x stability regression all pass (§16 acceptance 5)", async () => {
    const { project, stateDir } = freshProject();
    for (let i = 1; i <= 10; i++) {
      const r = await run(
        ["regression", "checkout.happy_path", "--project", project,
          "--run-id", `run-10x-${i}`], stateDir);
      expect(r.code, `run ${i}: ${r.out}`).toBe(0);
      expect(r.out).toContain("regression PASSED");
    }
  }, 180_000);

  it("verify promotes candidate UNVERIFIED -> TESTED, never STABLE", async () => {
    const { project, stateDir } = freshProject();
    const r = await run(
      ["verify", "checkout-submit-order-v2", "--project", project,
        "--run-id", "run-verify-it"], stateDir);
    expect(r.code, r.out).toBe(0);
    for (const gate of ["G1", "G2", "G4", "G6"]) {
      expect(r.out).toContain(`✓ ${gate}`);
    }
    const candidate = readFileSync(
      join(project, "candidates/checkout-submit-order-v2.yaml"), "utf8");
    expect(candidate).toContain("lifecycle: TESTED");
    expect(candidate).not.toContain("lifecycle: STABLE");
    expect(candidate).toContain("run_id: run-verify-it");
  }, 60_000);

  it("ambiguity negative: no-scope submit recipe fails, clicks neither button", async () => {
    const { project, stateDir } = freshProject();
    const recipePath = join(project, "recipes/checkout.submit_order.web.yaml");
    writeFileSync(recipePath, readFileSync(recipePath, "utf8")
      .replace("      container: order-summary\n", ""));
    const r = await run(
      ["regression", "checkout.happy_path", "--project", project,
        "--run-id", "run-amb"], stateDir);
    expect(r.code).toBe(1);
    expect(r.out).toContain("ambiguous locator");
    expect(r.out).toContain("matched 2 elements");
    const log = readFileSync(join(stateDir, "rift-run-amb.log.jsonl"), "utf8");
    expect(log).not.toContain("checkout-submit");
    expect(log).not.toContain("footer-submit");
  }, 60_000);

  it("weak-assertion candidate fails G6; dynamic-value candidate fails G4", async () => {
    const { project, stateDir } = freshProject();
    writeFileSync(join(project, "assertions/order.visible.yaml"),
      "id: order.visible\nkind: element_visible\ndescription: weak\n"
      + "expected:\n  target: checkout.submit_order\nevidence:\n  required: []\n"
      + "failure_policy:\n  on_missing_evidence: fail\n");
    const weakPath = join(project, "candidates/weak.yaml");
    const original = readFileSync(
      join(project, "candidates/checkout-submit-order-v2.yaml"), "utf8");
    writeFileSync(weakPath, original
      .replace("id: checkout-submit-order-v2", "id: weak-candidate")
      .replace("- order.created", "- order.visible"));
    const weak = await run(["verify", "weak-candidate", "--project", project], stateDir);
    expect(weak.code).toBe(1);
    expect(weak.out).toContain("✗ G6");
    expect(readFileSync(weakPath, "utf8")).toContain("lifecycle: UNVERIFIED");

    const dynamicPath = join(project, "candidates/dynamic.yaml");
    writeFileSync(dynamicPath, original
      .replace("id: checkout-submit-order-v2", "id: dynamic-candidate")
      .replaceAll("name: 提交订单", "name: ¥99.00 提交订单")
      .replace("accessible_name: 提交订单", "accessible_name: ¥99.00 提交订单"));
    const dynamic = await run(["verify", "dynamic-candidate", "--project", project], stateDir);
    expect(dynamic.code).toBe(1);
    expect(dynamic.out).toContain("✗ G4");
    expect(readFileSync(dynamicPath, "utf8")).toContain("lifecycle: UNVERIFIED");
  }, 120_000);

  it("regression refuses UNVERIFIED recipes", async () => {
    const { project, stateDir } = freshProject();
    const recipePath = join(project, "recipes/checkout.submit_order.web.yaml");
    writeFileSync(recipePath, readFileSync(recipePath, "utf8")
      .replace("lifecycle: STABLE", "lifecycle: UNVERIFIED"));
    const r = await run(
      ["regression", "checkout.happy_path", "--project", project], stateDir);
    expect(r.code).toBe(1);
    expect(r.out).toContain("UNVERIFIED");
  }, 30_000);
});
