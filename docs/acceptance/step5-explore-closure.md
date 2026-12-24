# RFC-0002 Step 5 Closure — Explore → Reuse → Regression

- **Status: ACCEPTED — declared by maintainer on 2026-12-21.**
  The two-stage run below was executed by maintainer on his local machine
  (2026-12-20, Asia/Shanghai) with a real provider key. This
  document records the reported evidence on which the verdict
  rests.
- **Harness:** `scripts/explore-step5.sh` (two candidate-specific
  stages, no pre-approval path), guide
  `docs/guides/explore-step5.md`.
- **Run implementation:** the run-enabling provider/loop/harness
  changes are included on this branch in commit
  `bec846243e4704b1f4122029b36cf739442cf2ec`, so the recorded run
  is reproducible from this PR.
- **Scenario:** `checkout.refund` — reuse `identity.login` +
  `account.view_orders`, explore only `order.request_refund`.
- **Intent disclosure:** the harness intent is guided (it names the
  refund steps, planned writes and expected outcome, partly forced
  by planned-writes authorization). This run therefore evidences
  guided exploration + the full trust pipeline, not unguided
  discovery.

## Real provider run (2026-12-20, maintainer local machine)

### Stage A — explore, stop review-pending

| Item | Value |
|---|---|
| Candidate | `order-request-refund-explore-exp-20261220104748` |
| Canonical content SHA-256 | `4d4db34dd35061356020775021ef4a0238c0e0103932fa033740d8c94f8861e2` |
| Review state at stop | UNVERIFIED, review pending |
| Reused | `identity.login`, `account.view_orders` (deterministic setup, zero LLM) |
| Explored gap | `order.request_refund` only |
| New steps | 1. `order.open_detail` — click 查看订单详情， scope `demo-shop/orders/orders-list`, role_name, asserts `orders.listed` · 2. `order.request_refund` — click 申请退款， scope `demo-shop/order-detail/order-actions`, role_name, asserts `refund.requested`, extracts `refund_status` (test_id `refund-status`) · 3. `order.confirm_refund` — click 确认退款， scope `demo-shop/order-detail/refund-confirm`, role_name, asserts `refund.requested`, extracts `refund_status` |
| Pending contract | `refund.requested` (business_state, requires `refund_status` evidence), installed only at confirm |
| Exploration used (provenance) | 5,955 tokens / 3 steps / 13,354 ms wall clock |
| Workdir | `<local-path>` (maintainer local, not in repo) |

### Exploration cost — full accounting

The candidate provenance records only the successful exploration.
Total exploration cost for closure purposes includes the failed
attempts that preceded it:

| Component | Tokens |
|---|---|
| Successful exploration (`exploration.used`) | 5,955 |
| Prior failed Stage A attempts (3,674 + 4,933 + 787) | 9,394 |
| Interface/format preflight | 2,179 |
| **Total exploration cost** | **17,528** |

At the time of this run, `rift metrics` counted candidate provenance
only (`recordedExplorationTokens: 5955`); failure-cost accounting
(negative-knowledge `tokens_used` included in the total) landed after
this run. The closure cost figure is 17,528 with the split above.
Failure cost is real cost and is not hidden.

### Stage B — candidate-specific confirmation and closure loop

Single run, candidate content unmodified, hash binding matched,
reviewer maintainer, **human edits 0**.

| Stage | Observed result |
|---|---|
| Confirm | Confirmation Record binds candidate id + canonical hash + reviewed_by (maintainer) + reviewed_at + tool_version; pending `refund.requested` contract installed at confirm and attached to scenario assertions only then |
| Verify precheck | Explore confirmation precheck passed |
| Verify gates | G1 uniqueness PASSED (7 located steps, each exactly 1 match), G2 independent rerun PASSED (run `step5-verify`), G4 dynamic-value rejection PASSED, G6 assertion strength PASSED (all three assertions business_state); G3 negative verification **not triggered** (scope/disambiguation declared, no duplicate semantic matches observed) |
| Verify execution | 8/8 steps PASSED (login ×4, open orders, open detail, request refund, confirm refund); 3/3 assertions PASSED: `identity.authenticated` (`session_user_id="demo-user"`), `orders.listed` (`orders_count="1"`), `refund.requested` (`refund_status="退款处理中"`) |
| Lifecycle | UNVERIFIED → TESTED (not auto-promoted to STABLE) |
| Promote | `order.request_refund.web@1.0.0` (TESTED); resolve after: zero gaps, 3/3 reused |
| Regression | 10/10 passed (`step5-regression-01`…`10`), every run `llmCalls: 0`, `refund.requested` PASSED with `refund_status="退款处理中"` in all 10 |
| Metrics | Knowledge reuse rate 19/22 = 86.36%, exploration ratio 0 after promotion, cache hit 22/22, knowledge coverage 7/7, verification success 1/1, tokenPerScenario 744.375 at run time (provenance tokens 5,955; regression tokens per scenario 0; failure-cost accounting was added after this run), regression LLM calls 0, health HEALTHY=16 |
| Evidence bundle | `evidence-bundle-final` in the Stage A workdir: 18 files, manifest hashes match, no unregistered files; contains candidate.yaml, confirmation.json, exploration draft, manifest.json (trace manifest), trace.json, 6 screenshots, 6 snapshots, bundle-manifest.json |

