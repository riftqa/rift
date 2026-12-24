import { describe, expect, it } from "vitest";
import {
  dashboardHtml, escapeHtml, escapeXml, junitXml, markdownReport,
  type ReportRun,
} from "../../packages/reporter/src/index.js";

const evil = `<script>alert("x")</script> & 'quotes'`;
const passedRun: ReportRun = {
  runId: "run-1", scenarioId: "checkout.happy_path", status: "PASSED",
  createdAt: "2026-12-19T00:00:00Z", environment: "local",
  adapter: "web.agent-browser",
  steps: [
    { step_key: "checkout.open_cart", status: "PASSED", durationMs: 250 },
    { step_key: "checkout.submit_order", status: "PASSED", durationMs: 1000 },
  ],
  assertions: [{ id: "order.created", kind: "business_state", status: "PASSED" }],
};
const failedRun: ReportRun = {
  runId: "run-2", scenarioId: "checkout.coupon", status: "FAILED",
  steps: [
    {
      step_key: "checkout.apply_coupon", status: "FAILED", durationMs: 500,
      error: { code: "LOCATOR_NOT_FOUND", message: `no match for ${evil}` },
    },
    { step_key: "checkout.pay", status: "SKIPPED" },
  ],
  assertions: [{
    id: "order.discounted", kind: "business_state", status: "FAILED",
    message: "expected discount, got none",
  }],
};

describe("escaping", () => {
  it("escapeXml/escapeHtml neutralize markup and quotes", () => {
    expect(escapeXml(evil)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &apos;quotes&apos;",
    );
    expect(escapeHtml(evil)).toBe(escapeXml(evil));
    expect(escapeXml(null)).toBe("");
    expect(escapeXml(undefined)).toBe("");
  });
});

describe("junitXml", () => {
  it("counts tests/failures/skipped across runs, steps + assertions", () => {
    const xml = junitXml([passedRun, failedRun]);
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    // 3 cases in run-1 (2 steps + 1 assertion), 3 in run-2.
    expect(xml).toContain('<testsuites name="rift" tests="6" failures="2" errors="0" skipped="1"');
    expect(xml).toContain('<testsuite name="checkout.happy_path" tests="3" failures="0"');
    expect(xml).toContain('<testsuite name="checkout.coupon" tests="3" failures="2" errors="0" skipped="1"');
    expect(xml.match(/<testcase /g)).toHaveLength(6);
    expect(xml.match(/<failure /g)).toHaveLength(2);
    expect(xml).toContain("<skipped/>");
  });

  it("failure carries code as type and message; times come from durationMs", () => {
    const xml = junitXml([failedRun]);
    expect(xml).toContain('type="LOCATOR_NOT_FOUND"');
    expect(xml).toContain('name="checkout.apply_coupon" time="0.5"');
    expect(xml).toContain('name="assertion: order.discounted"');
    expect(xml).toContain("expected discount, got none");
    expect(junitXml([passedRun])).toContain('time="1.25"');
  });

  it("escapes data so injected markup cannot break the XML", () => {
    const xml = junitXml([failedRun], `suite${evil}`);
    expect(xml).not.toContain("<script>");
    expect(xml).toContain("&lt;script&gt;");
    expect(xml).toContain("&quot;x&quot;");
  });

  it("empty-steps run still yields exactly one testcase with run status", () => {
    const xml = junitXml([{ runId: "run-empty", status: "FAILED", steps: [] }]);
    expect(xml.match(/<testcase /g)).toHaveLength(1);
    expect(xml).toContain('tests="1" failures="1"');
    expect(xml).toContain("recorded no steps or assertions");
    const ok = junitXml([{ runId: "run-ok", scenarioId: "s", status: "PASSED" }]);
    expect(ok).toContain('tests="1" failures="0"');
    expect(ok).not.toContain("<failure");
  });

  it("no runs renders an empty testsuites, not a fake pass", () => {
    const xml = junitXml([]);
    expect(xml).toContain('tests="0" failures="0"');
    expect(xml).not.toContain("<testcase");
  });
});

