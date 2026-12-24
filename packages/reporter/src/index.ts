/**
 * @rift/reporter — Phase 6 (RFC §16): human- and CI-readable reporting.
 *
 * Pure functions only: no I/O, no dependencies, no LLM calls. Callers
 * (CLI) read evidence/metrics/health and pass plain data in; these
 * functions render JUnit XML for CI, a Markdown PR summary, and a
 * single self-contained HTML dashboard (inline CSS, no scripts, no
 * external assets). All interpolated data is escaped for its format.
 * Absent data renders as an honest empty state / "n/a", never as a
 * fabricated pass or zero ratio.
 */

export const PHASE_REPORTER = "Phase 6" as const;

// ---------------------------------------------------------------- types

export interface ReportStep {
  step_key: string;
  status: string;
  durationMs?: number;
  error?: { code?: string; message: string };
}

export interface ReportAssertion {
  id: string;
  kind?: string;
  status: string;
  message?: string;
}

export interface ReportRun {
  runId: string;
  scenarioId?: string;
  status: string;
  createdAt?: string;
  environment?: string;
  adapter?: string;
  steps?: ReportStep[];
  assertions?: ReportAssertion[];
}

/** Same shape as @rift/knowledge Ratio; value is null when denominator is 0. */
export interface RatioLike {
  value: number | null;
  numerator: number;
  denominator: number;
}

export interface ReportMetrics {
  counts?: Record<string, number>;
  ratios?: Record<string, RatioLike>;
  // Knowledge Metrics carries ratios as top-level fields; accepted as-is.
  knowledgeReuseRate?: RatioLike;
  explorationRatio?: RatioLike;
  cacheHitRate?: RatioLike;
  knowledgeCoverage?: RatioLike;
  verificationSuccessRate?: RatioLike;
}

export type HealthListItem =
  | string
  | {
      id: string;
      detail?: string;
      reason?: string;
      ageDays?: number;
      lastVerifiedAt?: string;
    };

export interface ReportHealth {
  distribution?: Record<string, number>;
  broken?: HealthListItem[];
  suspect?: HealthListItem[];
  aging?: HealthListItem[];
}

export interface ReportImpact {
  changed?: string[];
  selected?: string[];
  // ImpactResult-shaped fallback: id is what changed, scenarios selected.
  id?: string;
  scenarios?: string[];
}

export interface MarkdownReportInput {
  projectName: string;
  runs: ReportRun[];
  metrics?: ReportMetrics;
  health?: ReportHealth;
  impact?: ReportImpact;
  generatedAt?: string;
}

export interface CoverageCell {
  platform: string;
  status: string;
  recipeId?: string;
  lifecycle?: string;
}

export interface CoverageRow {
  capabilityId: string;
  cells: CoverageCell[];
}

export interface FailureClusterLike {
  category: string;
  count: number;
  step_key?: string;
  failure_signature: string;
}

export interface DashboardInput {
  projectName: string;
  generatedAt?: string;
  metrics: {
    counts: Record<string, number>;
    ratios: Record<string, RatioLike>;
  };
  healthDistribution: Record<string, number>;
  coverage: CoverageRow[];
  failureClusters: FailureClusterLike[];
  recentRuns: ReportRun[];
}

// -------------------------------------------------------------- escaping

const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

/** Escape a value for XML text or attribute content. */
export function escapeXml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) => XML_ESCAPES[c] as string);
}

/** Escape a value for HTML text or attribute content. */
export function escapeHtml(value: unknown): string {
  return escapeXml(value);
}

/** Escape a value for a Markdown table cell (pipes and newlines). */
function mdCell(value: unknown): string {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ");
}

// --------------------------------------------------------------- helpers

function isPassed(status: string): boolean {
  return status.toUpperCase() === "PASSED";
}
function isSkipped(status: string): boolean {
  return status.toUpperCase() === "SKIPPED";
}

/** Seconds with up to millisecond precision, no trailing zeros. */
function seconds(durationMs: number | undefined): string {
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) {
    return "0";
  }
  return String(Math.round(durationMs) / 1000);
}

