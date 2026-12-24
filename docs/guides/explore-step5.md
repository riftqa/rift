# Explore Step 5 — Real-Scenario Acceptance Guide

RFC-0002 Step 5 proves the full loop on one real scenario:
**Explore → Candidate → Human Confirm → Independent Verify →
Promote → zero-LLM Regression**, reusing existing knowledge and
exploring only the gap.

Scenario: `checkout.refund` on demo-shop. `identity.login` and
`account.view_orders` resolve as reused knowledge and execute
deterministically as setup (zero LLM) in the same browser session;
only `order.request_refund` (declared capability, no recipe) is
explored. The refund fixture (order detail → 申请退款 → 确认退款，
plus a 真实支付 L-DENY fixture button) lives in
`examples/demo-shop/`; the scenario intent + capability declaration
live in `examples/demo-shop/step5/` and are installed into a project
**copy** by the harness, so the example project itself stays
compile-clean with no pre-created refund knowledge.

## Run with your provider key (real exploration)

```bash
export RIFT_SECRET_STEP5_PROVIDER_KEY=<your key>   # never commit this
STEP5_PROVIDER_MODEL=<model-id> scripts/explore-step5.sh
```

- Provider: OpenAI-compatible adapter. Default endpoint is
  `https://api.openai.com/v1`; for another compatible endpoint set
  `STEP5_PROVIDER_BASE_URL=https://…/v1` (non-loopback must be
  HTTPS; HTTP is loopback-only, enforced at construction).
- The key is referenced as BYOK secret `step5-provider-key`
  (`framework.ai.api_key_secret` in the copied project); only the
  reference is written to disk, the value stays in the environment.
- Budget defaults: 100,000 tokens / 60 steps / 15 min wall clock
  (`STEP5_BUDGET_TOKENS`, `STEP5_BUDGET_STEPS`). Input-token
  preflight, per-call output caps and failure-inclusive accounting
  enforce it; exhaustion stops exploration and records negative
  knowledge instead of producing a confirmable candidate.
- Expected cost: one short gap (3 actions in the scripted run);
  a real model typically needs a handful of proposals. The actual
  token count lands in candidate provenance (`exploration.used`)
  and `rift metrics` — record it, do not estimate it afterwards.

## Two candidate-specific stages (no pre-approval)

There is no `STEP5_CONFIRM` pre-approval path (removed in PR #12):
exploration and confirmation are separate invocations bound to one
exact candidate.

**Stage A** (the command above) explores, generates the
review-pending candidate + immutable draft snapshot + trace +
evidence bundle, writes `stage-a.json` (candidate id + canonical
content SHA-256), and **stops**. Review the candidate diff (steps,
locators, pending `refund.requested` contract, risks). Business
content is editable; exploration provenance is immutable against
the draft snapshot. If you edit the candidate, recompute the
reviewed hash:

```bash
node scripts/explore-step5-stage.mjs hash <workdir>/project/candidates/<candidate-id>.yaml
```

**Stage B** resumes that exact candidate — it never re-explores:

```bash
STEP5_RESUME_WORKDIR=<workdir> \
STEP5_CANDIDATE_ID=<candidate-id> \
STEP5_CANDIDATE_SHA256=<canonical hash as reviewed> \
STEP5_REVIEWED_BY=<you> scripts/explore-step5.sh
```

Stage B restarts demo-shop, restores the demo login secrets,
verifies the Stage A evidence bundle against its manifest/hashes,
and refuses to confirm if the candidate canonical hash differs
from the reviewed hash (changed content requires re-review and a
new hash). Confirmation binds candidate id + canonical hash +
reviewed_by + reviewed_at + tool_version in the Confirmation
Record. Confirm installs the pending `refund.requested` contract
and only then attaches it to the `checkout.refund` scenario
assertions (keeping `identity.authenticated` and `orders.listed`)
and the capability declaration — so the recompiled plan and all 10
zero-LLM regressions actually evaluate `refund.requested`
(`refund_status = 退款处理中`), not just login/orders. Stage B
then runs independent verify → promote → resolve (zero gaps) →
compile → 10x regression → metrics → final bundle. No provider
key is needed for Stage B.

## GitHub Actions (two dispatches)

`.github/workflows/explore-step5.yml` (manual dispatch only) runs
the same two stages with the `STEP5_PROVIDER_KEY` repository
secret (Stage A only):

1. Dispatch `stage=A` (inputs: `model`, `base_url`,
   `budget_tokens`). It stops at the review-pending candidate and
   uploads the whole workdir as a 30-day artifact
   (`explore-step5-evidence-<run_id>`, containing `stage-a.json`
   with candidate id + canonical hash).
2. Download/inspect that artifact and review the exact candidate.
3. Dispatch `stage=B` with `stage_a_run_id`, `candidate_id`, and
   `candidate_sha256` (canonical hash as reviewed; reviewer is the
   dispatching actor). Stage B downloads the Stage A artifact,
   verifies the bundle manifest/hashes inside the harness, and
   confirms only that candidate before verify/promote/regression.
   There is no boolean confirm input to bypass candidate review.

## Fake-provider pipeline validation (no key)

```bash
STEP5_FAKE_PROVIDER=1 scripts/explore-step5.sh   # Stage A: stop pending
# then Stage B with the printed resume command (keep STEP5_FAKE_PROVIDER=1
# so the fake-only L-DENY + budget probes run after regression)
```

Scripted proposals drive the real provider adapter, policy engine,
agent-browser session, candidate workflow and gates, plus L-DENY and
budget-exhaustion probes. This validates the pipeline only — token
numbers are scripted and it is **not** real exploration evidence.

## What to record for closure

Per RFC-0002 §9.2: resolve before/after (gaps), candidate YAML +
diff, confirm/edit/reject records, verify gates + evidence index,
10 regression run ids with `llmCalls: 0`, actual exploration
tokens/steps/wall clock from provenance, L-DENY interception trace,
negative-knowledge record, reuse rate and human edit count. Fill
`docs/acceptance/step5-explore-closure.md` from the run artifact;
never relabel a fake-provider run as real.
