import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import {
  cpSync, mkdtempSync, readFileSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const CLI = "apps/cli/dist/main.js";
const FAKE = resolve("tests/fixtures/fake-agent-browser.mjs");
const EXAMPLE = resolve("examples/demo-shop/project");
const SERVE = resolve("examples/demo-shop/serve.mjs");
const PORT = 44173;
const BASE = `http://127.0.0.1:${PORT}`;

let server: ChildProcess | undefined;
beforeAll(async () => {
  server = spawn("node", [SERVE, String(PORT)], { stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`${BASE}/api/payment/status`);
      if (res.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("demo-shop API server did not start");
});
afterAll(() => { server?.kill(); });

function freshProject(): { project: string; stateDir: string } {
  const base = mkdtempSync(join(tmpdir(), "rift-phase4-"));
  const project = join(base, "project");
  cpSync(EXAMPLE, project, { recursive: true });
  // Point the local environment at the test server port.
  const profile = join(project, "rift.yaml");
  writeFileSync(profile, readFileSync(profile, "utf8")
    .replace("http://127.0.0.1:4173", BASE));
  return { project, stateDir: join(base, "fake-state") };
}
/** GET with retry: Node's keep-alive pool can race the test server's
 *  idle socket close (UND_ERR_SOCKET "other side closed"). */
async function getStatus(path: string): Promise<number> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return (await fetch(`${BASE}${path}`)).status;
    } catch (e) {
      lastError = e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw lastError;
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

describe("Phase 4 API & data infrastructure", () => {
  it("api check passes; unknown endpoint fails validation", () => {
    const { project, stateDir } = freshProject();
    const check = run(["api", "check", "--project", project], stateDir);
    expect(check.code, check.out).toBe(0);
    expect(check.out).toContain("API check PASSED");
    const recipe = join(project, "recipes/order.verify.api.yaml");
    writeFileSync(recipe, readFileSync(recipe, "utf8")
      .replace("/api/orders/{{fields.order_id}}", "/api/unknown/{{fields.order_id}}"));
    const bad = run(["api", "check", "--project", project], stateDir);
    expect(bad.code).toBe(1);
    expect(bad.out).toContain("not declared in OpenAPI spec");
    expect(run(["validate", project], stateDir).code).toBe(1);
  }, 60_000);

  it("API-only checkout regression satisfies the same order.created contract", () => {
    const { project, stateDir } = freshProject();
    const regression = run(
      ["regression", "checkout.api_happy_path", "--project", project, "--run-id", "p4-api"],
      stateDir);
    expect(regression.code, regression.out).toBe(0);
    expect(regression.out).toContain("identity.login_api");
    expect(regression.out).toContain("assertion order.created");
    const index = JSON.parse(readFileSync(
      join(project, "evidence/p4-api.json"), "utf8")) as {
        status: string; fields: Record<string, string>;
        evidence: Array<{ kind: string; sha256: string }>;
      };
    expect(index.status).toBe("PASSED");
    expect(index.fields.order_id).toMatch(/^ORD-API-/);
    expect(index.fields.order_status).toBe("待支付");
    expect(index.fields.auth_token).toBe("[redacted]");
    expect(index.evidence.every((e) => e.kind === "api_response")).toBe(true);
    expect(index.evidence).toHaveLength(3);
  }, 60_000);

  it("Web checkout cross-validated by API evidence under one contract set", () => {
    const { project, stateDir } = freshProject();
    const regression = run(
      ["regression", "checkout.cross_validated", "--project", project, "--run-id", "p4-cross"],
      stateDir);
    expect(regression.code, regression.out).toBe(0);
    expect(regression.out).toContain("checkout.submit_order");
    expect(regression.out).toContain("order.verify_api");
    expect(regression.out).toContain("assertion order.created");
    expect(regression.out).toContain("assertion order.api_verified");
    const index = JSON.parse(readFileSync(
      join(project, "evidence/p4-cross.json"), "utf8")) as {
        fields: Record<string, string>;
        evidence: Array<{ kind: string }>;
      };
    expect(index.fields.order_id).toBe("ORD-20261219-001");
    expect(index.fields.api_order_id).toBe("ORD-20261219-001");
    expect(index.fields.api_order_status).toBe("待支付");
    expect(index.evidence.map((e) => e.kind)).toContain("api_response");
    expect(index.evidence.map((e) => e.kind)).toContain("screenshot");
  }, 60_000);

  it("data factory setup creates real data and teardown cleans it up", async () => {
    const { project, stateDir } = freshProject();
    const regression = run(
      ["regression", "checkout.with_factory", "--project", project, "--run-id", "p4-factory"],
      stateDir);
    expect(regression.code, regression.out).toBe(0);
    expect(regression.out).toContain("setup fixture test.user@1.0.0: created factory_user_id=USR-");
    expect(regression.out).toContain("teardown fixture test.user: cleanup HTTP 200");
    const userId = /factory_user_id=(USR-\d+)/.exec(regression.out)?.[1];
    expect(userId).toBeTruthy();
    expect(await getStatus(`/api/test/users/${userId}`)).toBe(404);
  }, 60_000);

  it("verify runs scenario setup/teardown fixtures like regression", async () => {
    const { project, stateDir } = freshProject();
    const candidatePath = join(project, "candidates/checkout-submit-order-v2.yaml");
    writeFileSync(candidatePath, readFileSync(candidatePath, "utf8")
      .replace("scenario: checkout.happy_path", "scenario: checkout.with_factory"));
    const verify = run(
      ["verify", "checkout-submit-order-v2", "--project", project, "--run-id", "p4-verify-factory"],
      stateDir);
    expect(verify.code, verify.out).toBe(0);
    expect(verify.out).toContain("setup fixture test.user@1.0.0: created factory_user_id=USR-");
    expect(verify.out).toContain("teardown fixture test.user: cleanup HTTP 200");
    expect(verify.out).toContain("✓ verify PASSED: candidate checkout-submit-order-v2 lifecycle UNVERIFIED -> TESTED");
    const userId = /factory_user_id=(USR-\d+)/.exec(verify.out)?.[1];
    expect(userId).toBeTruthy();
    expect(await getStatus(`/api/test/users/${userId}`)).toBe(404);
  }, 60_000);

  it("verify fails and does not promote when a setup fixture fails", () => {
    const { project, stateDir } = freshProject();
    const candidatePath = join(project, "candidates/checkout-submit-order-v2.yaml");
    writeFileSync(candidatePath, readFileSync(candidatePath, "utf8")
      .replace("scenario: checkout.happy_path", "scenario: checkout.with_factory"));
    const fixturePath = join(project, "fixtures/test.user.yaml");
    writeFileSync(fixturePath, readFileSync(fixturePath, "utf8")
      .replace("path: /api/test/users", "path: /api/test/missing"));
    const verify = run(
      ["verify", "checkout-submit-order-v2", "--project", project, "--run-id", "p4-verify-bad-fixture"],
      stateDir);
    expect(verify.code).toBe(1);
    expect(verify.out).toContain("✗ setup fixture test.user:");
    expect(verify.out).toContain("did not complete (scenario setup fixture failed)");
    expect(verify.out).toContain("✗ verify FAILED: candidate checkout-submit-order-v2 not promoted");
    expect(readFileSync(candidatePath, "utf8"))
      .toContain("lifecycle: UNVERIFIED");
    expect(readFileSync(candidatePath, "utf8"))
      .not.toContain("lifecycle: TESTED");
  }, 60_000);

  it("setup fixture log redacts token-like required fields", () => {
    const { project, stateDir } = freshProject();
    const fixturePath = join(project, "fixtures/test.user.yaml");
    writeFileSync(fixturePath, readFileSync(fixturePath, "utf8")
      .replace("    factory_user_id: $.user_id",
        "    factory_user_id: $.user_id\n    factory_token: $.user_id")
      .replace("required_fields:\n  - factory_user_id",
        "required_fields:\n  - factory_user_id\n  - factory_token"));
    const regression = run(
      ["regression", "checkout.with_factory", "--project", project, "--run-id", "p4-factory-log"],
      stateDir);
    expect(regression.code, regression.out).toBe(0);
    expect(regression.out).toContain("factory_token=[redacted]");
    expect(regression.out).not.toMatch(/factory_token=USR-/);
    const index = JSON.parse(readFileSync(
      join(project, "evidence/p4-factory-log.json"), "utf8")) as {
        fields: Record<string, string>;
      };
    expect(index.fields.factory_token).toBe("[redacted]");
  }, 60_000);

  it("mock check passes on committed store and fails when stale", () => {
    const { project, stateDir } = freshProject();
    const store = join(project, "mocks/payment-status.json");
    const ok = run(["mock", "check", "--store", store], stateDir);
    expect(ok.code, ok.out).toBe(0);
    expect(ok.out).toContain("mock check PASSED");
    const data = JSON.parse(readFileSync(store, "utf8")) as {
      entries: Array<{ request: { path: string } }>;
    };
    const entry = data.entries[0] as { request: { path: string } };
    entry.request.path = "/api/payment/changed";
    writeFileSync(store, JSON.stringify(data));
    const stale = run(["mock", "check", "--store", store], stateDir);
    expect(stale.code).toBe(1);
    expect(stale.out).toContain("STALE");
  }, 60_000);
});