function formatRatio(ratio: RatioLike): string {
  const fraction = `${ratio.numerator}/${ratio.denominator}`;
  if (ratio.value === null || !Number.isFinite(ratio.value)) {
    return `n/a (${fraction})`;
  }
  return `${(ratio.value * 100).toFixed(1)}% (${fraction})`;
}

const KNOWN_RATIO_KEYS = [
  "knowledgeReuseRate",
  "explorationRatio",
  "cacheHitRate",
  "knowledgeCoverage",
  "verificationSuccessRate",
] as const;

function collectRatios(metrics: ReportMetrics): Array<[string, RatioLike]> {
  const out = new Map<string, RatioLike>();
  for (const key of KNOWN_RATIO_KEYS) {
    const ratio = metrics[key];
    if (ratio) out.set(key, ratio);
  }
  for (const [key, ratio] of Object.entries(metrics.ratios ?? {})) {
    out.set(key, ratio);
  }
  return [...out.entries()];
}

// ----------------------------------------------------------------- JUnit

interface JUnitCase {
  classname: string;
  name: string;
  status: string;
  durationMs?: number;
  failureMessage?: string;
  failureType?: string;
}

function runCases(run: ReportRun, suiteName: string): JUnitCase[] {
  const classname = run.scenarioId ?? suiteName;
  const cases: JUnitCase[] = [];
  for (const step of run.steps ?? []) {
    cases.push({
      classname,
      name: step.step_key,
      status: step.status,
      durationMs: step.durationMs,
      failureMessage: step.error
        ? step.error.code
          ? `${step.error.code}: ${step.error.message}`
          : step.error.message
        : undefined,
      failureType: step.error?.code,
    });
  }
  for (const assertion of run.assertions ?? []) {
    cases.push({
      classname,
      name: `assertion: ${assertion.id}`,
      status: assertion.status,
      failureMessage: assertion.message,
      failureType: assertion.kind,
    });
  }
  if (cases.length === 0) {
    // An empty run must still be visible to CI as one testcase carrying
    // the run's own status — never silently dropped, never faked green.
    cases.push({
      classname,
      name: run.scenarioId ?? run.runId,
      status: run.status,
      failureMessage: isPassed(run.status)
        ? undefined
        : `run ${run.runId} finished with status ${run.status} and recorded no steps or assertions`,
    });
  }
  return cases;
}

/**
 * JUnit XML: one <testsuite> per run, one <testcase> per step and per
 * assertion. Non-PASSED cases get a <failure> (SKIPPED gets <skipped/>).
 */
