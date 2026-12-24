import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type {
  ExecutionPlan, LocatorCandidate, PlanStep,
} from "../../packages/contracts/src/index.js";
import { testIdSelector } from "../../packages/contracts/src/index.js";
import { AgentBrowserWebAdapter } from "../../packages/runner-web/src/index.js";
import {
  AgentDeviceMobileAdapter, buildMobileSelector,
} from "../../packages/runner-mobile/src/index.js";

const FAKE_WEB = resolve("tests/fixtures/fake-agent-browser.mjs");
const FAKE_DEVICE = resolve("tests/fixtures/fake-agent-device.mjs");

function step(partial: Partial<PlanStep> & { step_key: string }): PlanStep {
  return {
    index: 0, capabilityId: "identity.login", recipeId: "identity.login.web",
    recipeVersion: "1.0.0", platform: "web", adapter: "web.agent-browser",
    scope: { app: "demo-shop" },
    semantic: { role: "button", purpose: "test" },
    locator_candidates: [], action: { kind: "click" },
    assertions: [{ kind: "step_visible" }], dependsOn: [], ...partial,
  };
}
function plan(steps: PlanStep[], platform: ExecutionPlan["platform"] = "web"): ExecutionPlan {
  return {
    scenarioId: "checkout.happy_path", platform,
    capabilities: ["identity.login"], assertions: ["order.created"],
    steps: steps.map((s, i) => ({ ...s, index: i, dependsOn: i ? [i - 1] : [] })),
    requiredCapabilities: platform === "web"
      ? ["semantic_locator", "screenshot"]
      : ["semantic_locator", "screenshot", "device"],
    provenance: {
      scenario_hash: "sha256:x", recipe_versions: [],
      compiler_version: "0.1.0", adapter_version: "0.1.0",
      environment_profile_hash: "sha256:y", generated_at: "2026-12-19T00:00:00Z",
    },
  };
}
function readLog(dir: string, runId: string): string {
  const path = join(dir, `rift-${runId}.log.jsonl`);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

async function runWeb(
  runId: string, candidates: LocatorCandidate[],
): Promise<{ status: string; log: string; result: Awaited<ReturnType<AgentBrowserWebAdapter["execute"]>> }> {
  const dir = mkdtempSync(join(tmpdir(), "rift-hardening-web-"));
  const adapter = new AgentBrowserWebAdapter({
    binary: FAKE_WEB, locateTimeoutMs: 400,
    env: {
      FAKE_AGENT_BROWSER_STATE_DIR: dir,
      // Same data-testid inside (login-form) and outside, outside first.
      FAKE_AGENT_BROWSER_DUP_TESTID: "1",
      // Legitimate quote/backslash/newline testids inside login-form.
      FAKE_AGENT_BROWSER_ESCAPED_TESTID: "1",
    },
  });
  const ctx = {
    runId, environment: "local", baseUrl: "http://127.0.0.1:4173",
    artifactsDir: join(dir, "artifacts"),
  };
  await adapter.initialize(ctx);
  const result = await adapter.execute(plan([
    step({
      step_key: "identity.open_login", action: { kind: "open", path: "/" },
      semantic: { role: "heading", accessible_name: "登录", purpose: "open" },
      locator_candidates: [{
        strategy: "role_name", role: "heading", name: "登录", exact: true,
      }],
    }),
    step({
      step_key: "identity.dup_submit",
      scope: { app: "demo-shop", page: "login", container: "login-form" },
      semantic: { role: "button", accessible_name: "重复按钮", purpose: "dup" },
      locator_candidates: candidates,
      action: { kind: "click" },
    }),
  ]), ctx);
  await adapter.cleanup(ctx);
  return { status: result.status, log: readLog(dir, runId), result };
}

describe("hardening P0-1: web scoped execution vs fake agent-browser", () => {
  it("scoped test_id clicks only the element inside the container", async () => {
    const { status, log, result } = await runWeb("hardening-testid", [
      { strategy: "test_id", value: "dup-submit" },
    ]);
    expect(status).toBe("PASSED");
    // Unique in scope, duplicated globally — and the inside one was hit.
    expect(result.steps[1]?.locator).toMatchObject({
      strategy: "test_id", matches: 1, globalMatches: 2, container: "login-form",
    });
    expect(log).toContain('"target":"dup-inside"');
    expect(log).not.toContain("dup-outside");
  }, 30_000);

  it("scoped adapter_native CSS selector clicks only inside", async () => {
    const { status, log } = await runWeb("hardening-native-css", [
      { strategy: "adapter_native", value: '[data-testid="dup-submit"]' },
    ]);
    expect(status).toBe("PASSED");
    expect(log).toContain('"target":"dup-inside"');
    expect(log).not.toContain("dup-outside");
  }, 30_000);

  it("adapter_native non-CSS + container errors explicitly, clicks neither", async () => {
    const { status, log, result } = await runWeb("hardening-native-text", [
      { strategy: "adapter_native", value: "text=重复按钮" },
    ]);
    expect(status).toBe("FAILED");
    expect(result.steps[1]?.error?.code).toBe("UNSUPPORTED_SCOPED_LOCATOR");
    expect(result.steps[1]?.error?.message).toContain("cannot honor scope.container");
    expect(log).not.toContain("dup-inside");
    expect(log).not.toContain("dup-outside");
  }, 30_000);

  it("an un-scopable candidate does not mask a later scoped candidate", async () => {
    const { status, log } = await runWeb("hardening-native-fallback", [
      { strategy: "adapter_native", value: "text=重复按钮" },
      { strategy: "test_id", value: "dup-submit" },
    ]);
    expect(status).toBe("PASSED");
    expect(log).toContain('"target":"dup-inside"');
    expect(log).not.toContain("dup-outside");
  }, 30_000);

  it("malicious test_id cannot break scope or click either element", async () => {
    // Backslash-before-quote selector-list injection: under the old
    // quote-only escaping the raw backslash + escaped quote decoded as
    // an escaped backslash followed by the string terminator, so
    // `],[data-testid=dup-submit]/*` became a second selector-list
    // branch matching both dup elements (the comment swallows the
    // template's trailing `"]`). CSSOM escaping keeps the whole
    // payload inside one string, matching nothing.
    const { status, log } = await runWeb("hardening-malicious-testid", [
      { strategy: "test_id", value: 'x\\"],[data-testid=dup-submit]/*' },
    ]);
    expect(status).toBe("FAILED");
    expect(log).not.toContain("dup-inside");
    expect(log).not.toContain("dup-outside");
  }, 30_000);

  it("the payload above really would match the decoys under old escaping", () => {
    // Anti-fake-green control: drive the fake (which now tokenizes CSS
    // strings/escapes/comments/selector lists like a browser) with the
    // selector the OLD quote-only replaceAll implementation produced
    // for the same payload, and with the current CSSOM selector. The
    // old one must match both dup decoys, the new one none — otherwise
    // the integration test above could pass on the vulnerable code.
    const dir = mkdtempSync(join(tmpdir(), "rift-selector-control-"));
    const env = {
      ...process.env,
      FAKE_AGENT_BROWSER_STATE_DIR: dir,
      FAKE_AGENT_BROWSER_DUP_TESTID: "1",
      FAKE_AGENT_BROWSER_ESCAPED_TESTID: "1",
    };
    const count = (selector: string): number => {
      const r = spawnSync(FAKE_WEB,
        ["--session", "control", "get", "count", selector, "--json"],
        { env, encoding: "utf8" });
      expect(r.status).toBe(0);
      return (JSON.parse(r.stdout) as { data: { count: number } }).data.count;
    };
    const payload = 'x\\"],[data-testid=dup-submit]/*';
    const oldSelector = '[data-testid="login-form"] [data-testid="'
      + `${payload.replaceAll('"', '\\"')}"]`;
    expect(count(oldSelector)).toBe(2); // dup-outside + dup-inside
    expect(count(testIdSelector(payload, "login-form"))).toBe(0);
  }, 30_000);

  it("fake CSS parser fails closed on compound and >2-level selectors", () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-selector-strict-"));
    const env = {
      ...process.env,
      FAKE_AGENT_BROWSER_STATE_DIR: dir,
      FAKE_AGENT_BROWSER_DUP_TESTID: "1",
    };
    const count = (selector: string): number => {
      const r = spawnSync(FAKE_WEB,
        ["--session", "strict", "get", "count", selector, "--json"],
        { env, encoding: "utf8" });
      expect(r.status).toBe(0);
      return (JSON.parse(r.stdout) as { data: { count: number } }).data.count;
    };
    // Two terms separated by whitespace are a descendant chain.
    expect(count('[data-testid="login-form"] [data-testid="dup-submit"]')).toBe(1);
    expect(count(
      '[data-testid="login-form"] /* separated */ [data-testid="dup-submit"]',
    )).toBe(1);
    // Adjacent brackets are a compound selector (same element), not a
    // descendant: unsupported and fail-closed (old parser counted it).
    expect(count(
      '[data-testid="login-form"][data-testid="dup-submit"]',
    )).toBe(0);
    // Three-level chains are unsupported rather than silently dropping
    // the first term and matching the last two (old parser did).
    expect(count(
      '[data-testid="outer"] [data-testid="login-form"] [data-testid="dup-submit"]',
    )).toBe(0);
  }, 30_000);

  it.each([
    ['weird"id', "escaped-quote"],
    ["weird\\id", "escaped-backslash"],
    ["a\nb", "escaped-newline"],
  ])("legitimate escaped test_id %j clicks its exact element", async (value, target) => {
    // Positive cases: real elements whose testids contain a quote, a
    // backslash, a newline. The fake decodes CSS escapes like a
    // browser, so these pass only if the adapter's escaping is exact —
    // under-escape or over-escape and the count is 0.
    const { status, log } = await runWeb(`hardening-escaped-${target}`, [
      { strategy: "test_id", value },
    ]);
    expect(status).toBe("PASSED");
    expect(log).toContain(`"target":"${target}"`);
    expect(log).not.toContain("dup-outside");
  }, 30_000);
});

