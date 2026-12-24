# Mobile real-device validation — Android physical device (2026-12-22)

Status: **ACCEPTED — declared by maintainer 2026-12-23.** This record
covers real-device runs of the mobile adapter (`packages/runner-mobile`,
`mobile.agent-device`) against `agent-device` 0.22.6: a system Settings
probe and the `examples/demo-shop` Android recipes via a committed
fixture app. Acceptance applies to the recorded Android 7.1.1 Meizu MX6
evidence and explicit boundaries below; iOS and the listed gaps remain
unverified.

## Environment

- Physical **Meizu MX6**, Android **7.1.1** (API 25), `arm64-v8a`,
  Flyme; connected over USB to the MacBook Air (macOS 14.8.9, Intel).
- `adb` from Android platform-tools 37.0.3 (Homebrew cask), Node 24,
  `agent-device` 0.22.6.
- Device-side setup: USB debugging enabled; Flyme blocked helper APK
  installation with `INSTALL_FAILED_USER_RESTRICTED` until
  **手机管家 → 权限管理 → USB 安装管理** allowed
  `Agent Device Snapshot Helper`.
- The project environment omits the personal device serial; with one
  Android device attached `agent-device --platform android` selects it.

## What ran

Probe project: `examples/android-device-probe/` (system
`com.android.settings`; no demo-shop APK exists in the repo). Scenario
`settings.real_device_smoke` with recipe
`settings.display_probe.android` and contract `settings.display_ready`:

1. `open` `com.android.settings`
2. assert/extract Settings home title, search bar, `test_id` search hint
3. click `显示和亮度` (role `static-text`, unique)
4. assert/extract display title and `护眼模式`
5. click the toolbar `ImageButton` `转到上一层级` (role `button` from
   `kind`, not widget class)
6. click `搜索设置`
7. assert/extract the Meizu `SearchEditText` (role `text-field`)
8. `fill` `护眼` and extract the query
9. click back to the Settings home screen and extract the title

## Results

| Run | Result | Evidence |
|---|---|---|
| `mobile-real-probe-baseline-1` (pre-fix) | **FAILED** at `settings.back_home` `LOCATOR_NOT_FOUND` after 4 passed steps | `examples/android-device-probe/observations/mobile-real-probe-baseline-1.json` sha256 `586a06c1a26651cec6a74f8a69422eaba90c442e224d4491a446c83b37defecc` |
| `mobile-real-probe-2` (fixed) | **PASSED**, 9/9 steps, contract PASSED, `llmCalls: 0` | `examples/android-device-probe/evidence/mobile-real-probe-2.json` sha256 `3b763fd9cfe2bfb4bc6786ded388693239f154d46e72266792f4b6559c821c04` |
| `mobile-real-ambiguous-1` (negative) | **FAILED as expected** `AMBIGUOUS_LOCATOR`, 2 matches for `关闭`, zero clicks | `examples/android-device-probe/evidence/mobile-real-ambiguous-1.json` sha256 `2a27ec544403c7d6497877cd45d9ed4f7bb51279c37fa5b21bd29ffa52537831` |

Evidence fields extracted from the real device in the passing run:
`home_title="设置"`, `search_bar="搜索设置"`,
`search_id_hint="搜索设置"`, `display_title="显示和亮度"`,
`eye_care_label="护眼模式"`, `home_title_after_back="设置"`,
`search_field="搜索"`, `search_query="护眼"`,
`home_title_final="设置"`. The evidence index references a real
`final.png`, `final.snapshot.txt` and `final.snapshot.json` with SHA-256.

## Finding and fix

The real agent-device 0.22.6 Android payload is a flat
`{success:true,data:{nodes:[{index,type,kind,label,value,identifier,
rect,parentIndex,ref,...}],appBundleId,...}}`. Semantic roles are in
`kind` (`text`, `text-field`, `button`, ...), while `type` is the
Android/OEM widget class (`android.widget.ImageButton`,
`com.meizu.common.widget.SearchEditText`). The adapter previously read
only `role`/`type`, so `role: button` or `role: text-field` recipes did
not match those real nodes. `runner-mobile` now prefers `role`/`kind`
and falls back to `type`; a unit test pins the recorded node shape.
`get text`, `fill ... --settle`, refs, screenshot and snapshot evidence
all worked over the real adb/agent-device path.

## Demo-shop Android recipes on the physical device (addendum, 2026-12-22)

A minimal native fixture app is now committed as source only under
`examples/demo-shop/android-fixture/` (`com.example.demoshop`; built
with SDK command-line tools, no Gradle; APK not committed). It mirrors
the web fixture's login / product list / checkout / confirmation states
and reports the recipe test ids through an accessibility delegate
(`com.example.demoshop:id/<hyphenated-id>`), so the existing
`examples/demo-shop/project` Android recipes run unchanged.

