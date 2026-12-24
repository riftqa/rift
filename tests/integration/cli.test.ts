import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const CLI = "apps/cli/dist/main.js";
function run(
  args: string[], envOverrides: Record<string, string | undefined> = {},
): { code: number; out: string } {
  const env: Record<string, string | undefined> = { ...process.env };
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  try {
    return {
      code: 0,
      out: execFileSync("node", [CLI, ...args], {
        encoding: "utf8",
        env: env as NodeJS.ProcessEnv,
      }),
    };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, out: `${err.stdout}${err.stderr}` };
  }
}
describe("rift CLI init + validate", () => {
  it("init creates a project that validates clean", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "rift-test-")), "proj");
    const init = run(["init", dir, "--name", "demo-project"]);
    expect(init.code).toBe(0);
    expect(readFileSync(join(dir, "rift.yaml"), "utf8")).toContain("demo-project");
    const v = run(["validate", dir]);
    expect(v.code).toBe(0);
    expect(v.out).toContain("Validation PASSED");
  });
  it("init refuses a non-empty directory without --force", () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-test-"));
    writeFileSync(join(dir, "keep.txt"), "x");
    expect(run(["init", dir]).code).not.toBe(0);
  });
  it("validate catches broken cross-reference and duplicate id", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "rift-test-")), "proj");
    run(["init", dir, "--name", "demo"]);
    writeFileSync(join(dir, "scenarios/broken.yaml"),
      "id: broken.scenario\nname: Broken\ncapabilities:\n  - missing.capability\nassertions:\n  - identity.authenticated\n");
    writeFileSync(join(dir, "capabilities/dup.yaml"),
      "id: identity.login\nname: Duplicate\npreconditions: []\npostconditions: []\n");
    const v = run(["validate", dir]);
    expect(v.code).not.toBe(0);
    expect(v.out).toContain('missing capability "missing.capability"');
    expect(v.out).toContain('duplicate capability id "identity.login"');
  });
  it("unknown commands exit 2 without faking", () => {
    const r = run(["does-not-exist"]);
    expect(r.code).toBe(2);
    expect(r.out).toContain('unknown command "does-not-exist"');
  });
  it("explore without scenario fails explicitly (RFC-0002 Step 4)", () => {
    const r = run(["explore"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("missing <scenario>");
  });
});