describe("hardening P0-1: mobile scoped execution vs fake agent-device", () => {
  it("scoped adapter_native acts on the scoped snapshot @ref only", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-hardening-mobile-"));
    const adapter = new AgentDeviceMobileAdapter({
      binary: FAKE_DEVICE, locateTimeoutMs: 600, platform: "ios",
      env: { FAKE_AGENT_DEVICE_STATE_DIR: dir },
    });
    const ctx = {
      runId: "hardening-mobile", environment: "ios-sim",
      platform: "ios" as const, artifactsDir: join(dir, "artifacts"),
    };
    const mobile = (partial: Partial<PlanStep> & { step_key: string }): PlanStep =>
      step({ platform: "ios", adapter: "mobile.agent-device", ...partial });
    await adapter.initialize(ctx);
    const result = await adapter.execute(plan([
      mobile({
        step_key: "identity.open_app", action: { kind: "open", app: "demo-shop" },
        semantic: { role: "heading", accessible_name: "登录", purpose: "open" },
        locator_candidates: [{
          strategy: "role_name", role: "heading", name: "登录", exact: true,
        }],
      }),
      mobile({
        step_key: "identity.fill_username",
        scope: { app: "demo-shop", container: "login-form" },
        semantic: { role: "textbox", accessible_name: "用户名", purpose: "fill" },
        locator_candidates: [{ strategy: "test_id", value: "username" }],
        action: { kind: "fill", value: "demo-user" },
      }),
      mobile({
        step_key: "identity.fill_password",
        scope: { app: "demo-shop", container: "login-form" },
        semantic: { role: "textbox", accessible_name: "密码", purpose: "fill" },
        locator_candidates: [{ strategy: "test_id", value: "password" }],
        action: { kind: "fill", value: "demo-pass" },
      }),
      mobile({
        step_key: "identity.submit_login",
        scope: { app: "demo-shop", container: "login-form" },
        semantic: { role: "button", accessible_name: "登录", purpose: "submit" },
        locator_candidates: [{ strategy: "test_id", value: "login-submit" }],
        action: { kind: "click" },
      }),
      mobile({
        step_key: "cart.add_apple",
        scope: { app: "demo-shop", container: "product-apple" },
        semantic: { role: "button", accessible_name: "加入购物车", purpose: "add" },
        locator_candidates: [{ strategy: "test_id", value: "add-apple" }],
        action: { kind: "click" },
      }),
      mobile({
        step_key: "cart.go_checkout",
        semantic: { role: "button", accessible_name: "去结算", purpose: "checkout" },
        locator_candidates: [{ strategy: "test_id", value: "go-checkout" }],
        action: { kind: "click" },
      }),
      // Two 提交订单 buttons globally; unique in order-summary. The bare
      // adapter_native selector matches both, so the adapter must press
      // the scoped snapshot @ref, never the ambiguous selector.
      mobile({
        step_key: "checkout.submit_order",
        scope: { app: "demo-shop", page: "checkout", container: "order-summary" },
        semantic: { role: "button", accessible_name: "提交订单", purpose: "submit" },
        locator_candidates: [{
          strategy: "adapter_native", value: 'role=button label="提交订单"',
        }],
        action: { kind: "click" },
      }),
    ], "ios"), ctx);
    await adapter.cleanup(ctx);
    expect(result.status).toBe("PASSED");
    const submit = result.steps.find((s) => s.step_key === "checkout.submit_order");
    expect(submit?.locator).toMatchObject({
      strategy: "adapter_native", matches: 1, globalMatches: 2,
      container: "order-summary",
    });
    const log = readLog(dir, "hardening-mobile");
    const presses = log.trim().split("\n").filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((e) => e.cmd === "press");
    const submitPress = presses.find((e) => e.target === "checkout-submit");
    expect(submitPress).toBeTruthy();
    expect(String(submitPress?.selector)).toMatch(/^@/);
    expect(submitPress?.matches).toBe(1);
    expect(log).not.toContain("footer-submit");
    expect(presses.some((e) => e.ambiguous === true)).toBe(false);
  }, 30_000);

  it("escaped labels extract/press the original, never the decoy", async () => {
    // Decoy fixture: label "a\nb" beside decoy "anb", control-char
    // label beside its literal \xHH spelling, quote-injection label
    // naming login-submit. Extract always goes through the built
    // selector (get text), so a CLI/fake that mis-decodes \n or \xHH
    // would return decoy text here; press is also driven directly
    // through the fake CLI with the built selector.
    const dir = mkdtempSync(join(tmpdir(), "rift-hardening-mobile-esc-"));
    const adapter = new AgentDeviceMobileAdapter({
      binary: FAKE_DEVICE, locateTimeoutMs: 600, platform: "ios",
      env: {
        FAKE_AGENT_DEVICE_STATE_DIR: dir,
        FAKE_AGENT_DEVICE_ESCAPED_LABEL: "1",
      },
    });
    const ctx = {
      runId: "hardening-mobile-esc", environment: "ios-sim",
      platform: "ios" as const, artifactsDir: join(dir, "artifacts"),
    };
    const mobile = (partial: Partial<PlanStep> & { step_key: string }): PlanStep =>
      step({ platform: "ios", adapter: "mobile.agent-device", ...partial });
    const probe = (
      stepKey: string, name: string, field: string,
    ): PlanStep => mobile({
      step_key: stepKey,
      scope: { app: "demo-shop", container: "login-form" },
      semantic: { role: "button", accessible_name: name, purpose: "probe" },
      locator_candidates: [{
        strategy: "role_name", role: "button", name, exact: true,
      }],
      action: {
        kind: "click",
        extract: {
          [field]: { strategy: "role_name", role: "button", name, exact: true },
        },
      },
    });
    await adapter.initialize(ctx);
    const result = await adapter.execute(plan([
      mobile({
        step_key: "identity.open_app", action: { kind: "open", app: "demo-shop" },
        semantic: { role: "heading", accessible_name: "登录", purpose: "open" },
        locator_candidates: [{
          strategy: "role_name", role: "heading", name: "登录", exact: true,
        }],
      }),
      probe("escape.newline", "a\nb", "newline_text"),
      probe("escape.ctrl", "ctrl\u000b\u001fend", "ctrl_text"),
      probe("escape.quote", 'x" id="login-submit', "quote_text"),
    ], "ios"), ctx);
    await adapter.cleanup(ctx);
    expect(result.status).toBe("PASSED");
    expect(result.fields).toMatchObject({
      newline_text: "original-text",
      ctrl_text: "ctrl-text",
      quote_text: "quote-text",
    });
    const log = readLog(dir, "hardening-mobile-esc");
    expect(log).toContain('"target":"escape-original"');
    expect(log).toContain('"target":"escape-ctrl"');
    expect(log).toContain('"target":"escape-quote"');
    expect(log).not.toContain("escape-decoy");
    expect(log).not.toContain("escape-ctrl-decoy");
    expect(log).not.toContain('"target":"login-submit"');

    // Direct selector press through the fake CLI (the adapter presses
    // @refs; this proves the built selector itself resolves to the
    // original element under the fixture's escape decoding).
    const env = {
      ...process.env,
      FAKE_AGENT_DEVICE_STATE_DIR: dir,
      FAKE_AGENT_DEVICE_ESCAPED_LABEL: "1",
    };
    const open = spawnSync(FAKE_DEVICE,
      ["open", "demo-shop", "--session", "direct", "--json"],
      { env, encoding: "utf8" });
    expect(open.status).toBe(0);
    const selector = buildMobileSelector({
      strategy: "role_name", role: "button", name: "a\nb",
    });
    const press = spawnSync(FAKE_DEVICE,
      ["press", selector, "--session", "direct", "--json"],
      { env, encoding: "utf8" });
    expect(press.status).toBe(0);
    expect(JSON.parse(press.stdout).data.pressed).toBe("escape-original");
  }, 30_000);
});
