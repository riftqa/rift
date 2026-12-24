import type { AssertionContract } from "@rift/contracts";
export type { AssertionContract };

/** RFC §7.3: these alone cannot prove business success. */
export const WEAK_ASSERTION_KINDS = [
  "element_present", "element_visible", "element_clickable", "no_error", "url_changed",
  "visible", "url_contains", "step_visible",
] as const;
/**
 * Hardening P0-2 (G6 whitelist): only these kinds count as strong proof.
 * Anything else — weak kinds AND kinds the engine does not know (e.g. a
 * typo, or `metric_threshold`, which is in the schema enum but has no
 * evaluator) — is NOT strong. The previous blacklist let an unknown kind
 * satisfy G6 simply by not being on the weak list.
 */
export const STRONG_ASSERTION_KINDS = [
  "business_state", "api_state", "data_state",
  "text_equals", "text_contains",
  "performance", "performance_threshold",
] as const;
export function isWeakAssertion(kind: string): boolean {
  return (WEAK_ASSERTION_KINDS as readonly string[]).includes(kind);
}
export function isStrongAssertion(kind: string): boolean {
  return (STRONG_ASSERTION_KINDS as readonly string[]).includes(kind);
}
/**
 * G6 helper: ok only when at least one contract is a strong kind.
 * `weakOnly`/`weakIds` keep their previous meaning for compatibility;
 * `strongIds`/`unknownIds` report the whitelist classification (unknown =
 * neither strong nor weak, never counts toward ok).
 */
export function checkAssertionStrength(
  contracts: Pick<AssertionContract, "id" | "kind">[],
): {
  ok: boolean; weakOnly: boolean; weakIds: string[];
  strongIds: string[]; unknownIds: string[];
} {
  const weakIds = contracts.filter((c) => isWeakAssertion(c.kind)).map((c) => c.id);
  const strongIds = contracts.filter((c) => isStrongAssertion(c.kind)).map((c) => c.id);
  const unknownIds = contracts
    .filter((c) => !isWeakAssertion(c.kind) && !isStrongAssertion(c.kind))
    .map((c) => c.id);
  const weakOnly = contracts.length > 0 && weakIds.length === contracts.length;
  return { ok: strongIds.length > 0, weakOnly, weakIds, strongIds, unknownIds };
}

/** What the runner observed; the engine judges it against contracts (§7.2). */
export interface AssertionContext {
  url?: string;
  /** Evidence fields extracted during execution, e.g. order_id/order_status. */
  fields?: Record<string, string>;
  /** Named visibility observations, e.g. { "order-summary": true }. */
  visible?: Record<string, boolean>;
  texts?: Record<string, string>;
}
export interface AssertionResult {
  id: string; kind: string; status: "PASSED" | "FAILED";
  message: string; missingEvidence: string[];
}

function asRecord(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null ? v as Record<string, unknown> : {};
}
function fail(contract: AssertionContract, message: string, missing: string[] = []): AssertionResult {
  return { id: contract.id, kind: contract.kind, status: "FAILED", message, missingEvidence: missing };
}
function pass(contract: AssertionContract, message: string): AssertionResult {
  return { id: contract.id, kind: contract.kind, status: "PASSED", message, missingEvidence: [] };
}

/**
 * Evaluate one contract. Missing required evidence always fails (RFC §7.4) —
 * a business result that cannot be evidenced is not a pass.
 */
