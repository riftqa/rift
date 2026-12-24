import { execFileSync } from "node:child_process";
import {
  cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const CLI = "apps/cli/dist/main.js";
const FAKE_DEVICE = resolve("tests/fixtures/fake-agent-device.mjs");
const FAKE_K6 = resolve("tests/fixtures/fake-k6.mjs");
const EXAMPLE = resolve("examples/demo-shop/project");

function freshProject(): { project: string; stateDir: string } {
  const base = mkdtempSync(join(tmpdir(), "rift-phase5-"));
  const project = join(base, "project");
  cpSync(EXAMPLE, project, { recursive: true });
  return { project, stateDir: join(base, "fake-state") };
}
function run(
  args: string[], stateDir: string, extraEnv: Record<string, string> = {},
): { code: number; out: string } {
  const env = {
    ...process.env,
    RIFT_AGENT_DEVICE_BIN: FAKE_DEVICE,
    FAKE_AGENT_DEVICE_STATE_DIR: stateDir,
    RIFT_K6_BIN: FAKE_K6,
    RIFT_SECRET_DEMO_USERNAME: "demo-user",
    RIFT_SECRET_DEMO_PASSWORD: "demo-pass",
    RIFT_SECRET_DEMO_TOKEN: "demo-token-value",
    RIFT_LOCATE_TIMEOUT_MS: "800",
    ...extraEnv,
  };
  try {
    return { code: 0, out: execFileSync("node", [CLI, ...args], { encoding: "utf8", env }) };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, out: `${err.stdout}${err.stderr}` };
  }
}

describe("Phase 5 mobile, performance & cross-platform", () => {
  it("resolve shows cross-platform coverage and gaps", () => {
    const { project, stateDir } = freshProject();
    const resolved = run(
      ["knowledge", "resolve", "checkout.happy_path", "--platform", "ios",
        "--project", project], stateDir);
    expect(resolved.code, resolved.out).toBe(0);
    expect(resolved.out).toContain("cross-platform coverage");
    expect(resolved.out).toContain("identity.login.ios(TESTED)");
    expect(resolved.out).toContain("checkout.submit_order.android(TESTED)");
    expect(resolved.out).toContain("performance=GAP(missing_recipe)");
    const json = run(
      ["knowledge", "resolve", "checkout.happy_path", "--platform", "android",
        "--project", project, "--json"], stateDir);
    expect(json.code, json.out).toBe(0);
    const parsed = JSON.parse(json.out) as {
      coverage: Array<{ capabilityId: string; coveredPlatforms: string[]; gapPlatforms: string[] }>;
    };
    const login = parsed.coverage.find((c) => c.capabilityId === "identity.login");
    expect(login?.coveredPlatforms).toEqual(
      expect.arrayContaining(["web", "ios", "android", "api"]));
    expect(login?.gapPlatforms).toContain("performance");
  }, 60_000);

  it("compiles per-platform plans and a deterministic k6 script; drift check clean", () => {
    const { project, stateDir } = freshProject();
    for (const platform of ["ios", "android"]) {
      const compiled = run(
        ["compile", "checkout.happy_path", "--platform", platform,
          "--project", project], stateDir);
      expect(compiled.code, compiled.out).toBe(0);
      expect(existsSync(join(
        project, `generated/checkout.happy_path.${platform}.plan.json`))).toBe(true);
    }
    const perf = run(
      ["compile", "checkout.performance", "--platform", "performance",
        "--project", project], stateDir);
    expect(perf.code, perf.out).toBe(0);
    const scriptPath = join(project, "generated/checkout.performance.performance.k6.js");
    expect(existsSync(scriptPath)).toBe(true);
    const script = readFileSync(scriptPath, "utf8");
    expect(script).toContain("__ENV.RIFT_SECRET_DEMO_TOKEN");
    expect(script).not.toContain("demo-token-value");
    const check = run(["compile", "--check", "--project", project], stateDir);
    expect(check.code, check.out).toBe(0);
    expect(check.out).toContain("Compile check PASSED");
  }, 60_000);

  it("mobile regression via fake agent-device satisfies the same order.created contract", () => {
    const { project, stateDir } = freshProject();
    for (const [platform, envName] of [["ios", "ios-sim"], ["android", "android-emu"]] as const) {
      const regression = run(
        ["regression", "checkout.happy_path", "--platform", platform,
          "--env", envName, "--project", project, "--run-id", `p5-${platform}`],
        stateDir);
      expect(regression.code, regression.out).toBe(0);
      expect(regression.out).toContain("assertion order.created");
      expect(regression.out).toContain("regression PASSED");
      const index = JSON.parse(readFileSync(
        join(project, `evidence/p5-${platform}.json`), "utf8")) as {
          status: string; fields: Record<string, string>;
          evidence: Array<{ kind: string; sha256: string }>;
        };
      expect(index.status).toBe("PASSED");
      expect(index.fields.order_id).toBeTruthy();
      expect(index.fields.order_status).toBe("待支付");
      expect(index.evidence.some((e) => e.kind === "screenshot" && e.sha256)).toBe(true);
    }
  }, 60_000);

  it("mobile ambiguity negative: unscoped duplicate submit fails, taps neither", () => {
    const { project, stateDir } = freshProject();
    const recipePath = join(project, "recipes/checkout.submit_order.ios.yaml");
    writeFileSync(recipePath, readFileSync(recipePath, "utf8")
      .replace("      container: order-summary\n", ""));
    const regression = run(
      ["regression", "checkout.happy_path", "--platform", "ios",
        "--env", "ios-sim", "--project", project, "--run-id", "p5-ambiguous"],
      stateDir);
    expect(regression.code, regression.out).toBe(1);
    expect(regression.out).toMatch(/ambiguous/i);
    // The fake logs every press; neither submit button may have been tapped.
    const logs = existsSync(stateDir)
      ? readdirSync(stateDir).filter((f) => f.endsWith(".log.jsonl"))
        .map((f) => readFileSync(join(stateDir, f), "utf8")).join("")
      : "";
    expect(logs).not.toContain("提交订单");
  }, 60_000);

  it("performance regression via fake k6 passes thresholds; breach fails", () => {
    const { project, stateDir } = freshProject();
    const ok = run(
      ["regression", "checkout.performance", "--platform", "performance",
        "--project", project, "--run-id", "p5-perf"], stateDir);
    expect(ok.code, ok.out).toBe(0);
    expect(ok.out).toContain("assertion checkout.performance");
    const index = JSON.parse(readFileSync(
      join(project, "evidence/p5-perf.json"), "utf8")) as {
        status: string; fields: Record<string, string>;
      };
    expect(index.status).toBe("PASSED");
    expect(Number(index.fields.perf_p95_ms)).toBeLessThanOrEqual(500);

    const breach = run(
      ["regression", "checkout.performance", "--platform", "performance",
        "--project", project, "--run-id", "p5-perf-breach"],
      stateDir, { FAKE_K6_P95_MS: "900" });
    expect(breach.code, breach.out).toBe(1);
    expect(breach.out).toMatch(/threshold|performance/i);
  }, 60_000);

  it("runner health reports local-only and declared endpoint honestly", () => {
    const { project, stateDir } = freshProject();
    const local = run(["runner", "health", "--project", project], stateDir);
    expect(local.code, local.out).toBe(0);
    expect(local.out).toContain("no remote runner endpoint");
    const remote = run(
      ["runner", "health", "--env", "remote-example", "--project", project],
      stateDir);
    // Nothing listens on 4173 in this test: unreachable is reported, not faked.
    expect(remote.code).toBe(1);
    expect(remote.out).toContain("unreachable");
  }, 60_000);
});