Run `mobile-demo-shop-final-2` on the same physical Meizu MX6 (latest
fixture, after adding `last-added` for the `scope_semantic` probe):

- **PASSED**, 8/8 steps (`identity.login.android`, `cart.add_item.android`,
  `checkout.submit_order.android`), both business-state assertions PASSED,
  `llmCalls: 0`.
- Fields: `session_user_id="demo-user"`, `summary_count="1"`,
  `order_id="ORD-20261219-001"`, `order_status="待支付"`.
- Scope disambiguation is real on device: `cart.add_apple` and
  `checkout.submit_order` each located `matches=1` inside
  `product-apple` / `order-summary` with `globalMatches=2` (two
  `加入购物车` / two `提交订单` buttons exist globally).
- Evidence index `examples/demo-shop/android-fixture/evidence/mobile-demo-shop-final-2.json`
  sha256 `33ba74554edcad416a3b0822a302b0d6597c4db1771b604b10d91d0a333ca894`
  (screenshot + snapshots SHA-256 referenced). The earlier
  `mobile-demo-shop-final-1.json` sha256 `8ac0634a…` remains for the
  prior fixture revision.
- Baseline observation
  `examples/demo-shop/android-fixture/observations/mobile-demo-shop-1.json`
  sha256 `ce115c01429d5605a55d27c6cb789734b20f7c8c7fb187063929a1ca6f1cbda9`:
  all 8 steps and fields passed, but the run is `FAILED` with no
  evidence because Flyme made `screencap` return empty PNG data after
  typing in a password-variation EditText (agent-device rejected the
  screenshot). The fixture keeps `密码` as a plain text field (still
  filled from `demo-password`) so screenshot evidence works.

Additional real-device fixes found by this run:

- Snapshot must be the full accessibility tree, not `-i`
  (interactive-only): real Android `-i` drops non-clickable headings and
  static text (`登录`, `session-user`, `order-id`, `order-status`), which
  broke recipe assertions/extraction. The Settings probe was re-run and
  still passed with full snapshots.
- Android identifiers are package-qualified (`com.example.demoshop:id/order-id`);
  `test_id` matching now also accepts the `:id/<name>` suffix, and
  field extraction reads the resolved runtime `@ref` instead of sending a
  bare `id="..."` selector that agent-device rejects.
- `scope.container` is verified on real hardware via
  `agent-device snapshot --scope login-form|product-apple|order-summary`.

Real-device `scope_semantic` probe (overlay assets
`examples/demo-shop/android-fixture/probes/`, kept outside the canonical
project): `probe.cart_semantic` reuses `identity.login.android`, then
clicks the repeated `加入购物车` button twice using `scope_semantic`
anchors `苹果` and `香蕉`, extracting `last-added` and `cart-count` after
each click. Run `mobile-scope-semantic-2`:

- **PASSED**, 6/6 steps, both assertions PASSED, `llmCalls: 0`; each
  `scope_semantic` step `matches=1` on the flat full snapshot via the
  repeating-unit rule.
- Fields: `apple_last_added="苹果"`, `apple_cart_count="1"`,
  `banana_last_added="香蕉"`, `banana_cart_count="2"` — proves each
  anchor acted/extracted on its own button through the resolved `@ref`
  (clicking the wrong repeated button would flip `last-added`).
- Evidence index
  `examples/demo-shop/android-fixture/probes/evidence/mobile-scope-semantic-2.json`
  sha256 `e5b4dae8a433643dbb54fb902839009b7e55e189fd57e2abae2106c039c31056`.

Flyme-specific run note: shell `am start` (and default `agent-device
open`) silently fails to launch third-party/data apps on this ROM;
launcher tap and `monkey -p ... -c android.intent.category.LAUNCHER 1`
work. The fixture run therefore pre-launched the app with `monkey`; on
standard Android `agent-device open` launches directly.

## Boundaries / remaining gaps

- Single physical device, Android 7.1.1 Meizu MX6, Flyme; one Settings
  probe scenario, one demo-shop scenario (`checkout.happy_path`) and one
  `scope_semantic` probe scenario; no repeated N× regression run and no
  iOS/iOS Simulator verification.
- Real-device `scope_semantic` positive path is verified; duplicate-anchor
  fail-closed and other negative cases remain covered by fake/unit tests
  only. The flat full snapshot has `parentIndex` rather than nested
  children; the parser stays tolerant for iOS/other node shapes.
- Flyme quirks mean `open` and masked-password screenshot capture are not
  representative of standard Android; the fixture app is proof-only,
  not a production app.
- Example mobile recipes remain `TESTED` with fake provenance, never
  `STABLE`. **Verdict: ACCEPTED — declared by maintainer 2026-12-23** (Android
  7.1.1 Meizu MX6 evidence only; boundaries above remain).
