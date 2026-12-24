# demo-shop Android fixture (`com.example.demoshop`)

Minimal native Android app mirroring `examples/demo-shop/` so the existing
Phase 5 Android recipes can run on a real device. It is test-fixture code,
not a production app, and it is built with only Android SDK command-line
tools (no Gradle/Android Studio).

## What it implements

A single `MainActivity` with the same states and labels as the web
fixture (`index.html` / `app.js`):

- **Login**: heading `登录`, container `login-form` with `用户名`/`密码`
  fields and `登录` button (`login-submit`). `demo-user` / `demo-pass`
  transitions to home; otherwise shows `用户名或密码错误`.
- **Home**: `商品列表`, container `product-apple` (button `加入购物车`,
  `add-apple`) and `product-banana` (same button name, `add-banana`),
  cart count (`cart-count`), last-added product (`last-added`, 苹果/香蕉),
  `去结算` (`go-checkout`), `我的订单`.
  A `session-user` text shows the logged-in user (`demo-user`).
- **Checkout**: `确认订单`, container `order-summary` with `summary-count`
  and `提交订单` (`checkout-submit`), plus a footer container
  `checkout-footer` with a second same-name `提交订单` that only shows
  `请在订单汇总区域确认提交` and never creates an order.
- **Confirmation**: heading `订单已创建`, `order-id`
  (`ORD-20261219-001`), `order-status` (`待支付`), `查看订单`.
- **Orders**: `我的订单`, `orders-count`, seeded historical order item.

The recipes use web-style hyphenated test ids/containers (`login-form`,
`login-submit`, `order-id`, ...). Android resource names cannot contain
hyphens, so each view reports the same fully-qualified
`com.example.demoshop:id/<id>` spelling a resource id would have through
an accessibility delegate (`AccessibilityNodeInfo.setViewIdResourceName`).
The package, activity, labels and interactions are real native Android
widgets.

## Build

Requires JDK 17 (or a `JAVA_HOME` with `javac`/`keytool`) and Android SDK
platform + build-tools packages, e.g.:

```bash
sdkmanager "platforms;android-33" "build-tools;33.0.2"
JAVA_HOME=/path/to/jdk17 ANDROID_HOME="$HOME/Library/Android/sdk" \
  bash examples/demo-shop/android-fixture/build.sh
```

`build.sh` outputs `build/demo-shop-android-fixture.apk`; the debug keystore
is kept in `.build/` (both ignored by git) so rebuilds can be installed
with `adb install -r`.

## Run the real-device regression

```bash
adb install -r examples/demo-shop/android-fixture/build/demo-shop-android-fixture.apk
adb shell am force-stop com.example.demoshop
# Flyme quirk (see below): pre-launch the app with monkey/launcher.
adb shell monkey -p com.example.demoshop -c android.intent.category.LAUNCHER 1
sleep 1
cp -R examples/demo-shop/project /tmp/demo-shop-android && rm -rf /tmp/demo-shop-android/.rift
RIFT_SECRET_DEMO_USERNAME=demo-user RIFT_SECRET_DEMO_PASSWORD=demo-pass \
  node apps/cli/dist/main.js regression checkout.happy_path \
    --project /tmp/demo-shop-android --platform android --env android-emu \
    --run-id mobile-demo-shop-final-2
```

The example project is copied so the canonical project's `.rift/` state and
evidence stay untouched.

## Recorded result (2026-12-22)

Device: physical Meizu MX6, Android 7.1.1 (API 25), Flyme, connected over
adb; `agent-device` 0.22.6. Latest run `mobile-demo-shop-final-2`:

- **PASSED**, 8/8 steps, both assertions PASSED, `llmCalls: 0`.
- Fields: `session_user_id="demo-user"`, `summary_count="1"`,
  `order_id="ORD-20261219-001"`, `order_status="待支付"`.
- Scope disambiguation is real: `cart.add_apple` and
  `checkout.submit_order` each counted `matches=1` inside their container
  with `globalMatches=2` (two `加入购物车` buttons / two `提交订单`
  buttons in different containers).