export function junitXml(runs: ReportRun[], suiteName = "rift"): string {
  let totalTests = 0;
  let totalFailures = 0;
  let totalSkipped = 0;
  let totalMs = 0;
  const suites: string[] = [];

  for (const run of runs) {
    const cases = runCases(run, suiteName);
    const failures = cases.filter((c) => !isPassed(c.status) && !isSkipped(c.status));
    const skipped = cases.filter((c) => isSkipped(c.status));
    const suiteMs = cases.reduce((sum, c) => sum + (c.durationMs ?? 0), 0);
    totalTests += cases.length;
    totalFailures += failures.length;
    totalSkipped += skipped.length;
    totalMs += suiteMs;

    const caseXml = cases.map((c) => {
      const attrs =
        `classname="${escapeXml(c.classname)}" name="${escapeXml(c.name)}"` +
        ` time="${seconds(c.durationMs)}"`;
      if (isPassed(c.status)) return `    <testcase ${attrs}/>`;
      if (isSkipped(c.status)) {
        return `    <testcase ${attrs}>\n      <skipped/>\n    </testcase>`;
      }
      const message = c.failureMessage ?? `status ${c.status}`;
      const type = c.failureType ?? c.status;
      return (
        `    <testcase ${attrs}>\n` +
        `      <failure message="${escapeXml(message)}" type="${escapeXml(type)}">` +
        `${escapeXml(message)}</failure>\n    </testcase>`
      );
    });

    const timestamp = run.createdAt
      ? ` timestamp="${escapeXml(run.createdAt)}"`
      : "";
    suites.push(
      `  <testsuite name="${escapeXml(run.scenarioId ?? suiteName)}"` +
        ` tests="${cases.length}" failures="${failures.length}" errors="0"` +
        ` skipped="${skipped.length}" time="${seconds(suiteMs)}"${timestamp}>\n` +
        `${caseXml.join("\n")}\n  </testsuite>`,
    );
  }

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<testsuites name="${escapeXml(suiteName)}" tests="${totalTests}"` +
    ` failures="${totalFailures}" errors="0" skipped="${totalSkipped}"` +
    ` time="${seconds(totalMs)}">\n` +
    (suites.length > 0 ? `${suites.join("\n")}\n` : "") +
    `</testsuites>\n`
  );
}

// -------------------------------------------------------------- Markdown

function healthItemText(item: HealthListItem): string {
  if (typeof item === "string") return item;
  const notes: string[] = [];
  if (item.detail) notes.push(item.detail);
  if (item.reason) notes.push(item.reason);
  if (item.ageDays !== undefined) notes.push(`${item.ageDays}d since verified`);
  if (item.lastVerifiedAt) notes.push(`last verified ${item.lastVerifiedAt}`);
  return notes.length > 0 ? `${item.id} (${notes.join("; ")})` : item.id;
}

/** Markdown PR summary. Pass count leads; sections only when data exists. */
export function markdownReport(input: MarkdownReportInput): string {
  const { projectName, runs, metrics, health, impact, generatedAt } = input;
  const passed = runs.filter((r) => isPassed(r.status)).length;
  const lines: string[] = [];

  lines.push(`## RIFT report — ${mdCell(projectName)}`, "");
  if (runs.length === 0) {
    lines.push("**0/0 runs passed** — no runs recorded.", "");
  } else {
    lines.push(`**${passed}/${runs.length} runs passed**`, "");
  }
  if (generatedAt) lines.push(`Generated: ${mdCell(generatedAt)}`, "");

  if (runs.length > 0) {
    lines.push(
      "### Runs",
      "",
      "| Run | Scenario | Status | Environment | Adapter | Steps | Assertions |",
      "| --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const run of runs) {
      const steps = run.steps ?? [];
      const assertions = run.assertions ?? [];
      const stepSummary =
        steps.length === 0
          ? "—"
          : `${steps.filter((s) => isPassed(s.status)).length}/${steps.length} passed`;
      const assertionSummary =
        assertions.length === 0
          ? "—"
          : `${assertions.filter((a) => isPassed(a.status)).length}/${assertions.length} passed`;
      lines.push(
        `| ${mdCell(run.runId)} | ${mdCell(run.scenarioId ?? "—")} | ${mdCell(run.status)}` +
          ` | ${mdCell(run.environment ?? "—")} | ${mdCell(run.adapter ?? "—")}` +
          ` | ${stepSummary} | ${assertionSummary} |`,
      );
    }
    lines.push("");
  }

  if (metrics) {
    const ratios = collectRatios(metrics);
    const counts = Object.entries(metrics.counts ?? {});
    if (ratios.length > 0 || counts.length > 0) {
      lines.push("### Metrics", "");
      if (counts.length > 0) {
        lines.push(
          counts.map(([k, v]) => `${mdCell(k)}: ${v}`).join(" · "),
          "",
        );
      }
      if (ratios.length > 0) {
        lines.push("| Metric | Value |", "| --- | --- |");
        for (const [key, ratio] of ratios) {
          lines.push(`| ${mdCell(key)} | ${formatRatio(ratio)} |`);
        }
        lines.push("");
      }
    }
  }

  if (health) {
    const distribution = Object.entries(health.distribution ?? {});
    const lists: Array<[string, HealthListItem[]]> = [
      ["Broken", health.broken ?? []],
      ["Suspect", health.suspect ?? []],
      ["Aging", health.aging ?? []],
    ];
    if (distribution.length > 0 || lists.some(([, items]) => items.length > 0)) {
      lines.push("### Knowledge health", "");
      if (distribution.length > 0) {
        lines.push(
          distribution.map(([k, v]) => `${mdCell(k)}: ${v}`).join(" · "),
          "",
        );
      }
      for (const [label, items] of lists) {
        if (items.length === 0) continue;
        lines.push(`**${label} (${items.length})**`, "");
        for (const item of items) lines.push(`- ${mdCell(healthItemText(item))}`);
        lines.push("");
      }
    }
  }

  if (impact) {
    const changed = impact.changed ?? (impact.id ? [impact.id] : []);
    const selected = impact.selected ?? impact.scenarios ?? [];
    if (changed.length > 0 || selected.length > 0) {
      lines.push("### Impact", "");
      lines.push(
        `- Changed: ${changed.length > 0 ? changed.map(mdCell).join(", ") : "—"}`,
        `- Selected scenarios (${selected.length}): ` +
          (selected.length > 0 ? selected.map(mdCell).join(", ") : "—"),
        "",
      );
    }
  }

  lines.push("---", "Regression replay used zero LLM calls (RIFT deterministic replay).");
  return `${lines.join("\n")}\n`;
}

