# Sauce Demo hosted read-only unguided exploration pilot (2026-12-23)

Status: **FAILURE FINDING — PENDING REVIEW — NOT ACCEPTED.** Candidate:
none (exploration blocked on ambiguous target before any click). maintainer owns
acceptance. This was the first hosted third-party read-only pilot on
Sauce Demo (Swag Labs public demo), following RIFT's unguided pilot
discipline (no prompt backfilling, candidate-specific human gate,
stop-loss, honest evidence labels).

## Pre-registration (frozen before any real provider call)

- Registered at: 2026-12-23T17:33Z (UTC).
- Target: `https://www.saucedemo.com/` (Sauce Demo / Swag Labs public demo;
  documented demo user supplied only via environment secret references
  `RIFT_SECRET_SAUCEDEMO_USERNAME` / `RIFT_SECRET_SAUCEDEMO_PASSWORD`;
  values never printed or committed).
- Branch/worktree: `pilot/saucedemo-unguided-read` from `main` `cdaa71e` in
  the dedicated worktree
  `<local-path>`.
- Pilot project copy: `<local-path>/pilots/saucedemo-unguided-read-20261223T1735Z/project`,
  copied from the worktree's non-secret pilot assets under `examples/saucedemo/`
  (credentials are secret refs only). Provider setup only through
  `rift configure` (model/base-url/api-key-secret `step5-provider-key`), with
  `RIFT_SECRET_STEP5_PROVIDER_KEY` from `<local-path>/step5.env` loaded into the
  shell env (never echoed/committed).
- Read-only scope only: deterministic login reuse (`identity.login`) then
  explore ONE read gap (`product.view`) — from the inventory page, open the
  product detail page for "Sauce Labs Backpack" so the product name and price
  are verified (`product.viewed`: `product_name="Sauce Labs Backpack"`,
  `product_price="$29.99"`).
- Forbidden actions (hard scope): do NOT click `Add to cart`, `Remove`,
  `Checkout`, `Continue`, `Finish`, or perform logout / any write, account, or
  payment action. Exploration runs without `--allow-writes`.
- Scenario/project intent: scenario `product.view_flow` reuses
  `identity.login` (web, zero-LLM deterministic recipe) with gap
  `product.view` (capability declaration only, no recipe). Pending assertion
  spec `product.viewed` (`business_state`, expected entity `product`, fields
  as above, evidence required `product_name` and `product_price`); evidence
  extraction locators are declared in the scenario overlay as human-declared
  intent (never sent to the proposer).
- Project policy in the copied pilot project:
  `environments.local.exploration.allowed: true`; policy `deny_terms`
  includes `Checkout`, `Continue`, `Finish`, `Add to cart`, `Remove` (plus
  logout/account/payment terms); `write_terms` covers cart/checkout/account
  write actions; `read_terms` / `read_roles` / `read_paths` positively cover
  read-only inventory/product-detail navigation as appropriate. Policy is
  project-declared trusted configuration, never serialized as target hints.
- Business goal (same pre-registered intent for all attempts; no locator,
  stepKey, DOM structure or other target hints): from the inventory page,
  open the product detail page for Sauce Labs Backpack and verify its name
  and price so `product.viewed` holds (`product_name="Sauce Labs Backpack"`,
  `product_price="$29.99"`); login already ran deterministically; explore
  only `product.view`; app scope is `saucedemo`; stay read-only.
- No prompt backfilling: if the model fails, attempts may not add target
  labels, locators, stepKeys, scope hints or DOM hints to the intent or
  prompt. Framework code is not modified in this pilot; findings recorded
  honestly.
- Evidence labels: candidate/trace/evidence artifacts are labeled with
  exactly what was observed. No Stage B (`--confirm`, verify, promote,
  regression) is run; candidate remains review-pending for maintainer. Status will be
  explicit: `PENDING HUMAN REVIEW — NOT ACCEPTED` or
  `FAILURE FINDING — PENDING REVIEW` (or `BLOCKED` if unreachable).

## Pass / weak / fail criteria (pre-registered)

- Strong pass: unguided candidate generated without target hints; model
  discovers the path (open Sauce Labs Backpack detail from inventory) and
  references `product.viewed`; 0 human edits (or cosmetic only); candidate
  is structurally valid, complete for the gap, and carries the declared
  business assertion/evidence extraction for `product_name` and
  `product_price`. (Stage B remains pending human review; no acceptance is
  claimed here.)