export function evaluateAssertion(
  contract: AssertionContract, ctx: AssertionContext,
): AssertionResult {
  const fields = ctx.fields ?? {};
  const missing = (contract.evidence?.required ?? [])
    .filter((name) => fields[name] === undefined || fields[name] === "");
  if (missing.length > 0) {
    return fail(contract, `missing required evidence: ${missing.join(", ")}`, missing);
  }
  const expected = asRecord(contract.expected);
  switch (contract.kind) {
    case "business_state": case "api_state": case "data_state": {
      // Hardening P0-2: an empty contract can never pass. At least one of
      // expected.fields, expected.entity+state, or evidence.required must
      // declare what would count as proof; otherwise there is nothing to
      // evidence and "passed" would be vacuous.
      const expectedFields = asRecord(expected.fields);
      const entity = typeof expected.entity === "string" && expected.entity !== ""
        ? expected.entity : undefined;
      const state = typeof expected.state === "string" && expected.state !== ""
        ? expected.state : undefined;
      const requiredEvidence = contract.evidence?.required ?? [];
      if (Object.keys(expectedFields).length === 0 && !(entity && state)
        && requiredEvidence.length === 0) {
        return fail(contract,
          `${contract.kind} contract declares no expected.fields, no `
          + "expected.entity+state and no required evidence; an empty "
          + "contract cannot pass");
      }
      // Declared entity+state is a claim about `<entity>_status` evidence:
      // it must be present, non-empty and equal to the state — even when
      // expected.fields is also present (previously fields suppressed the
      // state check, and a missing status field was silently ignored).
      // If fields also declares that status key, the two must agree.
      if (entity && state) {
        const stateField = `${entity}_status`;
        const declared = expectedFields[stateField];
        if (declared !== undefined && String(declared) !== state) {
          return fail(contract,
            `inconsistent contract: expected.state "${state}" disagrees with `
            + `expected.fields.${stateField} "${String(declared)}"`);
        }
        const actual = fields[stateField];
        if (actual === undefined || actual === "") {
          return fail(contract,
            `missing required evidence: ${stateField} (expected state "${state}")`,
            [stateField]);
        }
        if (actual !== state) {
          return fail(contract,
            `field ${stateField}: expected state "${state}", got "${actual}"`);
        }
      }
      for (const [name, want] of Object.entries(expectedFields)) {
        if (fields[name] === undefined || fields[name] === "") {
          return fail(contract, `missing required evidence: ${name}`, [name]);
        }
        if (fields[name] !== String(want)) {
          return fail(contract, `field ${name}: expected "${String(want)}", got "${fields[name] ?? ""}"`);
        }
      }
      const detail = Object.entries(expectedFields)
        .map(([k, v]) => `${k}="${String(v)}"`).join(", ");
      const stateDetail = entity && state && !(`${entity}_status` in expectedFields)
        ? `${entity}_status="${state}"` : "";
      const parts = [stateDetail, detail].filter(Boolean).join(", ");
      return pass(contract, `business state evidenced${parts ? ` (${parts})` : ""}`);
    }
    case "url_contains": {
      const needle = typeof contract.expected === "string"
        ? contract.expected : String(expected.contains ?? "");
      if (!needle) return fail(contract, "url_contains contract has no expected substring");
      return ctx.url?.includes(needle)
        ? pass(contract, `url contains "${needle}"`)
        : fail(contract, `url "${ctx.url ?? ""}" does not contain "${needle}"`);
    }
    case "visible": case "element_visible": case "step_visible": case "element_present": {
      const target = String(expected.target ?? expected.name ?? "");
      if (!target) return fail(contract, `${contract.kind} contract has no expected.target`);
      return ctx.visible?.[target] === true
        ? pass(contract, `"${target}" is visible`)
        : fail(contract, `"${target}" was not observed visible`);
    }
    case "text_equals": case "text_contains": {
      const field = String(expected.field ?? expected.target ?? "");
      const actual = fields[field] ?? ctx.texts?.[field];
      if (actual === undefined) return fail(contract, `no observed text for "${field}"`, [field]);
      const want = String(expected.equals ?? expected.contains ?? expected.text ?? "");
      const ok = contract.kind === "text_equals" ? actual === want : actual.includes(want);
      return ok
        ? pass(contract, `text of ${field} ${contract.kind === "text_equals" ? "equals" : "contains"} "${want}"`)
        : fail(contract, `text of ${field}: expected ${contract.kind} "${want}", got "${actual}"`);
    }
    case "element_clickable": case "no_error": case "url_changed": {
      // Weak step-level signals: evaluable, but G6 bars them as sole proof (§7.3).
      const target = String(expected.target ?? "");
      if (contract.kind === "url_changed") {
        const from = String(expected.from ?? "");
        return ctx.url && ctx.url !== from
          ? pass(contract, "url changed (weak signal)")
          : fail(contract, "url did not change");
      }
      return ctx.visible?.[target] === true
        ? pass(contract, `"${target}" present (weak signal)`)
        : fail(contract, `"${target}" was not observed`);
    }
    case "performance": case "performance_threshold": {
      // Phase 5: thresholds are assertions (RFC §7); metrics arrive as
      // evidence fields from the k6 adapter. Missing metric = missing
      // evidence, never a pass.
      const checks: Array<[string, string, (a: number, l: number) => boolean, string]> = [
        ["p95_ms_max", "perf_p95_ms", (a, l) => a <= l, "p95"],
        ["p99_ms_max", "perf_p99_ms", (a, l) => a <= l, "p99"],
        ["avg_ms_max", "perf_avg_ms", (a, l) => a <= l, "avg"],
        ["error_rate_max", "perf_error_rate", (a, l) => a <= l, "error rate"],
        ["min_requests", "perf_requests", (a, l) => a >= l, "requests"],
      ];
      const details: string[] = [];
      for (const [limitKey, field, ok, label] of checks) {
        const limit = expected[limitKey];
        if (typeof limit !== "number") continue;
        const actual = fields[field] === undefined ? Number.NaN : Number(fields[field]);
        if (!Number.isFinite(actual)) {
          return fail(contract, `missing performance metric ${field}`, [field]);
        }
        details.push(`${label}=${actual} (limit ${limit})`);
        if (!ok(actual, limit)) {
          return fail(contract, `performance threshold breached: ${label}=${actual} vs limit ${limit}`);
        }
      }
      if (details.length === 0) {
        return fail(contract, "performance contract declares no thresholds");
      }
      return pass(contract, `performance thresholds met (${details.join(", ")})`);
    }
    default:
      return fail(contract, `unknown assertion kind "${contract.kind}"`);
  }
}

export function evaluateAssertions(
  contracts: AssertionContract[], ctx: AssertionContext,
): AssertionResult[] {
  return contracts.map((c) => evaluateAssertion(c, ctx));
}
