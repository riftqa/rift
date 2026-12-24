# Android physical-device probe (2026-12-22)

Purpose: exercise `packages/runner-mobile` against a real Android device
through `agent-device` 0.22.6. This closes the "no real device run" gap for
the mobile adapter without pretending the fake-tested `examples/demo-shop`
Android recipes are real-device verified (there is still no
`com.example.demoshop` APK in the repository).

## Device / host

- Physical **Meizu MX6**, Android **7.1.1** (API 25), `arm64-v8a`, Flyme.
- macOS 14.8.9 (Intel), Node 24, `adb` from Android platform-tools 37.0.3
  (`brew install --cask android-platform-tools`), `agent-device` 0.22.6.
- Device serial is intentionally omitted from the committed project; with
  one Android device attached `agent-device --platform android` selects it.
  Add `serial: <adb serial>` to the environment locally when several
  devices are connected.

### Device-side setup notes (Flyme)

1. Enable Developer options → **USB debugging**, connect USB in file
   transfer mode, approve the RSA prompt, confirm `adb devices -l` lists
   the device.
2. `agent-device` installs its own helper APKs (`snapshot-helper`,
   `ime-helper`). On this Flyme device `adb install` first failed with
   `INSTALL_FAILED_USER_RESTRICTED`. Allowing the helper in
   **手机管家 (Security) → 权限管理 → USB 安装管理** (enable
   `Agent Device Snapshot Helper` or turn off USB-install monitoring)
   fixed it. No Xcode/Android Studio is required.

## Probe project

`project/` is a self-contained RIFT project targeting the built-in
`com.android.settings` app (deterministic after
`adb shell am force-stop com.android.settings`).

Recipe `settings.display_probe.android`:
`open` Settings → assert/extract home title, search bar and `test_id`
search hint → click `显示和亮度` → assert/extract display title and
`护眼模式` → click the toolbar `ImageButton` (`转到上一层级`) → click the
search bar → assert/extract the `SearchEditText` (`text-field`) → `fill`
`护眼` and extract it → back to home.

```bash
adb shell am force-stop com.android.settings
node apps/cli/dist/main.js validate examples/android-device-probe/project
node apps/cli/dist/main.js regression settings.real_device_smoke \
  --project examples/android-device-probe/project \
  --platform android --env android-real --run-id mobile-real-probe-2
```

## Recorded result

- **Real-device regression `mobile-real-probe-2`: PASSED**, `llmCalls: 0`,
  all 9 steps `PASSED`, contract `settings.display_ready` PASSED.
  Evidence fields: `home_title="设置"`, `search_bar="搜索设置"`,
  `search_id_hint="搜索设置"`, `display_title="显示和亮度"`,
  `eye_care_label="护眼模式"`, `home_title_after_back="设置"`,
  `search_field="搜索"`, `search_query="护眼"`,
  `home_title_final="设置"`.
  Evidence index: `evidence/mobile-real-probe-2.json` (sha256
  `3b763fd9cfe2bfb4bc6786ded388693239f154d46e72266792f4b6559c821c04`).
- **Before/after fix:** the pre-fix baseline run
  (`observations/mobile-real-probe-baseline-1.json`, sha256
  `586a06c1a26651cec6a74f8a69422eaba90c442e224d4491a446c83b37defecc`)
  passed the `static-text` steps but failed `settings.back_home` with
  `LOCATOR_NOT_FOUND`: the real snapshot reports the toolbar
  `ImageButton` as `type: android.widget.ImageButton`, `kind: button`,
  and the pre-fix parser used `type` (normalized `imagebutton`) instead
  of `kind`. The same applies to the Meizu
  `com.meizu.common.widget.SearchEditText` (`kind: text-field`).
  `runner-mobile` now prefers `role`/`kind` and falls back to `type`.
- **Real-device fail-closed negative `mobile-real-ambiguous-1`:
  FAILED as expected** with `AMBIGUOUS_LOCATOR` and zero clicks:
  `role=static-text name="关闭"` matched 2 elements (护眼模式 and
  夜间模式 summaries) on the display page; the adapter refused to press
  the first match. Evidence index:
  `evidence/mobile-real-ambiguous-1.json` (sha256
  `2a27ec544403c7d6497877cd45d9ed4f7bb51279c37fa5b21bd29ffa52537831`).
  Negative assets live in `negative/` (not in `project/` so normal
  regressions do not include an expected failure); copy them into a
  project copy to rerun.

Observed real snapshot shape (agent-device 0.22.6): flat
`{success:true,data:{nodes:[{index,type,kind,label,value,identifier,
rect,parentIndex,ref,...}], appBundleId, snapshotQuality:...}}`; node
semantic roles live in `kind` (`text`, `text-field`, `button`, `group`,
`list`, `switch`, ...) while `type` is the Android/OEM widget class.
`snapshot --json` refs are plain `eN`; `get text 'role=text-field
label="搜索"'` and `fill ... --settle` worked on the device.

## Boundaries

- One physical Android 7.1.1 device, one system Settings probe scenario
  with device-specific Chinese Flyme labels (not a portable app recipe);
  no repeated N× regression and no `examples/demo-shop` APK.
- `scope.container` / `scope_semantic` / iOS lookups were not exercised
  in this Settings probe; the later `examples/demo-shop/android-fixture/`
  runs verify real-device `scope.container` and the positive
  `scope_semantic` path. The parser remains tolerant for iOS/other shapes.
- Example mobile recipes remain `TESTED` with fake provenance, never
  `STABLE`; this probe does not claim acceptance.