describe("rift configure (BYOK provider setup)", () => {
  const ENV_NAME = "RIFT_SECRET_STEP5_PROVIDER_KEY";
  const SECRET_VALUE = "configure-test-secret-value";
  function freshProject(): string {
    const dir = join(mkdtempSync(join(tmpdir(), "rift-configure-")), "proj");
    expect(run(["init", dir, "--name", "configure-demo"]).code).toBe(0);
    return dir;
  }
  it("shows redacted status, applies provider config + secret ref, and checks readiness", () => {
    const dir = freshProject();
    const show = run(["configure", "--project", dir]);
    expect(show.code, show.out).toBe(0);
    expect(show.out).toContain("framework.ai.enabled: false");
    expect(show.out).toContain("API key secret ref: (not configured)");
    const checkBefore = run(["configure", "--check", "--project", dir]);
    expect(checkBefore.code).toBe(1);
    expect(checkBefore.out).toContain("Configuration NOT READY");

    const applied = run([
      "configure", "--project", dir, "--enable",
      "--provider", "openai-compatible", "--model", "deepseek-v4.1-flash",
      "--base-url", "https://opencode.ai/inference/go/openai/v1",
      "--api-key-secret", "step5-provider-key",
    ], { [ENV_NAME]: SECRET_VALUE });
    expect(applied.code, applied.out).toBe(0);
    expect(applied.out).toContain("updated");
    expect(applied.out).not.toContain(SECRET_VALUE);
    const yamlText = readFileSync(join(dir, "rift.yaml"), "utf8");
    expect(yamlText).not.toContain(SECRET_VALUE);
    expect(yamlText).toContain("enabled: true");
    expect(yamlText).toContain("model: deepseek-v4.1-flash");
    expect(yamlText).toContain("api_key_secret: step5-provider-key");
    expect(yamlText).toContain("base_url: https://opencode.ai/inference/go/openai/v1");
    expect(yamlText).toContain("step5_provider_key:");
    expect(yamlText).toContain("secret: step5-provider-key");
    expect(run(["validate", dir]).code).toBe(0);

    const ready = run(["configure", "--check", "--project", dir], {
      [ENV_NAME]: SECRET_VALUE,
    });
    expect(ready.code, ready.out).toBe(0);
    expect(ready.out).toContain("Configuration READY");
    expect(ready.out).not.toContain(SECRET_VALUE);
    const missingEnv = run(["configure", "--check", "--project", dir], {
      [ENV_NAME]: undefined,
    });
    expect(missingEnv.code).toBe(1);
    expect(missingEnv.out).toContain("not set");
  }, 30_000);
  it("rejects plaintext key flags/shapes and unsafe base URLs without writing", () => {
    const dir = freshProject();
    const original = readFileSync(join(dir, "rift.yaml"), "utf8");
    const plaintext = "sk-configure-secret-123456";
    const keyFlag = run(["configure", "--project", dir, "--model", "m", "--api-key", plaintext]);
    expect(keyFlag.code).toBe(1);
    expect(keyFlag.out).toContain("plaintext secrets are not accepted");
    expect(keyFlag.out).not.toContain(plaintext);
    const keyShape = run([
      "configure", "--project", dir, "--enable", "--model", "m",
      "--api-key-secret", "sk-proj-lowercase123",
    ]);
    expect(keyShape.code).toBe(1);
    expect(keyShape.out).toContain("looks like a plaintext key");
    expect(keyShape.out).not.toContain("sk-proj-lowercase123");
    const unsafe = run([
      "configure", "--project", dir, "--enable", "--model", "m",
      "--api-key-secret", "provider-key", "--base-url", "http://example.test/v1",
    ]);
    expect(unsafe.code).toBe(1);
    expect(unsafe.out).toContain("HTTPS");
    expect(readFileSync(join(dir, "rift.yaml"), "utf8")).toBe(original);
  }, 30_000);
  it("supports staged updates, explicit credential names, loopback HTTP, and disable", () => {
    const dir = freshProject();
    const staged = run(["configure", "--project", dir, "--model", "m1"]);
    expect(staged.code, staged.out).toBe(0);
    expect(readFileSync(join(dir, "rift.yaml"), "utf8")).toContain("model: m1");
    const incomplete = run(["configure", "--project", dir, "--enable"]);
    expect(incomplete.code).toBe(1);
    expect(incomplete.out).toContain("missing api_key_secret");
    const applied = run([
      "configure", "--project", dir, "--enable", "--provider", "openai",
      "--model", "m2", "--api-key-secret", "provider-key",
      "--credential", "provider_byok", "--base-url", "http://127.0.0.1:4319/v1/",
    ]);
    expect(applied.code, applied.out).toBe(0);
    let yamlText = readFileSync(join(dir, "rift.yaml"), "utf8");
    expect(yamlText).toContain("provider: openai");
    expect(yamlText).toContain("base_url: http://127.0.0.1:4319/v1");
    expect(yamlText).toContain("provider_byok:");
    expect(yamlText).toContain("enabled: true");
    const conflict = run([
      "configure", "--project", dir, "--api-key-secret", "other-ref",
      "--credential", "provider_byok",
    ]);
    expect(conflict.code).toBe(1);
    expect(conflict.out).toContain("already declares a different secret reference");
    const disabled = run([
      "configure", "--project", dir, "--disable", "--no-base-url",
    ]);
    expect(disabled.code, disabled.out).toBe(0);
    yamlText = readFileSync(join(dir, "rift.yaml"), "utf8");
    expect(yamlText).toContain("provider_byok:");
    expect(yamlText).not.toContain("base_url");
    expect(run(["validate", dir]).code).toBe(0);
  }, 30_000);
});
