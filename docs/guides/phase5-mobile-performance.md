# Phase 5 — Mobile, Performance & cross-platform (RFC §16)

Phase 5 extends the same Scenario → Capability → Recipe model to mobile and
performance. The acceptance bar (RFC §16): the same Capability owns
multi-platform Recipes and shares business semantics and Assertion Contracts.

## Mobile adapter (`packages/runner-mobile`)

iOS/Android recipes are ordinary recipes with `platform: ios|android`; steps
carry semantic locators (role + accessible name, test_id) exactly like Web:

```yaml
- step_key: checkout.submit_order
  scope: { app: demo-shop, page: checkout, container: order-summary }
  semantic: { role: button, accessible_name: 提交订单, purpose: … }
  locator_candidates:
    - { strategy: role_name, role: button, name: 提交订单, exact: true }
  action: { kind: click }
```

- The adapter invokes the **agent-device CLI as a subprocess**
  (`RIFT_AGENT_DEVICE_BIN`, default `agent-device`); no SDK dependency
  (RFC risk table: upstream breaking changes stay behind the adapter).
- Locators are **counted from a snapshot before acting** (RFC §4.4/G1):
  duplicates in scope fail with `AMBIGUOUS_LOCATOR`; the adapter never taps
  the first match. `scope.container` narrows via `snapshot --scope`.
- Fill values come from secret references resolved from the environment and
  are scrubbed from errors/logs (§12.2).
- Evidence: final screenshot + accessibility snapshot under
  `.rift/runs/<runId>/`, indexed with SHA-256 in `evidence/`.
- Device selection comes from the environment profile:

```yaml
environments:
  ios-sim:
    baseUrl: http://127.0.0.1:4173
    device: { platform: ios, app: com.example.demo-shop }   # + udid/id
  android-emu:
    baseUrl: http://127.0.0.1:4173
    device: { platform: android, app: com.example.demoshop } # + serial
```

### Real-device prerequisites (honest boundary)

- **iOS**: a Mac with Xcode (iOS Simulator) or a cloud device provider.
  Linux cannot run the iOS Simulator; a Linux CI can only dispatch to a
  Mac pool / cloud. Not yet verified on a real iOS device or simulator.
- **Android**: an emulator or physical device reachable via adb (install
  platform-tools only, not Android Studio). Some OEMs need an extra
  permission for adb installs so agent-device can install its helper
  APKs (Flyme: 手机管家 → 权限管理 → USB 安装管理).
- **Verified on a physical Android device (2026-12-22):** Meizu MX6,
  Android 7.1.1, agent-device 0.22.6 — Settings probe
  (`examples/android-device-probe/`) and the existing demo-shop Android
  recipes `checkout.happy_path` via the source-only fixture app
  (`examples/demo-shop/android-fixture/`) both passed; record
  `docs/acceptance/mobile-real-device.md`, **ACCEPTED, declared by maintainer
  2026-12-23** (Android 7.1.1 Meizu MX6 evidence only). The real
  snapshot payload is a flat `data.nodes` tree with `kind` (semantic
  role) and `type` (widget class); the adapter prefers `kind`, requests
  the full tree (not `-i`, which drops non-clickable headings/static
  text), matches package-qualified `pkg:id/name` test ids by suffix, and
  extracts fields from the resolved `@ref`. `scope.container` is verified
  on device (`login-form` / `product-apple` / `order-summary`), and the
  real-device `scope_semantic` positive path is verified through the
  fixture probe (`examples/demo-shop/android-fixture/probes/`: flat full
  snapshot repeating-unit anchors 苹果/香蕉 each act/extract on their own
  加入购物车 button; duplicate-anchor negatives remain fake/unit-only).
  iOS remains unverified. Flyme quirks: shell
  `am start` / default `agent-device open` silently fails for data apps
  (fixture runs pre-launch with `monkey`), and `screencap` returns empty
  after typing in a password-variation field (fixture keeps `密码` plain
  text for screenshot evidence).
- CI and the example use `tests/fixtures/fake-agent-device.mjs`, a
  deterministic fake of that CLI surface. Example mobile recipes keep
  `TESTED` with `provenance.source: phase5-example-fake-cli` — the
  Android fixture run is recorded evidence, not a lifecycle rewrite, and
  they are never marked STABLE automatically.

## Performance adapter (`packages/runner-performance`)

Performance recipes use `platform: performance`; steps are HTTP requests
with a load profile. Thresholds are assertions (RFC §7):

```yaml
action:
  kind: http
  http: { method: POST, path: /api/orders, expect_status: 201 }
  load:
    stages: [{ duration: 10s, target: 5 }, { duration: 20s, target: 10 }, { duration: 10s, target: 0 }]
    thresholds: { p95_ms_max: 500, error_rate_max: 0.01, min_requests: 100 }
```

- `rift compile --platform performance` writes the plan **and** a
  deterministic k6 script (`generated/<scenario>.performance.k6.js`):
  same knowledge + environment → byte-identical script, provenance header,
  secret references become `__ENV.RIFT_SECRET_<REF>` (values never embedded).
- `rift regression --platform performance` runs `k6 run --summary-export`
  (`RIFT_K6_BIN`, default `k6`), parses the summary into evidence fields
  (`perf_p95_ms`, `perf_error_rate`, `perf_requests`, …) and judges them
  with the same Assertion Contract engine (`kind: performance`).
  A breached threshold fails the run; a missing metric is missing evidence,
  never a pass.
- If k6 is not installed, healthcheck says so honestly and execution
  returns `K6_UNAVAILABLE`; compilation still works. Install k6 from
  <https://grafana.com/docs/k6/latest/set-up/install-k6/>.
  CI uses `tests/fixtures/fake-k6.mjs`; the real k6 surface
  (`k6 run --summary-export`, summary metric names) follows k6
  documentation and was not executed against a real k6 binary here.

## Cross-platform capability & assertion

`identity.login`, `cart.add_item`, and `checkout.submit_order` now own
web + ios + android + api recipes. One scenario runs per platform:

```bash
rift compile checkout.happy_path --platform ios --project examples/demo-shop/project
rift regression checkout.happy_path --platform ios --env ios-sim --project examples/demo-shop/project
rift regression checkout.happy_path --platform android --env android-emu --project examples/demo-shop/project
rift regression checkout.performance --platform performance --project examples/demo-shop/project
```

Explicit-platform plans land in `generated/<scenario>.<platform>.plan.json`
so they coexist with the default plan; `compile --check` drift-checks all
of them. The same `order.created` contract (order_id + order_status
evidence) is judged identically from Web, mobile, and API evidence (§7.2).

`rift knowledge resolve <scenario>` now prints the cross-platform coverage
matrix — per capability, which platforms are covered by a usable recipe and
which are gaps (with reason):

```text
cross-platform coverage (Phase 5):
  identity.login: web=identity.login.web(STABLE) ios=identity.login.ios(TESTED) android=… api=… performance=GAP(missing_recipe)
```

## Multi-environment & remote runner basics

Environment profiles may declare a device (above) and a remote runner
endpoint:

```yaml
environments:
  remote-example:
    baseUrl: http://127.0.0.1:4173
    runner: { endpoint: http://127.0.0.1:4173, healthPath: / }
```

`rift runner health --env remote-example` pings the endpoint. That is the
Phase 5 boundary: endpoint declaration + health. Remote/distributed
execution, scheduling, and multi-project governance are Phase 6 (§16);
regression still executes locally and says so.

Not in Phase 5: `explore` (not in RFC §16), visual regression (later
extension), dashboard/remote execution (Phase 6).
