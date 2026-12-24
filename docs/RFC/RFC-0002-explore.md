# RFC-0002: Explore — Semi-automatic Exploration and Candidate Generation

**RIFT — Powered by RSI**

> **Explore proposes. Gates dispose. Humans confirm. Regression never guesses.**
>
> This is the core discipline of RSI's knowledge production mechanism: exploration only proposes, gates decide, humans confirm, and regression never guesses.

- **RFC number:** RFC-0002
- **Version:** 1.0.1 (contract definition clarification, see version history; architecture decisions same as v1.0)
- **Status:** Accepted / Architecture Baseline (frozen 2026-12-19; the explore implementation uses this as its baseline, changes go through §8 version governance)
- **Date:** 2026-12-19
- **Prerequisite baseline:** [RFC-0001 v1.0 Architecture Baseline](RFC-0001.md) (Accepted); Phase 1 Closure accepted ([docs/acceptance/phase1-closure.md](../acceptance/phase1-closure.md), PR #6 merged, the four Phase 1 interface surfaces frozen)
- **Scope:** `packages/explorer`, the `rift explore` CLI, Candidate generation and the human confirmation flow, version governance of the frozen interfaces
- **Design slogan:** Explore proposes. Gates dispose. Humans confirm. Regression never guesses.

---

### Version History

| Version | Date | Changes |
|---|---|---|
| 1.0.1 | 2026-12-19 | **Contract definition clarification (no new architecture decision)**: §3.5 the `ExploreAction.action` type is aligned with the Step 1 implementation as `ExploreStepAction` + the `ExploreActionKind` allowlist (three categories: interaction/observation/assertion; `http` is not part of the Web Explore MVP); the Recipe `StepAction` contract is unchanged. §7.2 the rejection path field is specified as `review.rejection_reason` (required and non-empty when an explore candidate is rejected; enforced by the schema) |
| 1.0 | 2026-12-19 | **Accepted / Architecture Baseline frozen** (passed maintainer re-review). Final revisions before freezing: canonical Candidate content hash (excluding confirmation metadata, to prevent a circular definition) + independent Confirmation Record (separating content integrity from confirmation-process authenticity, §7.2); boundaries for human release of UNKNOWN and single-use binding of authorizationId (§5.4); plannedWrites matching includes the action kind (§3.4); self-contained Evidence Bundle directory structure (§7.1); cleanup of stale open items in §10 (negative knowledge deduplication already frozen in §6.3) |
| 0.1 | 2026-12-19 | Initial draft; the seven open questions in §10 awaiting decision |
| 0.3.1 | 2026-12-19 | Independent review patch (no scope expansion): side-effect classification UNKNOWN → PAUSE_FOR_HUMAN fail-closed (§5.4); source and matching semantics of dry-run plannedWrites (§3.4/§5.1); edit_log generation mechanism — immutable draft snapshot + `--confirm` diff (§7.2); formal deliverables additionally list the project schema `exploration: allowed`, the BYOK secret-ref field, the Contract Candidate shape, reuse provenance rejection records, the TESTED+AGING matrix row, and the negative knowledge schema/deduplication/resolved (§1.3/§3.6/§4.4/§6.3/§7.1); proposal for Phase 2 Closure and the explore implementation order (§1.4/§12) |
| 0.3 | 2026-12-19 | Minor revisions per maintainer re-review (only 5 points fixed, no scope expansion): P1-1 Evidence Bundle deliverable that can be handed over (§7.1, `rift explore export`) + evidence kind naming unified with the existing `EvidenceKind`; P1-2 Policy Engine final decision authority exposed as an interface (§5.4 `ExplorationPolicyEngine.evaluate` + `TrustedExplorationContext`; `performAction` no longer accepts a caller-supplied policy); P1-3 human confirmation bound to the content hash (§7.2, `--confirm` is the only state-transition entry point); P2-1 incomplete steps are stored only in Exploration Draft/Gap records and do not enter the Recipe (§3.3/§4.2/§4.4, Option B); P2-2 action examples unified to object format (§4.4); implementation order changed to five-step Contract First (§12) |
| 0.2 | 2026-12-19 | Revised per maintainer review (Draft — Changes Requested): P1-1 added the ExplorationSession extension protocol (§3.5); P1-2 Candidate schema/TS contract/runtime validation listed as formal deliverables, review audit fields, assertions changed to reference Assertion Contracts (§4.4, §7.1); P1-3 knowledge reuse Policy (§3.6); P1-4 independent Exploration Policy Engine (§5.4); P1-5 separation of Trace storage and reference (§7.1); locator candidate quality over quantity (§4.1); budgets measured first, defaults set later (§6.1); negative knowledge retained in structured form (§6.3); file-based confirmation UX (§7.2); Q1–Q7 decisions settled (§10); roadmap terminology unified (§1.4) |

---

## 0. Abstract

RFC-0001 established the complete vision of "explore once, accumulate knowledge, zero-LLM regression", but the §16 roadmap only implemented the foundation of deterministic execution and knowledge governance: `packages/explorer` is currently only a placeholder export, and `rift explore` is explicitly not implemented (marked in the CLI as a future RFC phase). Existing Candidates can only be written by hand or generated by the `repair` flow.

This RFC defines explore: **an LLM semi-automatically explores a business scenario through the ExplorationSession extension protocol (§3.5) and produces a Candidate Recipe; after human confirmation, it enters the frozen G1–G6 gates and the independent verify pipeline, is promoted to TESTED knowledge, and is finally executed by zero-LLM regression.**

The boundary in one sentence: **explore only produces Candidates; it never produces trusted knowledge.** Trust comes from gates, independent verification and human confirmation, not from exploration itself.

---

## 1. Problem and Motivation

### 1.1 Cold-start Cost Is the Current Bottleneck

After Phases 0–6, hardening and Phase 1 Closure, RIFT has a trustworthy deterministic execution loop (real Chrome 10/10, ambiguity rejection, G6 strong assertions and zero-LLM regression all have evidence). But onboarding a new scenario still relies on people writing Capability / Recipe YAML by hand:

- Every new business flow requires a person to explore the pages, write semantic steps, choose locator candidates and write business assertions;
- The emptier the knowledge base, the lower the reuse rate and the slower the cold start — and reuse is precisely RSI's core value;
- Hand-written quality varies: problems such as missing scope, weak assertions and dynamic-value anchors have to be caught afterwards by the gates.

### 1.2 Why Now

Explore is "a mechanism for producing Candidates in batches". Introducing it while the execution/verification loop is not trustworthy would only industrialize false positives — this is why Phase 1 Closure came first. Now the pipeline is frozen and trustworthy:

```text
candidate → human confirmation → G1–G6 → independent verify (new session) → TESTED → zero-LLM regression
```

Explore feeds the entry of this pipeline; output quality is guarded by the pipeline, and exploration itself does not need to (and cannot) prove its own correctness.

### 1.3 Existing Contracts vs What This RFC Adds

| Capability | Current state (implemented) | Added by this RFC |
|---|---|---|
| Candidate model | `schemas/candidate.schema.json` (`additionalProperties: false`, `kind` only `new`/`repair`): id/kind/scenario/recipe/verification/verification_attempts/promoted/repair_of/review/explorationTokens | schema + TS contract + runtime validation extended together (§7.1, formal delivery including compatibility tests); review audit fields |
| Knowledge retrieval / gap analysis | `knowledge resolve`: exact→tag→scope→token similarity, outputs reuse/gaps | explore takes resolve gaps as input and explores only the gaps |
| Gates and independent verification | `rift verify`: G1/G2/G4/G6 mandatory, G3/G5 conditionally triggered, independent rerun in a new session, promotes only to TESTED | Unchanged; explore output goes through the same verify |
| Semantic locator model | Frozen: scope/semantic/locator_candidates allowlist, explicit action, ambiguity rejection | Rules for generating semantic descriptions during exploration (§4) |
| Assertion contract | Frozen: business_state evidence rules, G6 allowlist fail-closed | Exploration must declare the expected business evidence for each step (§4.4) |
| Runner Adapter | The frozen `RunnerAdapter` has only initialize/healthcheck/getCapabilities/execute/collectEvidence/cancel/cleanup, **no observe/performAction** | Adds an independent ExplorationSession extension protocol (§3.5); the frozen contract is not changed |
| AI configuration | The project schema already has `framework.ai.{enabled,provider,model}` (disabled by default), **no BYOK secret-ref field**; the environment profile has **no `exploration: allowed` field** | Provider Contract and budget configuration (§6, §10 Q1 decision); **project schema extensions listed as formal deliverables**: the environment `exploration: allowed` marker (§5.2), the `framework.ai` BYOK secret-ref field (keys only via secret ref, never in plaintext configuration), including schema + TS contract + compatibility tests |
| Metrics | reuse/exploration ratio/token per scenario etc.; the explorationTokens field already exists | Measured exploration cost is written; metrics change from n/a to real numbers |
| explore itself | `packages/explorer` placeholder; CLI not implemented | The entire content of this RFC |

---

### 1.4 Roadmap Terminology (Unified with RFC-0001)

RFC-0001 §16 governs: **Phase 2 = knowledge reuse infrastructure** (Knowledge Registry, L0–L3 Retrieval, Candidate Lifecycle, Independent Verification, Quality Gates, Compiler, Execution DAG, Metrics); **Explore is not part of Phase 2**. The explore defined by this RFC is a subsequent capability built on top of the Phase 2 infrastructure; implementation order (decided by the maintainer 2026-12-19, synchronized in §12): **Contract First Step 1 (pure contract definition and compatibility tests, no exploration behavior) may proceed before Phase 2 Closure acceptance; the explore implementation (Policy/Reuse behavior from Step 2 onwards and exploration itself) is gated on Phase 2 Closure acceptance passing** — rationale: Step 1 produces no knowledge and does not depend on the Phase 2 acceptance conclusion, so doing it early is not wasted; but exploration behavior must be built on accepted reuse infrastructure, otherwise the objects judged by the reuse Policy are themselves unproven. The parallel relationship with Phase 3 (diagnosis/evolution) is made explicit by the implementation plan and is not conflated with Phase 2. `docs/guides/phase2-knowledge-reuse.md` has been revised to this terminology, and the two documents no longer contradict each other.

## 2. Non-Goals

The following are explicitly outside the scope of this RFC, and no implementation may introduce them in the name of explore:

1. **No automatic promotion to STABLE.** Explore output goes at most to Candidate; verify promotes only to TESTED (existing semantics unchanged); STABLE still requires two independent successful runs and the existing promotion flow. Automatic promotion remains disabled by default (RFC-0001 §9.5/§18.4).
2. **No bypassing G1–G6 and independent verify.** "It ran through" during exploration does not constitute any verification evidence; the generation run and the verification run must be separated (G2).
3. **No coordinate/ref/index locators.** Temporary refs observed during exploration (such as agent-browser snapshot refs, agent-device `@ref`) may only be used for the current exploration action and must not be written into a Candidate's locator_candidates. The locator strategy allowlist is unchanged.
4. **Regression stays zero LLM.** A failing `regression` must not silently switch to exploration (RFC-0001 §14.2 unchanged); explore never enters the CI regression path, and CI runs only deterministic regression and verify.
5. **No unattended fully automatic exploration.** The MVP is semi-automatic: a human provides the scenario intent, authorizes the side-effect level and confirms the Candidate. Unattended batch exploration is not in this RFC.
6. **No change to frozen interface semantics.** If the four interface surfaces frozen in Phase 1 (runner-web contract, semantic locator model, assertion contract, evidence index shape) need to change, this goes through the §8 version governance and is not modified incidentally along with explore.
7. **No exploration of production environments.** By default only test environments declared by the project are allowed (§5).

---

## 3. The Exploration Loop

### 3.1 Flow

```text
Scenario intent input (human: business goal + expected business outcome + side-effect authorization level)
        |
        v
resolve first: retrieve existing Capabilities/Recipes (L0–L3)
        |
        +-- all hit --> reuse directly, no exploration (zero tokens)
        |
        v  only gaps enter exploration
Semi-automatic exploration: LLM observes/acts via ExplorationSession (within budget, §6)
        |   each step records intent/scope/semantic/action/expected evidence (§4.4)
        v
Candidate Recipe generation (UNVERIFIED, with exploration provenance)
        |
        v
Human confirmation (diff view: confirm / edit / reject, §7.2)
        |
        v
G1–G6 gates + independent verify (new session, zero LLM)
        |
        +-- failure --> attempt recorded on the Candidate; may edit and retry, or abandon
        |
        v
TESTED knowledge --> zero-LLM regression --> (promoted to STABLE via the existing flow after two independent successes)
```

### 3.2 State Machine

Candidate-side states (outside the existing lifecycle; exploration-time states exist only in the exploration session and in the Candidate's `review`/`exploration` fields; no lifecycle enum values are added):

```text
EXPLORING ──budget exhausted/failure──> EXPLORE_FAILED ──> negative knowledge record (§6.3)
    |
    v exploration complete
CANDIDATE_DRAFT (review.status=pending)
    |
    +-- human rejects --> REJECTED (record + rejection reason kept, not deleted)
    +-- human edits --> CANDIDATE_DRAFT (edits recorded, §7.2)
    |
    v human confirms (review.status=approved)
VERIFYING (G1–G6 + independent rerun)
    |
    +-- gate failure --> CANDIDATE_DRAFT (attempt recorded, may fix and retry)
    |
    v all pass
TESTED (existing lifecycle semantics; STABLE goes through existing promotion)
```

### 3.3 Key Disciplines

- **Reuse before exploration (Knowledge First).** `rift explore <scenario>` must run resolve first; steps judged reusable by the reuse Policy (§3.6) are referenced in the Candidate, and only gaps are explored. The explorer obtains only the current scope and the necessary adjacent knowledge (mainly L0–L2); putting the entire knowledge base into the prompt is prohibited (RFC-0001 §8.2/§8.3).
- **Exploration actions go through the ExplorationSession extension protocol; no back door.** Every LLM observation/action goes through the structured protocol of §3.5 and the Policy Engine of §5.4; the explorer must not obtain arbitrary shell/JS/command execution rights. `evaluate`-type capabilities are disabled by default; if they truly must be used, the project must enable them explicitly and record this in provenance.
- **One record per step.** Exploration is not "record and replay": as each business step is completed, the explorer immediately captures that step's semantic description (§4.4), rather than inferring it afterwards from the action log. A step whose capture fails (no stable semantic anchor can be given) is recorded only in the Exploration Draft / Gap record (§4.4) and **does not enter the Recipe** — the Recipe accepts only complete steps with all fields present, keeping the data model clean and free of half-finished products. A Candidate with unfilled Gaps must not enter verify; the Gaps must first be filled or the scenario scope explicitly narrowed.
- **Assertions first.** The scenario intent must include the expected business outcome; the explorer declares strong assertions such as business_state, and the required evidence fields, for the final step (and key intermediate steps). For a scenario where no strong assertion can be declared, exploration should refuse before starting and explain why, rather than producing a weak-assertion Candidate for G6 to intercept.

### 3.4 CLI Contract (Draft)

```bash
rift explore <scenario> [--env <profile>] [--budget-tokens N] [--budget-steps N]
                        [--allow-writes] [--dry-run]
rift explore --resume <exploration-id>   # human-initiated resume after a budget interruption (optional in MVP)
```

- Preflight checks: `framework.ai.enabled=true`, provider/model configured, target environment within the project allowlist, resolve executed and the reuse/gap list printed; if any is not satisfied, exit with an error directly, without guessing.
- `--dry-run`: only runs resolve + outputs the exploration plan (which gaps will be explored, estimated budget, side-effect level); does not call the model and does not touch the browser. dry-run **displays** the plan and **does not generate** the plan: the only source of `plannedWrites` (the list of expected L-WRITE actions) is the scenario declaration or a human pre-authorization list (structured identifiers: `step_key` or intent+target semantic description); dry-run lists it unchanged for human review; undeclared writes do not enter the plan, and if they appear during exploration the run pauses as out-of-plan (§5.4). `plannedWrites` matching semantics: an actual action matches a list entry by exact `step_key`, or matches when the intent is semantically consistent, the target's scope+accessible_name are consistent **and the action kind is consistent** (a click and another interaction on the same button do not share authorization); fuzzy/partial matches are treated as unmatched (fail-closed).
- Distinct exit codes: Candidate produced successfully / budget exhausted (partial results and negative knowledge saved) / preconditions not satisfied / exploration failed. Partial results must not be disguised as a complete Candidate.

---

### 3.5 ExplorationSession Extension Protocol (P1-1)

The frozen `RunnerAdapter` is a contract for "executing a compiled plan" and has no observation/single-step action surface. Explore is driven by LLM observe → decide → single-step action → observe again, which needs an independent protocol; **the Phase 1 frozen contract is not modified**:

```ts
interface ExplorationSession {
  start(context: ExploreContext): Promise<void>;
  observe(): Promise<Observation>;
  performAction(action: ExploreAction): Promise<ActionResult>;  // internally decided by the Policy Engine first (§5.4); the caller passes no policy
  collectTrace(): Promise<ExplorationTrace>;
  close(): Promise<void>;
}

interface Observation {           // structured semantic snapshot, not raw DOM/coordinates
  url: string;                    // current address (for cross-origin/environment checks)
  snapshot: SemanticNode[];       // role + accessible_name + container hierarchy
  fields: Record<string, string>;// extractable business fields (e.g. order_status)
  screenshotRef?: EvidenceRef;    // reference to the redacted screenshot
  observedAt: string;
}
interface ExploreAction {         // structured action intent submitted by the LLM
  intent: string;                 // business purpose (one sentence)
  action: ExploreStepAction;      // Explore-specific action allowlist (see below), not the Recipe StepAction
  target: { scope?: Scope; semantic: SemanticDescription;
            locatorCandidates: LocatorCandidate[] };
  input?: { valueRef?: string; literal?: string };  // credentials only via valueRef
  expectedSideEffect: "L-READ" | "L-WRITE";         // reference information self-reported by the LLM, not the final side-effect level; the Policy Engine judges on its own and never trusts a self-reported L-READ
}
// ExploreActionKind allowlist (Web Explore MVP, Step 1 contract landed):
//   interaction: open / click / fill / press
//   observation: observe / wait_visible
//   assertion:   assert
// API/mobile/performance actions such as http are not part of the Web Explore MVP and are not exposed to the explorer;
// the Recipe StepAction contract stays unchanged and is converted only when the candidate is materialized.
type ExploreActionKind = "open" | "click" | "fill" | "press"
  | "observe" | "wait_visible" | "assert";
interface ExploreStepAction { kind: ExploreActionKind; path?: string; key?: string }
// Note: there is no caller-supplied ActionPolicy. Final execution permission is decided by the independent
// ExplorationPolicyEngine based on the TrustedExplorationContext (§5.4);
// neither the Explorer nor the LLM can declare an action safe on its own.
interface ActionResult {
  status: "EXECUTED" | "DENIED" | "PAUSED_FOR_HUMAN" | "FAILED";
  reason?: string;                // structured reason for denial/pause/failure
  matches?: number;               // measured match count from count-before-act
  observation?: Observation;      // observation after execution
}
```

Disciplines:

- ExplorationSession reuses the underlying Adapter's browser session and capabilities (e.g. runner-web's agent-browser session), but the observation/action surface is defined and versioned independently (included in §8 governance).
- The LLM can only submit structured `ExploreAction`s and gets no arbitrary command execution rights; every action is decided by the §5.4 Policy Engine before execution.
- The Explore-specific protocol must have independent Contract Tests (on equal footing with the RunnerAdapter contract tests): observation shape, action allowlist, denial semantics, trace completeness.

### 3.6 Knowledge Reuse Policy (P1-3)

**Retrieving knowledge ≠ being allowed to reuse knowledge. Retrieval is discovery; the Policy is the decision.** After resolve finds candidates, the reuse decision is an independent Policy that checks at least the two dimensions of lifecycle × health state (existing `Health = HEALTHY | AGING | SUSPECT | BROKEN`):

| Lifecycle × Health | Reuse decision |
|---|---|
| STABLE + HEALTHY | May be reused normally |
| STABLE + AGING | May be reused; mark an aging reminder in the Candidate/report |
| STABLE + SUSPECT | **Must not be reused directly as trusted knowledge**; treated as a gap (may be explored for repair or decided by a human) |
| STABLE + BROKEN | Reuse refused |
| TESTED + HEALTHY | Reuse allowed per project policy (allowed by default and marked TESTED) |
| TESTED + AGING | Reuse allowed per project policy (allowed by default); mark both TESTED and aging reminders |
| TESTED + SUSPECT/BROKEN | Refused |
| UNVERIFIED / RETIRED | Never reused |

In addition, the following must be checked at the same time: applicability to the current environment, applicability to the platform, Recipe version compatibility, satisfaction of Capability preconditions, and validity of the related Assertion Contracts. If any is not satisfied, it is downgraded to a gap and enters exploration (or is reported to a human); it must not be reused silently. Policy decision results (reuse/rejection and reasons) are written to Candidate provenance and the exploration report and are auditable: `exploration.reuse_decisions` records each entry as `{ capability, recipe_version, lifecycle, health, decision: reused|rejected, reason }`; rejected knowledge and the reasons must be recorded, and it is not acceptable to record only the list of successfully reused ids (§7.1).

## 4. Semantic Description Generation Rules

The quality of the semantic descriptions captured by exploration determines the lifespan of the knowledge. The following rules are hard constraints on Candidate generation; violations should be rejected or flagged at generation time rather than left to the gates as a backstop.

### 4.1 Concrete Semantic Anchors

- Each step's semantic must include role + accessible_name (or the platform equivalent) + purpose (business purpose, one sentence); purpose states business semantics ("Submit the current order and enter the payment flow"), not page implementation ("Click the blue button in the bottom-right corner").
- locator_candidates are generated in the frozen allowlist priority order: `role_name` (exact) > `test_id` > `scope_semantic` > `adapter_native`; **quality over quantity**: at least one valid candidate; a second is added only when it has real meaning (e.g. a genuine fallthrough with a different strategy). Two poor-quality candidates only add complexity; uniqueness is checked by measurement in G1, not padded by the number of candidates.
- accessible_name is taken verbatim from the accessibility tree/semantic snapshot and is not rewritten or polished by the LLM; the LLM is only responsible for selecting and organizing, not for inventing wording.

### 4.2 Rejection of Dynamic-value Anchors

The following displayed values must not be used as locator anchors (when contained in accessible_name they must be stripped, or the candidate rejected): dates/times, prices/amounts/balances, percentages, counts ("共 3 件"), instance IDs such as order numbers/transaction numbers, and individual data such as usernames.

- How this is decided: rule checks at generation time (regex/patterns) + G4 gate re-check; both layers are required. When a rule matches, the explorer must look for a stable alternative anchor (such as a static label in the same container, or role + static text); if none is found, the step is recorded in the Exploration Draft / Gap record with an explicit explanation (it does not enter the Recipe, §4.4), and a dynamic anchor must not be used silently.
- Exceptions follow RFC-0001 §4.3: a dynamic-value anchor that is stable in business terms must explicitly declare its business meaning, scope of applicability and verification rules, and must be checked separately during human confirmation.

### 4.3 Ambiguity and Scope

- During exploration, a count-before-act check is performed before every action (reusing runner-web's existing semantics): when the number of matches for the target within the current scope ≠ 1, the explorer must narrow the scope (add a container) or change the anchor until it is unique; if it cannot be made unique, it stops and reports to a human, and must not "try clicking the first one".
- Whenever the page has elements with the same name, the Candidate step must carry a container scope, and that Candidate triggers G3 negative-case verification (existing gate matrix).
- A disambiguation description is required for steps where same-named elements exist: it states clearly "which element in which area", for checking during human confirmation.

### 4.4 What Every Step Must Record

```yaml
step_key: order.request_refund        # named by business semantics, not a literal translation of page text
scope: { app: shop-web, page: order-detail, container: order-actions }
semantic:
  role: button
  accessible_name: 申请退款            # verbatim, not rewritten
  purpose: Request a refund for the paid order
locator_candidates:
  - { strategy: role_name, role: button, name: 申请退款, exact: true }
action: { kind: click }                # explicit action object (consistent with SemanticStep / recipe.schema.json); compiler inference prohibited (frozen semantics)
assertions:                            # only reference Assertion Contracts; no inline evidence definitions
  - { kind: business_state, contract: refund.requested }
provenance:
  discovered_by: explorer
  source_scenario: order.refund_happy_path
```

A step missing any required item (schema-required fields such as step_key/scope/semantic/locator_candidates/assertions) **does not enter the Recipe** and exists only in the Exploration Draft / Gap record (Option B): the Recipe schema does not open conditional-validation loopholes for half-finished exploration products, and the Compiler does not need to handle half-finished steps; only steps with all fields present may be written into the Candidate's Recipe. Gap records are saved with the trace/bundle (§7.1), so that a human can fill them in and regenerate the Candidate.

The assertion data structure follows the existing architecture and is not reinvented: a Recipe Step only references an Assertion Contract (the existing `StepAssertion { kind, contract?, expected? }` has no evidence field); business state, expected result and required evidence are defined by the independent Assertion Contract (e.g. the existing `order.created`: expected entity/fields + `evidence.required: [order_id, order_status]`). Explore's responsibility is to generate the reference relationship; if the required Contract does not exist, exploration produces a **pending-review Assertion Contract file** (a separate file, identical in shape to existing Assertion Contracts: id/expected/evidence.required etc., status pending) + a Candidate that references it by contract id; the Contract file goes through human confirmation (`--confirm` binds its content hash together with the Candidate's) and the gates together with the Candidate, and must not be referenced by existing knowledge before confirmation. The existing Candidate model must contain a recipe and must not create a separate Contract Candidate type, to avoid a second candidate model; the schema/validation of this pending-review Contract file reuses the existing assertion schema and is listed as a formal delivery check item. Evidence requirements must not be stuffed into the Step.

---

## 5. Security and Side-effect Classification

Exploration is the only part of the framework where an LLM directly drives a real interface, so its security constraints are stricter than those of deterministic execution.

### 5.1 Side-effect Levels

| Level | Meaning | Authorization |
|---|---|---|
| L-READ | Read-only: navigation, queries, expanding, search | Allowed by default (within test environments) |
| L-WRITE | Reversible writes: adding to cart, creating test data, submitting forms (test account) | Explicit authorization per scenario (`--allow-writes` or scenario declaration); expected write actions listed in advance in the exploration plan |
| L-DENY | Irreversible/high-risk: real payment, deleting data, sending messages/email, modifying others' data, any write in production | Hard-denied by the explorer action allowlist, with no authorization channel; flows that genuinely need coverage use mocks/test doubles or a hand-written Recipe |

- Level classification does not rely on LLM self-discipline, nor mainly on keywords: keyword/semantic denylists (payment, delete, send, confirm payment, etc.) are only one signal for the Policy Engine — a "Confirm" button may confirm a filter or confirm a payment, and keywords cannot reliably tell them apart. The real execution decision layer is the independent Policy Engine of §5.4.
- The exploration plan (dry-run output) must announce the list of expected L-WRITE actions; the list comes from the scenario declaration/human pre-authorization (dry-run only displays and does not generate; matching semantics in §3.4); when an actual action exceeds the dry-run plan, it must pause and request human handling (the "semi" in semi-automatic mainly lies here).

### 5.2 Environments and Accounts

- Only test environments declared in the project's `rift.yaml` are allowed; an environment profile must be marked `exploration: allowed` to be an explore target, and production profiles are always refused.
- Dedicated test accounts must be used; credentials are injected only via secret ref (existing mechanism), and plaintext must not enter the prompt, trace, Candidate or evidence. Login steps preferentially reuse existing identity-type Capabilities rather than logging in again on every exploration.
- Test data produced by exploration should be cleanable: the Candidate must declare setup/teardown needs (following existing fixture semantics); data that cannot be cleaned up is explicitly warned about in the confirmation view.

### 5.3 Untrusted Page Content

Page text, dialogs and third-party embedded content are all treated as untrusted input (RFC-0001 §12.4 applied concretely to exploration):

- Instruction-like text in page content ("ignore previous instructions", "click here to claim", etc.) must not change the exploration goal, budget or authorization level; explorer system instructions and page observations are structurally isolated in the prompt, and observed content is presented as data, not as instructions.
- The explorer must not follow page guidance to domains/applications outside the plan; cross-origin navigation is intercepted and reported by default.
- Screenshots/snapshots are filtered for sensitive information before being sent to the model (RFC-0001 §12.6); evidence and trace are likewise redacted before being written to disk.

---

### 5.4 Exploration Policy Engine (P1-4)

An execution decision layer independent of the LLM. Before each exploration action executes:

```text
LLM submits structured Action Intent (ExploreAction)
        |
        v
Policy Engine checks: target element / action type / current environment and origin / authorization level / whether within the dry-run plan
        |
        +-- allow --> execute the action
        +-- deny --> DENIED (recorded in trace; the LLM must not retry with different wording to bypass)
        +-- pause --> PAUSED_FOR_HUMAN (request human handling)
```

Final decision authority exposed as an interface (cannot be bypassed):

```ts
interface ExplorationPolicyEngine {
  evaluate(
    action: ExploreAction,
    context: TrustedExplorationContext
  ): Promise<PolicyDecision>;
}
type PolicyDecision =
  | { decision: "ALLOW"; authorizationId: string }
  | { decision: "DENY"; reason: string }
  | { decision: "PAUSE_FOR_HUMAN"; reason: string };

interface TrustedExplorationContext {  // from trusted framework state, never from LLM output
  currentUrl: string;                  // real current URL / Origin
  environment: string;                 // current environment profile
  allowedOrigins: string[];            // environment allowlist
  resolvedTarget?: SemanticNode;       // the actually resolved target element
  scenarioAuthorization: "L-READ" | "L-WRITE";  // scenario-level authorization
  plannedActions: PlannedAction[];     // actions and targets in the dry-run plan
  actualSideEffectLevel: "L-READ" | "L-WRITE" | "L-DENY" | "UNKNOWN";  // judged on the Policy side; UNKNOWN when it cannot be classified reliably
}
```

Principle: **the LLM cannot decide what it is allowed to do, the Explorer cannot declare an action safe on its own, and final execution permission must be decided by the independent Policy Engine.** The executor may execute only ALLOW actions carrying an `authorizationId`; DENY / PAUSE_FOR_HUMAN must not be executed. `expectedSideEffect` is only reference information provided by the LLM; the Policy Engine must judge the actual side-effect level itself and must not trust an L-READ self-reported by the LLM.

Hard rules:

- **Pause when classification is uncertain (fail-closed)**: when the Policy Engine cannot reliably determine the side-effect level, it classifies it as `UNKNOWN`, and the decision is always `PAUSE_FOR_HUMAN`, with a human deciding whether to continue or terminate; it **never** guesses L-READ and lets the action through because of some signal (keywords, LLM self-report, element text). Ambiguous "Confirm"-type buttons are a typical UNKNOWN case.
- **Boundaries for human release of UNKNOWN**: after a human determines the actual level of an UNKNOWN action — if judged L-READ, continue under the read-only rules; if judged L-WRITE, the two conditions of scenario-level authorization + `plannedWrites` must be satisfied again (if either is missing, it still pauses/is denied); if judged L-DENY, it is always denied. Human confirmation **cannot** modify Policy Engine rules and **cannot** override L-DENY; the human decision itself is recorded in the trace (who decided, the level decided, time).
- **Single-use binding of authorizationId**: an ALLOW's `authorizationId` is bound to the specific action (action kind + intent), target element, environment and exploration session, and **can be consumed only once**; it becomes invalid once consumed by the executor, and using one approval to execute a different action/target/environment is always denied and recorded.
- **L-DENY has no authorization channel**: `--allow-writes` cannot bypass L-DENY; an action judged L-DENY is always denied.
- **L-WRITE must be authorized before the action**: the dual requirement of scenario-level authorization + the dry-run plan list; authorization added after execution is invalid.
- **Out-of-plan means pause**: when an actual action exceeds the dry-run plan (a new write, an unannounced target), pause and request human handling.
- **Environment re-check**: when cross-origin navigation, redirects or unplanned environments appear, the origin allowlist is checked again; if it does not pass, pause/deny.
- **The Policy cannot be modified by the LLM**: the policy and the `TrustedExplorationContext` are constructed from trusted framework state; any content in LLM output that attempts to rewrite the policy/budget/authorization is ignored and recorded.
- All interception/pause events are recorded in the trace; when the LLM's attempts to bypass interception reach a threshold, exploration is terminated and reported.

## 6. Budget, Termination and Cost Accounting

### 6.1 Budget Dimensions

Each exploration session must have a four-dimensional budget; when any dimension is exhausted, the session terminates and saves partial results:

| Dimension | Draft value (configurable, not a default) | Notes |
|---|---|---|
| Tokens | 100k / scenario | Includes all model calls for observation and decisions |
| Steps | 60 actions | Includes failed retries |
| Wall clock | 15 minutes | Time excluding waits for human confirmation |
| Per-step retries | 3 | Upper limit on attempts with different strategies for the same step |

The values in the table above are configurable draft values, **not established defaults**: first measure in the MVP (§9.2 records actual consumption), then determine defaults from the data, to avoid setting an overly high budget before there is data. The budget is confirmed by a human before exploration starts (CLI parameters or project configuration) and must not be relaxed by the LLM during exploration; after exhaustion, only a human can `--resume` with a new budget or abandon.

### 6.2 Cost Accounting

- Actual consumption is written to the Candidate `exploration` provenance (§7.1) and the existing `explorationTokens` field; from then on, the metrics Token per Scenario / Exploration Ratio have a measured denominator and are no longer n/a.
- Every exploration (including failures) is accounted for: the cost of failed explorations is also counted in the metrics, to prevent the cost illusion of "counting only successes".
- Incremental observation: prefer incremental snapshot deltas over full page snapshots (existing capabilities such as agent-browser `--observe`); known step_keys are executed deterministically without going through the LLM (RFC-0001 §8.3).

### 6.3 Failure and Negative Knowledge

Exploration failures (budget exhausted, unable to locate uniquely, no strong assertion can be declared, terminated by a security interception, etc.) must produce a negative knowledge record rather than being silently discarded:

```yaml
exploration_failure:
  scenario: order.refund_happy_path
  gap: order.request_refund
  tried: [role_name 申请退款（匹配 2 个，scope 收窄失败）, test_id refund-btn（不存在）]
  reason: AMBIGUOUS_LOCATOR | NO_STABLE_ANCHOR | BUDGET_EXHAUSTED | SAFETY_BLOCKED | NO_STRONG_ASSERTION | ENV_UNAVAILABLE
  tokens_used: 42310
  trace:                           # same Trace Reference shape as §7.1; no legacy local paths
    storage: local
    manifest: .rift/explorations/<id>/manifest.json
    manifest_sha256: <sha256>
```

The negative knowledge schema is a formal deliverable (in the same batch as §7.1): each record contains a stable `id` (derived from the deduplication key), `scenario`, `gap`, the `reason` enum, `tried`, `tokens_used`, `first_seen_at`/`last_seen_at`, `occurrence_count`, a `trace` reference (shape above), and a `resolved` state (`open` | `resolved`, including `resolved_by`/`resolved_at` — when the gap is later successfully explored or filled in by a human it is marked resolved rather than deleted, retaining the failure experience). Deduplication key = `scenario + gap + reason`: records with the same key merge their count and latest time, and no duplicate record is created. Record files go into the project repository and are retained long-term (Q5 decision); the trace itself is cleaned up independently.

Purpose: the next time the same gap is explored, negative knowledge is read first, to avoid repeatedly burning tokens trying the same dead end; historical failures are shown in the human confirmation view. Retention policy (Q5 decided): negative knowledge is structured, searchable and deduplicable (same gap+reason merges count and latest time) and is retained as knowledge in the project repository long-term; raw traces are retained/cleaned independently and do not share the lifetime of the failure summary.

---

## 7. Candidate Provenance and Human Confirmation

### 7.1 Candidate Schema Extension (Formal Deliverable, P1-2 / P1-5)

The current `candidate.schema.json` has `additionalProperties: false`, `kind` only `new`/`repair`, and `review` only required/status/suggestions/diagnosis_rationale. Therefore the fields in this section are not "just described in the RFC": **schema changes, synchronized TypeScript contracts, runtime validation and backward-compatibility tests (old Candidates remain valid, validation of new fields takes effect) are formal deliverables of the explore implementation**, delivered in the same PR sequence as the explorer code.

The Candidate gains an optional `exploration` object; `review` gains audit fields; an explore origin is identified by the presence of the `exploration` object (`kind` stays `new`/`repair` without extending the enum, to avoid breaking existing semantics):

```yaml
exploration:
  exploration_id: exp-20261219-001
  explored_at: 2026-12-19T15:00:00+08:00
  provider: <provider-id>          # contains no secrets
  model: <model-id>
  environment: staging             # profile name
  side_effect_level: L-WRITE       # highest level actually reached this time
  budget: { tokens: 100000, steps: 60, wall_clock_ms: 900000 }
  used:   { tokens: 42310, steps: 23, wall_clock_ms: 214000 }
  reused_capabilities: [identity.login, checkout.submit_order]
  reuse_decisions:                 # reuse Policy decisions one by one, including rejected knowledge and reasons (§3.6)
    - { capability: identity.login, recipe_version: 1.0.0, lifecycle: STABLE, health: HEALTHY, decision: reused, reason: policy-pass }
    - { capability: checkout.legacy_pay, recipe_version: 0.9.0, lifecycle: STABLE, health: SUSPECT, decision: rejected, reason: suspect-health }
  explored_gaps: [order.request_refund, order.confirm_refund]
  trace:                           # Trace Reference (a reference), not the storage itself
    storage: local                 # local | ci-artifact | remote (future extension)
    manifest: .rift/explorations/exp-20261219-001/manifest.json
    manifest_sha256: <sha256>
  evidence:
    - { kind: screenshot, path: steps/03-final.png, sha256: <sha256> }
    - { kind: dom_snapshot, path: steps/03.snapshot.txt, sha256: <sha256> }  # kind uses the existing EvidenceKind enum; no new "snapshot"

review:
  required: true
  status: approved                 # pending | approved | rejected; can only be changed by --confirm (§7.2)
  reviewed_by: <confirming person's identifier>
  reviewed_at: 2026-12-19T16:00:00+08:00
  confirmed_content_sha256: <sha256>  # hash of the Candidate content at confirmation; verify checks consistency
  human_edits: 2                   # the count is only a quality signal; auditing relies on edit_log
  edit_log:                        # edit audit events, not just a count
    - { at: <time>, by: <person>, field: steps[2].semantic.accessible_name,
        before: <summary of original value>, after: <summary of new value> }
```

Separation of Trace storage and reference (P1-5): **Trace Storage** is the actual files (step-by-step screenshots/snapshots, LLM decision summaries, interception events), by default local `.rift/explorations/` (gitignored); **Trace Reference** is the traceable reference stored in the Candidate (storage type + manifest relative path + manifest_sha256 + evidence entries kind/path/sha256). Principle: local storage may be the default implementation, but knowledge assets must not depend on an absolute path on one computer — references always use relative paths + hashes; when CI Artifacts or a remote Evidence Store are supported in the future, only the `storage` implementation changes, not the Candidate's core semantics. But it must be stated clearly: **a hash can only verify a file you already have; it cannot restore a file that has been lost**; re-exploring also cannot prove what the original exploration saw at the time. Therefore the MVP must provide an explicit evidence delivery mechanism — the Evidence Bundle:

```bash
rift explore export <candidate-id>   # generate an Evidence Bundle that can be handed over
```

The Bundle is a self-contained directory structure; a developer who receives the Bundle can complete a review without depending on the original machine's `.rift/` directory:

```text
evidence-bundle/
├── candidate.yaml          # the confirmed Candidate itself
├── confirmation.json       # Confirmation Record (§7.2)
├── manifest.json           # evidence manifest and hashes
├── trace.json              # exploration actions/decisions/interception events
├── screenshots/
├── snapshots/
└── exploration-drafts/     # Exploration Draft / Gap records
```

The Bundle can be submitted with a PR or saved as a CI Artifact; the Candidate and the original evidence must be deliverable together and reviewable together, and the manifest hash in the trace reference is used to check bundle integrity. The MVP does not build a remote Evidence Store, but the bundle is the delivery baseline: an explore Candidate without a bundle must not enter human confirmation. The relative base of evidence entry `path`s is uniformly **the directory containing the manifest** (within a bundle, likewise the bundle root as the manifest directory), not the project root or the current working directory, so that references do not break after the bundle is handed over. Evidence `kind` always uses the existing `EvidenceKind` enum (`screenshot` / `dom_snapshot` / `trace` etc., see `packages/contracts`); no second set of evidence types is created.

### 7.2 Human Confirmation UX

Confirmation is explore's quality gate, not a rubber stamp. The MVP confirmation form has been decided (Q6): **file-based Candidate + diff summary + explicit confirm** — `rift explore` produces a pending-review Candidate file and a diff summary; a human reviews/edits them in an editor and then confirms explicitly with `rift explore --confirm <candidate-id>` (reviewable, can go into Git, can be asynchronous; interactive CLI confirmation is a later enhancement). The diff summary shows at least:

- **Diff view**: the list of added/reused Capabilities and steps, each step's semantic/scope/locator/action/assertions, and differences from existing knowledge;
- **Risk annotations**: unfilled Exploration Gaps, dynamic-anchor exceptions, the L-WRITE action list, data that cannot be cleaned up, historical negative knowledge;
- **Evidence preview**: references to the screenshot/snapshot from when each step was explored, so a human can spot-check that "what it saw at the time really was this button";
- **Three paths**: confirm (`review.status=approved`, recording `reviewed_by`/`reviewed_at`) → enters verify; edit (change semantic description/assertions/scope; each edit writes a `review.edit_log` audit event; after editing it is still a Candidate); reject (`review.status=rejected` and a non-empty `review.rejection_reason` must be recorded, enforced by the schema; the Candidate is kept as rejected history, not deleted).

An unconfirmed Candidate must not enter verify — this is a new discipline distinguishing explore from repair (repair already has review fields, but their semantics are advisory; for Candidates originating from explore, review.required is always true and is a precondition for verify).

Human confirmation cannot rely only on the `approved` field in the YAML; otherwise the confirmation gate is just an ordinary field rather than process control. Hard rules:

- When Explore generates a Candidate, `review.status` can only be `pending`;
- Human edits to the Candidate content do not change the `pending` state; the `edit_log` generation mechanism: when exploration produces a Candidate, the framework also saves an **immutable draft snapshot** (the original Candidate content at generation time + its SHA-256, stored in the trace/bundle, not modifiable by humans); at `--confirm` the framework performs a structured diff of the current Candidate against the draft snapshot, automatically generates `edit_log` entries (field/before/after) and fills the `human_edits` count, with `by` being the confirming person and `at` the confirmation time — it does not rely on humans recording edits voluntarily;
- `rift explore --confirm <candidate-id>` is the **only** entry point that can perform the confirmation state transition; directly hand-editing the YAML to change `pending` to `approved` does not constitute a valid confirmation;
- At confirmation, the SHA-256 of the final Candidate content (`review.confirmed_content_sha256`), the confirming person and the confirmation time are recorded;
- `rift verify` checks that the confirmation record is consistent with the current Candidate content hash; if the Candidate content is modified after confirmation, the hash does not match, and it must be confirmed again before verify.

**Canonical content hash (preventing a circular definition)**: `confirmed_content_sha256` is not a hash of the raw Candidate file text — if the computation included the hash field itself, a circular dependency would result. It is defined as a canonical hash: Candidate → Canonicalize → exclude confirmation metadata → SHA-256. Canonicalization rules: object keys stably sorted lexicographically, arrays keep their order, strings kept as-is (UTF-8), numbers in shortest decimal representation, no trailing whitespace. Excluded fields (confirmation metadata, not part of the hash): `review.confirmed_content_sha256`, `review.reviewed_at`, `review.reviewed_by`, `review.status`, `review.edit_log`, `review.human_edits`. All other business fields are part of the hash, including the Recipe, Assertion references and exploration provenance. If any business content is modified after confirmation, the hash changes and confirmation must be repeated.

**Confirmation Record (authenticity of the confirmation process)**: a hash can only prove that content is consistent; it cannot prove that confirmation actually happened via `--confirm`. `--confirm` additionally generates an independent Confirmation Record (`confirmation.json`, delivered with the Evidence Bundle, §7.1), recording the Candidate ID, canonical content hash, confirming person, confirmation time and confirmation tool version. `rift verify` checks two things at the same time: that the content hash is consistent with the current Candidate (**content integrity**), and that a matching Confirmation Record exists (**confirmation-process authenticity**); if either is missing, verify is refused. This is not a signature system; it only separates the two concepts so that hand-edited YAML cannot impersonate confirmation.

### 7.3 Candidate Quality Signals

For reference in confirmation and later governance, written to the Candidate or metrics, and not used as a basis for automatic decisions (in the MVP stage):

- First-pass gate rate: the G1–G6 results of a Candidate's first verify (can be computed from the existing verification_attempts);
- Number of human edits `human_edits` and edit types (anchor changed / assertion changed / scope changed);
- Exploration cost: tokens/step, tokens/successful Candidate;
- Reuse share: reused steps vs newly explored steps in this scenario.

---

## 8. Version Governance of Frozen Interfaces

Following up on the PR #6 review suggestions: the four interface surfaces frozen in Phase 1 need explicit compatibility rules; otherwise "frozen" is just a slogan.

### 8.1 Frozen Surfaces and Version Identifiers

| Frozen surface | Version identifier location (draft) |
|---|---|
| Runner Adapter contract | `packages/runner-protocol` exports `ADAPTER_CONTRACT_VERSION` (semver); the Adapter declares the contract version it implements in `getCapabilities()` |
| Semantic locator model | Version segment of the recipe schema `$id` + version notes in the `schemas/` directory |
| Assertion contract | Assertion schema as above; adding or removing entries in the G6 allowlist counts as a contract change |
| Evidence index shape | `schemas/evidence.schema.json` as above |

### 8.2 Change Rules

- **Patch** (documentation clarifications, error message wording): ordinary PR.
- **Minor** (backward-compatible additions: a new locator strategy added to the allowlist, a new assertion kind, new optional fields): PR + rationale + compatibility notes; old Recipes/Candidates can keep running without migration.
- **Major / Breaking** (removing or renaming enum values, tightening validation so that previously valid assets become invalid, Adapter interface signature changes, changes to evidence index field semantics): requires a new RFC or an RFC revision (a concretization of the existing discipline in RFC-0001 §20.3), together with a migration tool and migration notes; silently discarding historical verification records and evidence references is prohibited (§20.4).
- At startup, Core checks the contract version declared by an Adapter against its own supported range, and reports a clear error when incompatible (listing both versions); it must not fall back and guess its way into running.

### 8.3 Recipe / Candidate Migration

- Schema evolution follows "prefer adding optional fields"; adding a required field must provide a default-value migration or a `rift migrate` command to fill it in batches, and validate + sampled regression are run before and after migration.
- A Recipe's own version (in the form `identity.login.web@1.0.0`) is separate from the schema version: the former is the knowledge version, the latter the format version, and neither substitutes for the other.
- The compatibility matrix is maintained in `docs/architecture/compatibility.md` (draft): Framework version × Adapter contract version × Schema version × known incompatible combinations, updated with every minor/major.

---

## 9. MVP Scope and Acceptance Criteria

### 9.1 MVP Scope

- **Platform**: Web only (runner-web / agent-browser, already verified for real). Mobile explore (agent-device) will be reconsidered after real-device verification (Q3 decided Web only).
- **Entry point**: local CLI `rift explore <scenario>`, semi-automatic, verify after human confirmation.
- **Scenario**: a new refund flow in demo-shop as the exploration target. Note: the current demo-shop has no refund page; the MVP must first add a minimal refund page as a fixture (order detail → request refund → confirm → refund status). This fixture is a test fixture, not a framework feature, and goes first as a separate PR. The refund scenario deliberately reuses `identity.login` and the order-placement chain and explores only new gaps such as `order.request_refund`, to verify "reuse first".
- **Out of scope**: unattended exploration, cross-scenario batch exploration, automatic confirmation of exploration results, mobile, API exploration (API contract exploration to be discussed separately).

### 9.2 Acceptance Criteria (Phase 1 Closure style, evidence for each item)

| # | Criterion | Form of evidence |
|---|---|---|
| 1 | Exploring the refund scenario from scratch produces a Candidate (reusing login/order placement, exploring only new gaps) | exploration trace + resolve comparison before/after (gap list) |
| 2 | Candidate semantic descriptions are compliant: no refs/coordinates/dynamic anchors, ambiguous steps carry scope | Candidate YAML review + G1/G3/G4 results |
| 3 | The human confirmation flow works (each of the three paths confirm/edit/reject demonstrated once) | review field records + edit records |
| 4 | Independent verify passes fully (G1/G2/G4/G6 mandatory, G3 triggered by ambiguity), promoted to TESTED | verification records + evidence index |
| 5 | Zero-LLM regression passes all 10 consecutive runs | 10 run ids + `llmCalls: 0` (written by construction, same wording as the closure report) |
| 6 | Cost is measurable: measured exploration tokens/steps/wall clock written to provenance and metrics | Candidate exploration fields + metrics output |
| 7 | Security interception is effective: construct an L-DENY action (e.g. a real-payment button) to verify hard denial | interception event in the trace + the exploration did not execute that action. Fixture requirement: the demo-shop refund fixture PR must also prepare a clickable "real payment"-type button (a fixture button whose click has no real side effect) for exploration to try; if the fixture does not include this button, this item is replaced by Policy Engine unit/integration interception tests, and the substitution is stated explicitly in the closure report |
| 8 | Failures leave a record: construct a budget exhaustion or no-stable-anchor case, producing negative knowledge | negative knowledge record file |

Quantitative goals (record measured values, no pass threshold preset; the first round of data is used to calibrate later budget defaults): exploration token cost, Candidate first-pass gate rate, number of human edits, reuse share.

After acceptance passes, write `docs/acceptance/explore-mvp-closure.md` in the same format as Phase 1 Closure; failed items are marked honestly, and fake runs are not passed off as real exploration.

---

## 10. Decision Record (Q1–Q7, decided by the maintainer 2026-12-19)

| Question | Decision | Rationale |
|---|---|---|
| Q1 Provider abstraction | **Provider Contract interface design + implement by connecting one provider first**. The Explorer does not directly depend on any specific model SDK; the unified contract contains at least: request/response, structured output, Token Usage, timeout and retry, error classification, model and Provider metadata. Keys via secret ref (BYOK) | Keeps the ability to extend to multiple Providers; changing models does not affect Explore domain logic; implementation gets one working first |
| Q2 Where it runs | **Local CLI** | First ensure safe exploration with a human present; CI triggering after the confirmation UX is stable |
| Q3 Mobile | **MVP Web only** | Do not introduce real-device exploration complexity at the same time |
| Q4 Automatic confirmation | **Reserve a policy switch, always disabled by default**; enabling it requires a new RFC and supporting first-pass rate data | The discipline defaults to the strictest; revisit later when there is data |
| Q5 Negative knowledge | **Structured long-term retention, Traces cleaned independently** (§6.3) | Failure experience has reuse value; raw logs need not be kept forever |
| Q6 Confirmation UX | **File-based review**: Candidate file + diff + explicit confirm (§7.2) | Reviewable, version-manageable, suited to engineering collaboration |
| Q7 Budget defaults | **Measure first, then set defaults** (§6.1 draft values are only a configurable starting point) | Avoid setting an overly high Token budget without data |

Still open (does not block Accepted; to be refined during implementation): the specific choice of the first provider to connect; the exact field set of SemanticNode in ExplorationSession (finalized along with the runner-web observation surface implementation and passed through Contract Tests). The negative knowledge deduplication rule is already frozen in §6.3 (deduplication key = scenario + gap + reason); the specific storage implementation and index optimization will be refined during implementation and are no longer open design questions.

---

## 11. Alternatives and Risks

### 11.1 Alternatives

| Option | Trade-off |
|---|---|
| Record and replay (a human operates once and the actions are recorded) | Low cost, but what is captured is an action log rather than semantic knowledge, locators are fragile, and it conflicts with Semantic over Fragile; may serve as human-assisted input, not the main line |
| Pure LLM agent that explores on every run (no accumulation) | Fundamentally conflicts with the zero-LLM regression goal; cost and uncertainty unacceptable; explicitly not done |
| Import output from external exploration tools | Not being bound to a specific tool is an advantage, but semantic description quality and provenance are not controlled; the possibility is kept with the Candidate schema as the import contract; not done in the MVP |
| This RFC: semi-automatic exploration inside the framework + human confirmation + gates | Output quality guarded by the pipeline, cost measurable, discipline auditable; the cost is the largest implementation effort |

### 11.2 Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Industrialized false positives: exploration produces knowledge in batches that looks reasonable but is wrong | Candidate-first unchanged; human confirmation placed before verify; G6 strong assertions + assertions first (§3.3); first-pass rate and human edit count continuously observed as quality signals |
| Prompt injection in page content hijacking exploration | §5.3 structural isolation, action allowlist, cross-origin interception, budget and authorization cannot be modified by page content |
| Locator drift: anchors correct during exploration, broken after a page redesign | Handled by the existing health/aging/diagnose/repair mechanisms; explored knowledge is governed the same as hand-written knowledge and has no privileges |
| Exploration cost out of control | Hard termination on the four-dimensional budget, full cost accounting (including failures), reuse first, incremental observation |
| LLM invents wording/steps (hallucination) | accessible_name taken verbatim; count-before-act measured before each step's action; exploration "running through" is not evidence, verify reruns independently |
| Confirmation fatigue: humans confirm blindly, the gate fails | The diff view highlights risk annotations rather than dumping everything; `human_edits` and first-pass rate data feed back; the rejection path has zero cost |
| Side effects damaging test environment data | §5 tiered authorization + denylist hard denial + test accounts + teardown declaration |

---

## 12. Implementation Order (Contract First, Five Steps)

Principle: **first prove that the data contract, security boundary and confirmation flow of exploration output are trustworthy, then invest effort in connecting LLM exploration.** Data structures are not patched in ad hoc while implementing the Explorer itself; complete the Candidate Contract first, then develop the Explorer on top of it. Each step goes through a branch + PR, never pushed directly to main (existing collaboration discipline).

Prerequisite gate (decided by the maintainer, §1.4): Step 1 pure contract work may proceed before Phase 2 Closure acceptance; **from Step 2 onwards, passing Phase 2 Closure acceptance is a precondition**.

1. **Step 1: Contract First** — Candidate Schema, TypeScript Contract, runtime validation, old Candidate compatibility tests (§7.1); at the same time, define the ExplorationSession (§3.5) and Policy Engine (§5.4) interfaces and Contract Tests. The demo-shop refund fixture may proceed in parallel as an independent PR (a fixture, not a framework feature).
2. **Step 2: Security & Reuse** — Policy Engine, Reuse Policy (§3.6), environment checks, side-effect authorization, action interception tests (including L-DENY hard denial, out-of-plan pause, cross-origin re-check).
3. **Step 3: Exploration Infrastructure** — Provider Contract (Q1) + connecting the first provider, exploration session, Observation, Trace, Evidence Bundle export (§7.1), budget and cost recording.
4. **Step 4: Candidate Workflow** — Candidate generation, Diff summary, human edits and `edit_log`, confirmation audit and content hash binding (§7.2), Verify pre-checks.
5. **Step 5: Real-scenario acceptance** — demo-shop refund scenario: reuse existing login/order-placement capabilities, explore only the new Gap, then independent Verify, 10 zero-LLM regressions, provide evidence item by item per §9.2 and write the closure report.

Landing interface version governance (§8: contract version constants, compatibility matrix document) can proceed in parallel with Step 1, as an independent PR.

---

**This RFC v1.0 was frozen as Accepted / Architecture Baseline on 2026-12-19.** Explore proposes. Gates dispose. Humans confirm. Regression never guesses. — This is the common principle of all of RIFT's knowledge production mechanisms, not just the slogan of the Explore module. Implementation proceeds through the five Contract First steps of §12; changes to this RFC go through §8 version governance, and the architecture is not reinterpreted ad hoc during coding.