// ------------------------------------------------------------- Dashboard

const DASHBOARD_CSS = [
  "body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;margin:2rem auto;max-width:64rem;padding:0 1rem;color:#1a1a1a;background:#fff}",
  "h1{font-size:1.5rem;margin-bottom:.25rem}h2{font-size:1.1rem;margin-top:2rem;border-bottom:1px solid #ddd;padding-bottom:.3rem}",
  ".meta{color:#666;margin-top:0}.empty{color:#666;font-style:italic}",
  "table{border-collapse:collapse;width:100%;margin:.5rem 0}",
  "th,td{border:1px solid #ddd;padding:.35rem .6rem;text-align:left;font-size:.9rem;vertical-align:top}",
  "th{background:#f5f5f5}.cards{display:flex;flex-wrap:wrap;gap:.75rem}",
  ".card{border:1px solid #ddd;border-radius:.5rem;padding:.75rem 1rem;min-width:8rem}",
  ".card .value{font-size:1.4rem;font-weight:600}.card .label{color:#666;font-size:.8rem}",
  ".ok{color:#137333}.bad{color:#b3261e}.warn{color:#b06000}.muted{color:#666}",
  "code{font-family:ui-monospace,monospace;font-size:.85em;word-break:break-all}",
  "footer{margin-top:2.5rem;color:#666;font-size:.85rem;border-top:1px solid #ddd;padding-top:.75rem}",
].join("\n");

function statusClass(status: string): string {
  const s = status.toUpperCase();
  if (s === "PASSED" || s === "COVERED" || s === "HEALTHY" || s === "STABLE") return "ok";
  if (s === "FAILED" || s === "ERROR" || s === "BROKEN" || s === "GAP") return "bad";
  if (s === "SKIPPED" || s === "SUSPECT" || s === "AGING") return "warn";
  return "muted";
}

function emptyState(text: string): string {
  return `<p class="empty">${escapeHtml(text)}</p>`;
}

/**
 * Single self-contained HTML dashboard: inline CSS only, no scripts,
 * no external assets. Every interpolated value is HTML-escaped.
 */
