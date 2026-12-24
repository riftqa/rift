# Phase 4 — API & data infrastructure (RFC §13, §16)

Phase 4 extends the same Scenario → Capability → Recipe model to the API
layer. The acceptance bar (RFC §16): the same business scenario can produce
evidence on different platforms, judged by one unified Assertion Contract.

## HTTP adapter (`packages/runner-api`)

API recipes are ordinary recipes with `platform: api`; each step carries
`action.kind: http` plus an `action.http` spec:

```yaml
action:
  kind: http
  http:
    method: POST
    path: /api/orders
    headers:
      authorization: "Bearer {{fields.auth_token}}"
    body: { items: [apple] }
    expect_status: 201
    extract_json:
      order_id: $.order_id
      order_status: $.order_status
    assert_json:
      $.order_status: 待支付
```

- Templates `{{fields.x}}` / `{{inputs.x}}` / `{{secret:name}}` resolve at
  run time; secret values come from the environment and are never stored,
  logged, or persisted (token/password-like evidence fields are redacted in
  the evidence index, sensitive response headers are filtered).
- Response status/body/extracted fields become `api_response` evidence
  (URI + SHA-256) under `.rift/runs/<runId>/`, indexed in `evidence/`.
- Missing extraction is an error: evidence must be real (RFC §7.4).

## Cross-platform scenarios

A scenario may pin a capability to a platform, mixing Web steps with API
verification under one contract set; extracted fields flow across adapter
segments (Web `order_id` → API `GET /api/orders/{{fields.order_id}}`):

```yaml
capabilities:
  - identity.login            # web (scenario default)
  - cart.add_item
  - checkout.submit_order
  - { id: identity.login, platform: api }
  - { id: order.verify, platform: api }
assertions: [identity.authenticated, order.created, order.api_verified]
```

`checkout.api_happy_path` reuses the same capabilities with API recipes
only and satisfies the same `order.created` contract from API evidence.
`rift regression|compile --platform api` forces a default platform.

## OpenAPI support

Put the spec at `api/openapi.yaml` (or `.json`) in the project repo.
`rift validate` and `rift api check` fail when an API recipe or fixture
references an endpoint the spec does not declare, misses a required
header/query parameter, or omits a required request body. The runner-api
package also exposes lightweight response validation (required fields +
declared types, `$ref` into `components/schemas`).

## Data factory (RFC §13.2)

Fixtures live in `fixtures/*.yaml` with version, create/cleanup HTTP specs,
and `required_fields`. Scenarios reference them:

```yaml
setup: [test.user]
teardown: [test.user]
```

Creation succeeds only when the backend returns real identifiers (every
required field extracted non-empty). Extracted fields join the run context;
teardown cleanup always runs, even when the scenario fails.

Cleanup steps accept `optional: true` (a failure does not fail the run)
and `idempotent_statuses: [404]` (listed non-success statuses count as
success) so teardown can be idempotent. Failed HTTP steps record
`http_error_status` and a capped, redacted `http_error_body` evidence
field that `rift diagnose` reads for DATA_ISSUE attribution; the web
runner also records `page_error_text` for matching page error lines and
captures the last failing Fetch/XHR network response (HTTP >= 400) as
capped, redacted `http_error_status` / `http_error_body` fields even
when the page crashes or hides the error. Web recipe fill values can
template fixture/extracted fields with `{{fields.name}}` or reference
them with `value_from: { field: name }`; a missing template/field fails
the step closed.

## Mock record / replay (RFC §13.3)

```bash
rift mock record --target http://127.0.0.1:4173 --store mocks/payment.json --port 4180
rift mock replay --store mocks/payment.json --port 4180
rift mock check  --store mocks/payment.json
```

Record proxies to the target and persists request/response fixtures keyed
by a SHA-256 of the request contract (method+path+query+body). Replay is
deterministic and offline; an unrecorded or changed request contract
returns an explicit `MOCK_STALE` error (HTTP 502) instead of silently
passing, and a hand-edited store fails `mock check`.

## Example

`examples/demo-shop/serve.mjs` now serves the Web UI plus a tiny JSON API
(login, cart, orders, test-user factory, payment status) on one port:

```bash
node examples/demo-shop/serve.mjs 4173 &
RIFT_AGENT_BROWSER_BIN=$PWD/tests/fixtures/fake-agent-browser.mjs \
RIFT_SECRET_DEMO_USERNAME=demo-user RIFT_SECRET_DEMO_PASSWORD=<secret> \
node apps/cli/dist/main.js regression checkout.api_happy_path --project examples/demo-shop/project
node apps/cli/dist/main.js regression checkout.cross_validated --project examples/demo-shop/project
node apps/cli/dist/main.js regression checkout.with_factory --project examples/demo-shop/project
node apps/cli/dist/main.js api check --project examples/demo-shop/project
node apps/cli/dist/main.js mock check --store examples/demo-shop/project/mocks/payment-status.json
```

Not in Phase 4: `explore` (not in RFC §16), mobile/performance (Phase 5).