- Evidence index: `evidence/mobile-demo-shop-final-2.json` sha256
  `33ba74554edcad416a3b0822a302b0d6597c4db1771b604b10d91d0a333ca894`
  (screenshot + snapshot files SHA-256 referenced). The earlier
  `evidence/mobile-demo-shop-final-1.json` sha256 `8ac0634a…` is kept for
  the fixture revision before the `last-added` row was added.
- Baseline observation: `observations/mobile-demo-shop-1.json` sha256
  `ce115c01429d5605a55d27c6cb789734b20f7c8c7fb187063929a1ca6f1cbda9`
  contains the same 8 passing steps and fields, but the run is `FAILED`
  with no evidence: after typing in a password-variation field Flyme
  makes `screencap` return empty and agent-device rejects the screenshot
  (`Screenshot data does not contain a valid PNG header`).

## Real-device `scope_semantic` probe (`probes/`)

`probes/` holds overlay assets (kept outside `examples/demo-shop/project`
so canonical knowledge is unchanged) for capability `probe.cart_semantic`:
two `scope_semantic` clicks with exact anchors `苹果` then `香蕉` targeting
the repeated `加入购物车` button, extracting `last-added` and `cart-count`
after each click.

```bash
cp -R examples/demo-shop/project /tmp/demo-shop-semantic && rm -rf /tmp/demo-shop-semantic/.rift
for d in capabilities recipes assertions scenarios; do
  cp -R examples/demo-shop/android-fixture/probes/$d/. /tmp/demo-shop-semantic/$d/
done
adb shell am force-stop com.example.demoshop
adb shell monkey -p com.example.demoshop -c android.intent.category.LAUNCHER 1
RIFT_SECRET_DEMO_USERNAME=demo-user RIFT_SECRET_DEMO_PASSWORD=demo-pass \
  node apps/cli/dist/main.js regression probe.cart_semantic \
    --project /tmp/demo-shop-semantic --platform android --env android-emu \
    --run-id mobile-scope-semantic-2
```

Run `mobile-scope-semantic-2`: **PASSED**, 6/6 steps (login + 2 anchor
clicks), both assertions PASSED, `llmCalls: 0`; each `scope_semantic`
step `matches=1`; fields `apple_last_added="苹果"`,
`apple_cart_count="1"`, `banana_last_added="香蕉"`,
`banana_cart_count="2"`. This proves the first anchor clicked apple, not
banana, and the second clicked banana, not apple, using the resolved
runtime `@ref` on a real flat full snapshot (repeating-unit rule).
Evidence: `probes/evidence/mobile-scope-semantic-2.json` sha256
`e5b4dae8a433643dbb54fb902839009b7e55e189fd57e2abae2106c039c31056`.

## Device quirks and fixture choices (honest boundaries)

- **Flyme blocks shell `am start`** for third-party/data apps (returns
  `Status: ok` but nothing launches, `agent-device open` stays on the
  previous screen). Tapping the launcher icon or `monkey -p ... -c
  android.intent.category.LAUNCHER 1` launches normally. The run above
  pre-launched with `monkey`; on standard Android `agent-device open`
  launches the app directly.
- **Screenshot blocked after a password field**: Flyme returns empty PNG
  data from `screencap` after typing into an `EditText` with
  `TYPE_TEXT_VARIATION_PASSWORD`, even after the keyboard is dismissed and
  after navigating within the same Activity. The baseline run above still
  logged in with the masked password field (all 8 steps passed) but could
  not capture evidence. The fixture keeps `密码` as a plain text field
  (still filled from the `demo-password` secret) so screenshot evidence
  works; the masked-password screenshot path remains untested on this
  device.
- Single physical Android 7.1.1 device, one canonical scenario
  (`checkout.happy_path`) plus one `scope_semantic` probe scenario, no
  repeated N× run. iOS, other OEM/Android versions and negative
  duplicate-anchor `scope_semantic` cases remain unverified on real
  hardware (duplicate-anchor fail-closed is covered by fake/unit tests).
  Example recipes keep their `phase5-example-fake-cli` provenance; this
  record does not change their lifecycle to `STABLE` or declare
  acceptance (maintainer decides).