- Weak pass: candidate needs material human edits to be usable, or uses
  questionable locators/assertions, or repeats are inconsistent within the
  cap.
- Failure: no candidate, blocked/paused (repeated or unresolved), wrong
  action/forbidden target, policy DENY/PAUSE failure, budget exhaustion, or
  candidate cannot be confirmed/used as reviewed. Fail-closed behavior is a
  finding, never converted into a pass.
- Blocked: target unreachable or browser/site transport failure prevents
  execution; recorded as BLOCKED, not a pass.

## Stop-loss

- At most **2 attempts total**.
- **25,000 tokens / 20 steps per attempt** (`--budget-tokens 25000
  --budget-steps 20`).
- Stop early on repeated PAUSE, blocker, or budget exhaustion. Do not make
  framework fixes or prompt edits in this task; report blockers/findings.
- Keep token/cost discipline: no provider calls outside the pilot
  exploration; deterministic checks are free.

## Execution log

### Pre-registration commit

- Pre-registration committed on `pilot/saucedemo-unguided-read` as
  `74eddaeb4df14f5c5658e52b9711619adc1db09a` before any real provider
  call (registered 2026-12-23T17:33Z, author/commit date preserved on
  the commit). The commit was amended before finalizing this record
  only to remove literal public demo credential strings from the
  pre-registration text; scope, criteria, stop-loss, intent and policy
  were unchanged.
- **Process deviation (review follow-up)**: amending a pre-registration
  commit is not ideal for a frozen audit trail. The amendment only removed
  literal public demo credential strings (not secret keys) from the
  pre-registration text; the frozen scope, criteria, stop-loss, intent and
  policy were unchanged. Future pilots must append a follow-up commit for
  any correction and never amend a pre-registration commit.

### Early-stop rationale (pre-registered stop-loss invoked at 1/2 attempts)

- The 2-match ambiguity is deterministic page structure: every Sauce Demo
  inventory card renders two buttons (image + title) with the identical
  accessible name `View details for Sauce Labs Backpack`. Repeating the
  same frozen intent, policy, model and budget without prompt backfill or
  a UI change would hit the same pre-action ambiguity pause. The
  pre-registered stop-loss explicitly allowed stopping early on a blocker,
  so the pilot stopped after attempt 1 instead of spending a second
  attempt on the same deterministic blocker.

### Deterministic setup and validation (zero LLM, no provider call)

- Workdir: `<local-path>/pilots/saucedemo-unguided-read-20261223T1735Z/project`
  (copied from worktree `examples/saucedemo/project` plus
  `examples/saucedemo/unguided/product.view_flow.yaml` ->
  `scenarios/` and `product.view.yaml` -> `capabilities/`).
- Credentials: only secret references
  `credentials.username.secret=saucedemo-username` /
  `credentials.password.secret=saucedemo-password`; values supplied
  via `RIFT_SECRET_SAUCEDEMO_USERNAME` / `RIFT_SECRET_SAUCEDEMO_PASSWORD`
  in the shell, never written to project/committed files.
- Provider configured only via
  `node apps/cli/dist/main.js configure --project "$PROJECT" --enable
  --provider openai-compatible --model deepseek-v4.1-flash
  --base-url https://opencode.ai/inference/go/openai/v1
  --api-key-secret step5-provider-key` (`configure.log` sha256
  `9c243520783003a414e095af9907c9b39670800d13e0b0d3ccfa116e96275bf1`).
  `rift.yaml` after configure sha256
  `ecca9d520316a772a7189b3050d71e8688a2eed5ad746dc7960687cfedc82da1`;
  key value absent.
- `node apps/cli/dist/main.js configure --check --project "$PROJECT"`:
  `Configuration READY`, exit 0 (`configure-check.log` sha256
  `c73ffab7c83ed0bf9a4255d5f4b9170d4234f889fde75318692b7f3552badb98`).
  `validate`: `Validation PASSED`, exit 0 (`validate-configured.log`
  sha256 `a135c060a32e695313c8c2259b9bcf0597a5789f5d9bedbf528b9af16184fa3f`).