export function dashboardHtml(input: DashboardInput): string {
  const { projectName, generatedAt, metrics, healthDistribution } = input;
  const { coverage, failureClusters, recentRuns } = input;
  const e = escapeHtml;
  const sections: string[] = [];

  // Metrics
  const counts = Object.entries(metrics.counts ?? {});
  const ratios = Object.entries(metrics.ratios ?? {});
  let metricsHtml = "<h2>Metrics</h2>\n";
  if (counts.length === 0 && ratios.length === 0) {
    metricsHtml += emptyState("No metrics recorded yet.");
  } else {
    if (counts.length > 0) {
      metricsHtml +=
        `<div class="cards">` +
        counts
          .map(
            ([k, v]) =>
              `<div class="card"><div class="value">${e(v)}</div>` +
              `<div class="label">${e(k)}</div></div>`,
          )
          .join("") +
        `</div>\n`;
    }
    if (ratios.length > 0) {
      metricsHtml +=
        `<table><thead><tr><th>Metric</th><th>Value</th></tr></thead><tbody>` +
        ratios
          .map(
            ([k, r]) =>
              `<tr><td>${e(k)}</td><td>${e(formatRatio(r))}</td></tr>`,
          )
          .join("") +
        `</tbody></table>\n`;
    }
  }
  sections.push(metricsHtml);

  // Health distribution
  const health = Object.entries(healthDistribution ?? {});
  sections.push(
    "<h2>Knowledge health</h2>\n" +
      (health.length === 0
        ? emptyState("No health data recorded yet.")
        : `<table><thead><tr><th>Health</th><th>Recipes</th></tr></thead><tbody>` +
          health
            .map(
              ([k, v]) =>
                `<tr><td class="${statusClass(k)}">${e(k)}</td><td>${e(v)}</td></tr>`,
            )
            .join("") +
          `</tbody></table>\n`),
  );

  // Platform coverage
  let coverageHtml = "<h2>Platform coverage</h2>\n";
  if (coverage.length === 0) {
    coverageHtml += emptyState("No capabilities recorded yet.");
  } else {
    coverageHtml +=
      `<table><thead><tr><th>Capability</th><th>Platform</th><th>Status</th>` +
      `<th>Recipe</th><th>Lifecycle</th></tr></thead><tbody>`;
    for (const row of coverage) {
      if (row.cells.length === 0) {
        coverageHtml +=
          `<tr><td>${e(row.capabilityId)}</td><td class="muted">—</td>` +
          `<td class="muted">no platforms</td><td>—</td><td>—</td></tr>`;
        continue;
      }
      for (const cell of row.cells) {
        coverageHtml +=
          `<tr><td>${e(row.capabilityId)}</td><td>${e(cell.platform)}</td>` +
          `<td class="${statusClass(cell.status)}">${e(cell.status)}</td>` +
          `<td>${cell.recipeId ? `<code>${e(cell.recipeId)}</code>` : "—"}</td>` +
          `<td>${e(cell.lifecycle ?? "—")}</td></tr>`;
      }
    }
    coverageHtml += `</tbody></table>\n`;
  }
  sections.push(coverageHtml);

  // Failure clusters
  sections.push(
    "<h2>Failure clusters</h2>\n" +
      (failureClusters.length === 0
        ? emptyState("No failure clusters recorded.")
        : `<table><thead><tr><th>Category</th><th>Count</th><th>Step</th>` +
          `<th>Failure signature</th></tr></thead><tbody>` +
          failureClusters
            .map(
              (c) =>
                `<tr><td>${e(c.category)}</td><td>${e(c.count)}</td>` +
                `<td>${c.step_key ? `<code>${e(c.step_key)}</code>` : "—"}</td>` +
                `<td><code>${e(c.failure_signature)}</code></td></tr>`,
            )
            .join("") +
          `</tbody></table>\n`),
  );

  // Recent runs
  sections.push(
    "<h2>Recent runs</h2>\n" +
      (recentRuns.length === 0
        ? emptyState("No runs recorded yet.")
        : `<table><thead><tr><th>Run</th><th>Scenario</th><th>Status</th>` +
          `<th>Created</th><th>Environment</th><th>Adapter</th></tr></thead><tbody>` +
          recentRuns
            .map(
              (r) =>
                `<tr><td><code>${e(r.runId)}</code></td>` +
                `<td>${e(r.scenarioId ?? "—")}</td>` +
                `<td class="${statusClass(r.status)}">${e(r.status)}</td>` +
                `<td>${e(r.createdAt ?? "—")}</td>` +
                `<td>${e(r.environment ?? "—")}</td>` +
                `<td>${e(r.adapter ?? "—")}</td></tr>`,
            )
            .join("") +
          `</tbody></table>\n`),
  );

  return (
    `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<title>RIFT dashboard — ${e(projectName)}</title>\n` +
    `<style>\n${DASHBOARD_CSS}\n</style>\n</head>\n<body>\n` +
    `<h1>RIFT dashboard — ${e(projectName)}</h1>\n` +
    (generatedAt ? `<p class="meta">Generated: ${e(generatedAt)}</p>\n` : "") +
    `${sections.join("\n")}` +
    `<footer>Regression replay used zero LLM calls (RIFT deterministic replay).</footer>\n` +
    `</body>\n</html>\n`
  );
}