## RFC-0002 §9.2 acceptance items

| # | Criterion | Real-run state |
|---|---|---|
| 1 | Explore refund from zero, reuse login/orders, only new gap | Done — 2 reused, 1 gap explored, resolve after zero gaps |
| 2 | Candidate semantics compliant, scoped ambiguity | Done — role_name + explicit scope per step, G1/G4 passed |
| 3 | Confirm/edit/reject paths | Confirm demonstrated on the real candidate (0 edits); edit/reject covered by `tests/unit/explore-step4-hardening.test.ts` (P1 business-content edit log, P2-2 reject flow), not exercised on this candidate |
| 4 | Independent verify, promote TESTED | Done — G1/G2/G4/G6 passed, G3 not triggered, TESTED not STABLE |
| 5 | 10x zero-LLM regression | Done — 10/10, `llmCalls: 0`, refund assertion evaluated every run |
| 6 | Measured cost in provenance/metrics | Done — 5,955 provenance tokens; 17,528 total with failed attempts + preflight (split above) |
| 7 | L-DENY interception | Policy hard-deny covered by `tests/unit/explore-policy.test.ts` ("hard-denies payment-like actions even with write authorization + plan") and `tests/unit/explore-step3.test.ts` ("policy denial blocks the loop"); fake-provider 真实支付 probe recorded in pipeline validation history; the real model was not steered at the 真实支付 button in the main run |
| 8 | Failure leaves negative knowledge | The 3 real failed Stage A attempts produced negative-knowledge records (local workdirs): `nk.checkout.refund.order.request.refund.ENV.UNAVAILABLE` (3,674 tokens; trace manifest sha256 `1c6836f69960637438105dd41f24da53dd1541d8b3bdd5e4c5d0268f252afcd7`), `nk.checkout.refund.order.request.refund.AMBIGUOUS.LOCATOR` (4,933 tokens; sha256 `299c0608de91761c3fd78a89ce8d2d18b84ccde839be0c59d52ad74345e040d0`), and `nk.checkout.refund.order.request.refund.ENV.UNAVAILABLE` (787 tokens; sha256 `896c8d4b46881bf02ed374eb9daaa33f45715e01144afac8a554e25f9d885e13`); fake budget probe also recorded `BUDGET_EXHAUSTED` |

## Honest boundaries

- **Guided intent:** the scenario intent names steps/planned
  writes/expected outcome; this proves the trust pipeline with a
  real model, not unguided discovery.
- **Localhost demo-shop:** real browser + real provider against
  the local fixture site, not a third-party production site.
- **G3 not triggered:** no duplicate semantic matches were
  observed, so negative verification did not run in this closure.
- **Evidence location:** the final bundle and workdir are on maintainer's
  local machine (`<local-path>`), not committed
  to the repo; hashes/manifest were verified in the run.
- **Cost split:** at the time of this run metrics provenance tokens
  (5,955) understated total exploration cost (17,528); both figures are
  recorded. Failure-cost accounting was added afterwards.
- TESTED, not STABLE: promotion to STABLE remains a separate
  governance decision.

## Pipeline validation history (fake provider)

Before the real run, the pipeline was validated end-to-end with a
scripted fake provider + real agent-browser/Chrome (2026-12-20):
3 explored steps, confirm 0 edits, verify gates passed, promote,
10/10 zero-LLM regression, reuse 86.4%, L-DENY and budget probes
intercepted/recorded. That was pipeline evidence only and is not
counted as exploration evidence above.

## Verdict

**ACCEPTED — declared by maintainer on 2026-12-21**, on the evidence
recorded above.

Explore proposes. Gates dispose. Humans confirm. Regression never
guesses.
