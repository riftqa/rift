import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  candidateContentHash, type Candidate,
} from "../../packages/contracts/src/index.js";

const CLI = "apps/cli/dist/main.js";
const requireFromCli = createRequire(resolve("apps/cli/package.json"));
const { parse: parseYaml } = requireFromCli("yaml") as {
  parse: (text: string) => unknown;
};
const FAKE = resolve("tests/fixtures/fake-agent-browser.mjs");
const EXAMPLE = resolve("examples/demo-shop/project");
const SERVE = resolve("examples/demo-shop/serve.mjs");
// Phase 4: G5 adjacent scenarios include the Web+API cross-validated
// scenario, so the demo API server must be running for verify.
const PORT = 44176;
let server: ChildProcess | undefined;
beforeAll(async () => {
  server = spawn("node", [SERVE, String(PORT)], { stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/payment/status`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("demo-shop API server did not start");
});
afterAll(() => { server?.kill(); });

function freshProject(): { project: string; stateDir: string } {
  const base = mkdtempSync(join(tmpdir(), "rift-phase3-"));
  const project = join(base, "project");
  cpSync(EXAMPLE, project, { recursive: true });
  const profile = join(project, "rift.yaml");
  writeFileSync(profile, readFileSync(profile, "utf8")
    .replace("http://127.0.0.1:4173", `http://127.0.0.1:${PORT}`));
  return { project, stateDir: join(base, "fake-state") };
}
function run(
  args: string[], stateDir: string,
): { code: number; out: string } {
  const env = {
    ...process.env,
    RIFT_AGENT_BROWSER_BIN: FAKE,
    FAKE_AGENT_BROWSER_STATE_DIR: stateDir,
    RIFT_SECRET_DEMO_USERNAME: "demo-user",
    RIFT_SECRET_DEMO_PASSWORD: "demo-pass",
    RIFT_LOCATE_TIMEOUT_MS: "800",
  };
  try {
    return { code: 0, out: execFileSync("node", [CLI, ...args], { encoding: "utf8", env }) };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, out: `${err.stdout}${err.stderr}` };
  }
}
function writeRun(project: string, record: Record<string, unknown>): void {
  writeFileSync(
    join(project, "evidence", `${String(record.runId)}.json`),
    `${JSON.stringify(record, null, 2)}\n`);
}

describe("Phase 3 diagnosis & evolution (CLI, fake agent-browser)", () => {
  it("ambiguous failure -> diagnose SCRIPT_BUG -> repair -> verify G3+G5", () => {
    const { project, stateDir } = freshProject();
    // Break the stored recipe: drop scope container (script bug).
    const recipePath = join(project, "recipes/checkout.submit_order.web.yaml");
    writeFileSync(recipePath, readFileSync(recipePath, "utf8")
      .replace("      container: order-summary\n", ""));
    const regression = run(
      ["regression", "checkout.happy_path", "--project", project,
        "--run-id", "run-ambig-1"], stateDir);
    expect(regression.code, regression.out).toBe(1);
    expect(regression.out).toContain("ambiguous locator");

    const diagnose = run(
      ["diagnose", "run-ambig-1", "--project", project], stateDir);
    expect(diagnose.code, diagnose.out).toBe(1);
    expect(diagnose.out).toContain("[SCRIPT_BUG]");
    expect(diagnose.out).toContain("health: unchanged");
    expect(existsSync(join(project, "evidence/run-ambig-1.diagnosis.json"))).toBe(true);
    // Read-only by default: recipe health untouched.
    expect(readFileSync(recipePath, "utf8")).toContain("health: HEALTHY");

    const repair = run(
      ["repair", "run-ambig-1", "--candidate", "--project", project], stateDir);
    expect(repair.code, repair.out).toBe(0);
    expect(repair.out).toContain("review: required");
    const candidateId = /id=(\S+) kind=repair/.exec(repair.out)?.[1] as string;
    expect(candidateId).toBeTruthy();
    const candidateText = readFileSync(
      join(project, "candidates", `${candidateId}.yaml`), "utf8");
    expect(candidateText).toContain("container: order-summary");
    expect(candidateText).toContain("repair_of:");
    // STABLE recipe not overwritten by repair generation.
    expect(readFileSync(recipePath, "utf8")).not.toContain("container: order-summary");
    expect(existsSync(join(project, ".rift/candidate-drafts", `${candidateId}.json`))).toBe(true);

    // RFC §11.4 human review gate: pending repair candidate is blocked.
    const blocked = run(
      ["verify", candidateId, "--project", project], stateDir);
    expect(blocked.code).toBe(1);
    expect(blocked.out).toContain("verify blocked for repair candidate");
    expect(blocked.out).toContain("not approved");
    const confirm = run(
      ["repair", "--confirm", candidateId, "--by", "tester", "--project", project],
      stateDir);
    expect(confirm.code, confirm.out).toBe(0);
    expect(confirm.out).toContain("approved repair candidate");
    expect(confirm.out).toContain("0 human edit(s)");
    const confirmedText = readFileSync(
      join(project, "candidates", `${candidateId}.yaml`), "utf8");
    expect(confirmedText).toContain("status: approved");
    expect(confirmedText).toContain("reviewed_by: tester");
    expect(existsSync(join(project, ".rift/confirmations", `${candidateId}.json`))).toBe(true);

    const verify = run(
      ["verify", candidateId, "--project", project], stateDir);
    expect(verify.code, verify.out).toBe(0);
    expect(verify.out).toContain("repair review precheck passed");
    expect(verify.out).toContain("G3 negative verification");
    expect(verify.out).toContain("globalMatches=2");
    expect(verify.out).toContain("G5 old version");
    expect(verify.out).toContain("failure reproduced");
    expect(verify.out).toContain("G5 fail-to-pass:");
    expect(verify.out).toContain("UNVERIFIED -> TESTED");
    const verifiedCandidate = readFileSync(
      join(project, "candidates", `${candidateId}.yaml`), "utf8");
    expect(verifiedCandidate).toContain("lifecycle: TESTED");
    expect(verifiedCandidate).toContain("health: HEALTHY");

    const metrics = run(["metrics", "--project", project], stateDir);
    expect(metrics.code, metrics.out).toBe(0);
    expect(metrics.out).toContain("Failure Clusters:");
    expect(metrics.out).toContain("Recipe Health Distribution:");
    expect(metrics.out).toContain("Repair Success Rate: 100.0% (1/1)");

    const clusters = run(
      ["diagnose", "--clusters", "--project", project], stateDir);
    expect(clusters.code, clusters.out).toBe(0);
    expect(clusters.out).toContain("SCRIPT_BUG");
  }, 120_000);

  it("constructed failure types classify; PRODUCT_BUG/ENVIRONMENT do not degrade health", () => {
    const { project, stateDir } = freshProject();
    const base = {
      scenarioId: "checkout.happy_path", status: "FAILED",
      environment: "local", adapter: "web.agent-browser",
      fields: {}, evidence: [],
    };
    const step = {
      step_key: "checkout.submit_order", status: "PASSED",
      recipeId: "checkout.submit_order.web", recipeVersion: "1.0.0",
      scope: "demo-shop/checkout/order-summary",
    };
    writeRun(project, {
      ...base, runId: "run-product", createdAt: "2026-12-19T01:00:00Z",
      steps: [step], fields: { order_id: "ORD-1", order_status: "已取消" },
      assertions: [{
        id: "order.created", kind: "business_state", status: "FAILED",
        message: 'field order_status: expected "待支付", got "已取消"',
      }],
    });
    writeRun(project, {
      ...base, runId: "run-env", createdAt: "2026-12-19T02:00:00Z",
      steps: [{ ...step, status: "ERROR", error: {
        code: "STEP_FAILED",
        message: 'agent-browser binary "x" not runnable: spawn ENOENT',
      } }],
      assertions: [],
    });
    writeRun(project, {
      ...base, runId: "run-data", createdAt: "2026-12-19T03:00:00Z",
      steps: [{ ...step, status: "FAILED", error: {
        code: "PRECONDITION_DATA_MISSING",
        message: "precondition data missing: cart seed",
      } }],
      assertions: [],
    });
    writeRun(project, {
      ...base, runId: "run-drift", createdAt: "2026-12-19T04:00:00Z",
      markers: { requirementDrift: true },
      steps: [step],
      assertions: [{
        id: "order.created", kind: "business_state", status: "FAILED",
        message: "assertion contract changed",
      }],
    });
    const expectations: Array<[string, string]> = [
      ["run-product", "[PRODUCT_BUG]"],
      ["run-env", "[ENVIRONMENT]"],
      ["run-data", "[DATA_ISSUE]"],
      ["run-drift", "[REQUIREMENT_DRIFT]"],
    ];
    for (const [runId, label] of expectations) {
      const d = run(
        ["diagnose", runId, "--apply-health", "--project", project], stateDir);
      expect(d.out, runId).toContain(label);
      expect(d.out, runId).toContain("does not degrade recipe health");
    }
    const recipe = readFileSync(
      join(project, "recipes/checkout.submit_order.web.yaml"), "utf8");
    expect(recipe).toContain("health: HEALTHY");
    expect(recipe).not.toContain("BROKEN");
    expect(recipe).not.toContain("SUSPECT");
  }, 60_000);

  it("repair review gate rejects pending/unconfirmed candidates and records rejection", () => {
    const { project, stateDir } = freshProject();
    const base = readFileSync(
      join(project, "candidates/checkout-submit-order-v2.yaml"), "utf8")
      .replace("kind: new", "kind: repair")
      .replace("id: checkout-submit-order-v2", "id: repair-pending");
    writeFileSync(join(project, "candidates/repair-pending.yaml"),
      `${base}repair_of:\n  recipe_id: checkout.submit_order.web\n`
      + "  recipe_version: 1.0.0\n  run_id: run-none\n"
      + "  category: SCRIPT_BUG\n  failure_signature: test\n"
      + "  step_key: checkout.submit_order\n"
      + "review:\n  required: true\n  status: pending\n");
    const pending = run(
      ["verify", "repair-pending", "--project", project], stateDir);
    expect(pending.code).toBe(1);
    expect(pending.out).toContain("verify blocked for repair candidate");
    const noSnapshot = run(
      ["repair", "--confirm", "repair-pending", "--by", "tester", "--project", project],
      stateDir);
    expect(noSnapshot.code).toBe(1);
    expect(noSnapshot.out).toContain("no immutable draft snapshot");
    const rejected = run(
      ["repair", "--reject", "repair-pending", "--reason", "needs new locator",
        "--by", "tester", "--project", project], stateDir);
    expect(rejected.code, rejected.out).toBe(0);
    expect(rejected.out).toContain("rejected repair candidate");
    const rejectedText = readFileSync(
      join(project, "candidates/repair-pending.yaml"), "utf8");
    expect(rejectedText).toContain("status: rejected");
    expect(rejectedText).toContain("rejection_reason: needs new locator");
    expect(rejectedText).toContain("reviewed_by: tester");
    const afterReject = run(
      ["verify", "repair-pending", "--project", project], stateDir);
    expect(afterReject.code).toBe(1);
    expect(afterReject.out).toContain("is rejected");
  }, 60_000);

  it("G5 fails honestly when old version cannot reproduce", () => {
    const { project, stateDir } = freshProject();
    // Stored recipe is healthy/scoped; a repair candidate claiming to fix it
    // cannot prove fail-to-pass because the old version passes.
    const candidateText = readFileSync(
      join(project, "candidates/checkout-submit-order-v2.yaml"), "utf8")
      .replace("kind: new", "kind: repair")
      .replace("id: checkout-submit-order-v2", "id: repair-unprovable");
    writeFileSync(join(project, "candidates/repair-unprovable.yaml"),
      `${candidateText}repair_of:\n  recipe_id: checkout.submit_order.web\n`
      + "  recipe_version: 1.0.0\n  run_id: run-none\n"
      + "  category: SCRIPT_BUG\n  failure_signature: test\n"
      + "  step_key: checkout.submit_order\n"
      + "review:\n  required: true\n  status: pending\n");
    const candidateObject = parseYaml(
      readFileSync(join(project, "candidates/repair-unprovable.yaml"), "utf8")) as Candidate;
    const snapshotDir = join(project, ".rift/candidate-drafts");
    mkdirSync(snapshotDir, { recursive: true });
    writeFileSync(join(snapshotDir, "repair-unprovable.json"),
      JSON.stringify({
        candidate_id: "repair-unprovable",
        generated_at: "2026-12-23T00:00:00.000Z",
        content_sha256: candidateContentHash(candidateObject),
        candidate: candidateObject,
      }, null, 2));
    const confirm = run(
      ["repair", "--confirm", "repair-unprovable", "--by", "tester", "--project", project],
      stateDir);
    expect(confirm.code, confirm.out).toBe(0);
    const verify = run(
      ["verify", "repair-unprovable", "--project", project], stateDir);
    expect(verify.code, verify.out).toBe(1);
    expect(verify.out).toContain("failure NOT reproduced");
    expect(verify.out).toContain("failed gates: G5");
  }, 120_000);
});