describe("markdownReport", () => {
  const md = markdownReport({
    projectName: "demo-shop",
    runs: [passedRun, failedRun],
    generatedAt: "2026-12-19T01:00:00Z",
    metrics: {
      counts: { scenarios: 2, recipes: 5 },
      knowledgeReuseRate: { value: 0.8, numerator: 4, denominator: 5 },
      ratios: { cacheHitRate: { value: null, numerator: 0, denominator: 0 } },
    },
    health: {
      distribution: { HEALTHY: 3, BROKEN: 1, SUSPECT: 1 },
      broken: ["checkout.apply_coupon.web"],
      suspect: [{ id: "checkout.pay.web", reason: "one stale failure" }],
      aging: [{ id: "checkout.open_cart.web", ageDays: 45 }],
    },
    impact: { changed: ["checkout.apply_coupon.web"], selected: ["checkout.coupon"] },
  });

  it("leads with pass count and has a runs table", () => {
    expect(md).toContain("## RIFT report — demo-shop");
    expect(md.indexOf("**1/2 runs passed**")).toBeLessThan(md.indexOf("### Runs"));
    expect(md).toContain("| run-1 | checkout.happy_path | PASSED | local | web.agent-browser | 2/2 passed | 1/1 passed |");
    expect(md).toContain("| run-2 | checkout.coupon | FAILED |");
  });

  it("metrics ratios render as percent, null as n/a", () => {
    expect(md).toContain("scenarios: 2");
    expect(md).toContain("| knowledgeReuseRate | 80.0% (4/5) |");
    expect(md).toContain("| cacheHitRate | n/a (0/0) |");
  });

  it("health distribution and broken/suspect/aging lists", () => {
    expect(md).toContain("HEALTHY: 3");
    expect(md).toContain("**Broken (1)**");
    expect(md).toContain("- checkout.apply_coupon.web");
    expect(md).toContain("- checkout.pay.web (one stale failure)");
    expect(md).toContain("- checkout.open_cart.web (45d since verified)");
  });

  it("impact changed/selected and zero-LLM footer", () => {
    expect(md).toContain("- Changed: checkout.apply_coupon.web");
    expect(md).toContain("- Selected scenarios (1): checkout.coupon");
    expect(md.trimEnd().endsWith(
      "Regression replay used zero LLM calls (RIFT deterministic replay).",
    )).toBe(true);
  });

  it("omits absent sections and escapes pipes in cells", () => {
    const bare = markdownReport({
      projectName: "p|x", runs: [{ runId: "r|1", status: "PASSED" }],
    });
    expect(bare).toContain("**1/1 runs passed**");
    expect(bare).toContain("r\\|1");
    expect(bare).not.toContain("### Metrics");
    expect(bare).not.toContain("### Knowledge health");
    expect(bare).not.toContain("### Impact");
    expect(markdownReport({ projectName: "p", runs: [] }))
      .toContain("**0/0 runs passed** — no runs recorded.");
  });
});

describe("dashboardHtml", () => {
  const html = dashboardHtml({
    projectName: `demo${evil}`,
    generatedAt: "2026-12-19T01:00:00Z",
    metrics: {
      counts: { scenarios: 2, recipes: 5 },
      ratios: {
        knowledgeReuseRate: { value: 0.8, numerator: 4, denominator: 5 },
        cacheHitRate: { value: null, numerator: 0, denominator: 0 },
      },
    },
    healthDistribution: { HEALTHY: 3, BROKEN: 1 },
    coverage: [
      {
        capabilityId: "checkout.submit_order",
        cells: [
          { platform: "web", status: "covered", recipeId: "checkout.submit_order.web", lifecycle: "STABLE" },
          { platform: "ios", status: "gap" },
        ],
      },
    ],
    failureClusters: [{
      category: "KNOWLEDGE_STALE", count: 3,
      step_key: "checkout.apply_coupon", failure_signature: `sig${evil}`,
    }],
    recentRuns: [passedRun, failedRun],
  });

  it("is a single self-contained page: no scripts, no external assets", () => {
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("<style>");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("http://");
    expect(html).not.toContain("https://");
    expect(html).not.toContain("<link");
    expect(html).not.toContain("src=");
  });

  it("escapes all interpolated data", () => {
    expect(html).not.toContain(evil);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("demo&lt;script&gt;");
  });

  it("renders metrics, health, coverage, clusters, recent runs", () => {
    expect(html).toContain("80.0% (4/5)");
    expect(html).toContain("n/a (0/0)");
    expect(html).toContain("HEALTHY");
    expect(html).toContain("checkout.submit_order.web");
    expect(html).toContain("gap");
    expect(html).toContain("KNOWLEDGE_STALE");
    expect(html).toContain("run-1");
    expect(html).toContain("zero LLM calls");
  });

  it("honest empty states when nothing is recorded", () => {
    const empty = dashboardHtml({
      projectName: "empty",
      metrics: { counts: {}, ratios: {} },
      healthDistribution: {},
      coverage: [],
      failureClusters: [],
      recentRuns: [],
    });
    expect(empty).toContain("No metrics recorded yet.");
    expect(empty).toContain("No health data recorded yet.");
    expect(empty).toContain("No capabilities recorded yet.");
    expect(empty).toContain("No failure clusters recorded.");
    expect(empty).toContain("No runs recorded yet.");
    expect(empty).not.toContain("<script");
  });
});