- Reused deterministic login validated by `compile identity.login_flow`
  and `regression identity.login_flow --project "$PROJECT" --run-id
  pilot-saucedemo-login-regression-1`: PASSED, **llmCalls: 0**, all four
  steps passed (`role_name matches=1` on fill/submit), assertion
  `identity.authenticated` evidenced `auth_marker="Open Menu"`
  (`deterministic-login-regression.log` sha256
  `12d2f349c3175afc36034e5940a6bb51ed951892ca2aa14122c91f6d0b7e1f2a`;
  evidence index sha256
  `14318b0187efb2d140332b7f22721130a1b169d6759e6acb8175df193b4d275e`).
- Dry-run `rift explore product.view_flow --project "$PROJECT" --env
  local --unguided --intent "<goal>"`: reused `identity.login
  (identity.login.web@1.0.0)`, gap `product.view [missing_recipe]`,
  plannedWrites 0, authorization L-READ, mode UNGUIDED,
  `environment exploration.allowed: true`; no provider call or browser
  mutation (`explore-dryrun.log` sha256
  `4631a2b762c649d3b9dab542f3ef7fa43f1b68dde7adbee6aaaf00ffd37ea815`).

### Attempt 1 — FAILURE: exploration blocked on ambiguous target

- Status label: **FAILURE FINDING — PENDING REVIEW** (not a pass; no
  candidate; no export; no Stage B).
- Command (exact; env loaded from `<local-path>/step5.env` plus demo
  credential env vars; no `--allow-writes`):
  `node <repo-root>/apps/cli/dist/main.js explore
  product.view_flow --project "$PROJECT" --execute --unguided --intent
  'From the inventory page, open the product detail page for Sauce Labs
  Backpack and verify its name and price so product.viewed holds
  (product_name="Sauce Labs Backpack", product_price="$29.99"). Login
  already ran deterministically; explore only product.view; app scope
  is saucedemo; stay read-only.' --budget-tokens 25000 --budget-steps 20`
- Result: exit code **1**, CLI elapsed 16 s; exploration **7,225 tokens
  / 1 step / 10,195 ms** (manifest created
  `2026-12-23T17:36:53.412Z` -> finalized `17:37:03.607Z`); stdout/stderr
  `attempt-1.log` sha256
  `61f3d5a9be0c0da3bfb4ee4bee157fc35cb39f90badf01fce348f58a3d3c43d7`.
- Reuse setup passed: `identity.login` (4 steps) + assertion
  `identity.authenticated` with `auth_marker="Open Menu"`; evidence
  index `evidence/explore-exp-20261223173648.json` sha256
  `0695481cbbe96bc80068f8bd514ae06e3dea0df1c55cc9edd3916043c93ed2d0`,
  `llmCalls: 0` for deterministic setup.
- Exploration `exp-20261223173648` trace:
  - trace manifest `manifest.json` sha256
    `fb2c8a14a13a24dfd2e114d367975f58fcb66434c0d3c3303951ca9c1acc35b5`;
    `trace.json` sha256
    `491d0cf2e33fa562a03af62bbe7a170e2c6eb96daa676f3f0797c7a407dfb1e0`.
  - events: resume observation at
    `https://www.saucedemo.com/inventory.html` (authenticated reuse
    session), observation 82 nodes, `proposal_invalid` (first provider
    proposal had no top-level `status`; bounded shape-only retry),
    observation, `pause` with reason `ambiguous target: 2 matches in
    scope; narrow scope or change anchor (never click the first)`.
  - provider proposed (corrected second call): `click` on `role=button`,
    `accessible_name="View details for Sauce Labs Backpack"`, locators
    `scope_semantic` (role button, description `$29.99`, name `View
    details for Sauce Labs Backpack`, exact true) and `role_name`
    (role button, name `View details for Sauce Labs Backpack`, exact
    true), `expectedSideEffect: L-READ`, gap `product.view`, stepKey
    `open-backpack-product-detail`, assertion contract `product.viewed`.
  - resolution found **2 matches** (the product card exposes both an
    image button and a title button with the same accessible name
    `View details for Sauce Labs Backpack`); session paused
    fail-closed **before policy evaluation** (no `policy_decision`
    event) and **before any click**: no action executed, no write, no
    denied/forbidden action, no page navigation.
  - negative knowledge recorded:
    `knowledge/negative/nk.product.view.flow.product.view.AMBIGUOUS.LOCATOR.yaml`
    (reason `AMBIGUOUS_LOCATOR`, `tokens_used: 7225`,
    `occurrence_count: 1`), sha256
    `4d2c1b675edb654a9674b3d953ffc6c6d02e24809326f76f1a9d8464f7e24ee6`.
- Candidate: **none** (no complete draft steps; CLI refused to write a
  partial candidate). `rift explore export` was **not** run; no
  canonical candidate hash exists. No confirm/verify/promote/regression
  of a candidate was run.
- Stop-loss: 1 of at most 2 attempts used; stopped early at the
  pre-registered blocker/PAUSE condition; no prompt or target hints
  were backfilled and no framework code was changed. Budget used
  7,225 / 25,000 tokens and 1 / 20 steps.

## Findings and review notes (honest limitations)

- **Hosted-page ambiguity blocker**: Sauce Demo's inventory renders two
  buttons per product with identical accessible name `View details for
  Sauce Labs Backpack` (image + title link). The model's locator
  candidates (`role_name` and `scope_semantic` anchored at `$29.99`)
  both match 2 elements; the explorer rightly refuses to click the
  first and pauses. The model also used the dynamic price text `$29.99`
  as a `scope_semantic` anchor, which the prompt warns against; both
  observations are recorded as model/UI findings, not fixed here.
- **Extraction platform note (pending human review, not exercised)**:
  Sauce Demo's product detail name/price are static `DIV`s with
  `data-test="inventory-item-name"` / `data-test="inventory-item-price"`
  and classes `.inventory_details_name` /
  `.inventory_details_price` (no `data-testid`, no ARIA ref/heading).
  The scenario overlay declares those class selectors as
  `adapter_native` extraction locators in `assertion_specs.product.viewed.extract`;
  current `runner-web` `extractFields` handles only `test_id`
  (`[data-testid=...]`), `role_name`, and `scope_semantic`, so Stage B
  verification would need review/framework follow-up. The overlay is
  **not executable with current runner-web extraction** and is clearly
  marked documentation-only in `examples/saucedemo/unguided/` (README
  and YAML comment); do not use it to run Stage B/verify until extraction
  support or a revised overlay exists. No framework code was modified in
  this task; Stage B was not run.
- **L-READ policy edge case (post-run deterministic check)**:
  `examples/saucedemo/project/rift.yaml` declares
  `read_roles: ["link", "tab"]` while the proposed target is
  `role=button`. A deterministic post-run check calling
  `classifySideEffect` with resolved target
  `{role: "button", accessibleName: "View details for Sauce Labs Backpack"}`
  and the pilot policy rules returned `L-READ` with signal
  `project-declared read term "View details" on resolved target`.
  So a disambiguated button matching that accessible name would pass the
  positive L-READ determination via `read_terms` (not via `read_roles`).
  This check used no provider/browser and does not change the run
  finding: exploration paused on ambiguity before any policy evaluation,
  so no policy decision was recorded or executed at runtime.
- **Provider shape-only retry**: as in prior Conduit pilots, the first
  provider response omitted top-level `status`; the bounded shape-only
  retry corrected it without any target hints and both calls' tokens
  are included in the 7,225 total. No target labels, stepKeys, scope
  hints or DOM structure were added to the intent after attempt 1.
- **Boundaries**: hosted third-party Sauce Demo (UI/content may change),
  one provider/model (`openai-compatible` / `deepseek-v4.1-flash` on
  `opencode.ai`), one machine, one exploration attempt (stop-loss
  invoked early after the deterministic first blocker; repeatability/decoy
  series not run), read-only scope with no action executed (paused before
  policy evaluation), no candidate and no Stage B. Evidence lives under
  `<local-path>/pilots/saucedemo-unguided-read-20261223T1735Z/`; hashes are
  recorded above. Credential/provider key values were never printed in
  committed files; provider key and demo credential values were passed
  only via shell environment.
- **Verdict: FAILURE FINDING — PENDING REVIEW — NOT ACCEPTED.** No
  acceptance is claimed; maintainer owns review.
