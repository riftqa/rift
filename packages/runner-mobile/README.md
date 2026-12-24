# @rift/runner-mobile

Mobile adapter over the agent-device CLI subprocess (`mobile.agent-device`,
RFC §6.6, Phase 5; no SDK dependency). Semantic locators are
uniqueness-checked from a snapshot **before** acting — ambiguity fails the
step with `AMBIGUOUS_LOCATOR`, it never presses the first match
(RFC §4.4/G1). Scoped steps use `snapshot --scope <container>` and/or the
nodes' container field; the locator actually used, its in-scope match count
and the global match count are recorded on the step result. A scoped-unique
element whose bare selector still matches several elements globally is
pressed/filled by its runtime snapshot `@ref`, never by the ambiguous
selector (and the step refuses if the snapshot carried no ref).

Status: Phase 5 implemented against the verified agent-device 0.22.6 CLI
surface (`--version`, `devices --json`, global flags after the subcommand:
`--session/--platform/--device/--udid/--serial/--json`, `open`,
`snapshot -i --json [--scope …]`, `press/fill <selector> --settle`,
`get text <selector>`, `screenshot [path]`, `close`; selector terms
`key=value` such as `role=button label="Continue"`, `id="submit"`).

## Honest unverified note

No real device run has been performed: the development sandbox has no
Mac/Xcode iOS Simulator and no Android emulator/device (`devices --json`
returned an empty list). The exact snapshot JSON tree shape is therefore
unverified, so snapshot parsing is deliberately tolerant (recursive
collection from `nodes`/`elements`/`refs`/`tree`/`children`/`items`, common
field spellings) — see the caveat on `parseSnapshotNodes`. CI coverage runs
against the deterministic fake fixture
`tests/fixtures/fake-agent-device.mjs`, which simulates the demo-shop app
(including two 提交订单 buttons in different containers). Re-verify the
snapshot shape and selector behaviour on a real simulator/emulator before
trusting a green run on hardware.

## Real-device prerequisites

- **iOS**: a Mac with Xcode and a booted iOS Simulator, a physical iPhone,
  or a cloud Mac/simulator service. Local iOS simulation effectively
  requires macOS + Xcode (agent-device ships no simulator of its own);
  Linux hosts can only dispatch to a Mac pool or cloud runners.
- **Android**: an emulator or physical device reachable via `adb`
  (`adb devices` lists it), with the app installed.
- `agent-device` on PATH (or `RIFT_AGENT_DEVICE_BIN` pointing at it);
  `agent-device devices --json` should list the target before a run.
  Healthcheck reports the binary version plus the listed device count; a
  zero count is reported honestly but does not fail the healthcheck (the
  device may be selected/booted later), while a non-runnable binary does.

Device selection comes from adapter options or the environment profile via
`RunnerContext.platform` / `RunnerContext.device`
(`{platform, id, serial, udid, app}`), passed through as
`--platform ios|android` plus `--udid` (iOS), `--serial` (Android) or
`--device`. `open` steps resolve the app from `action.app`, adapter option
`app`, `device.app`, then `scope.app`, with `action.url`/`action.path` as an
optional deep-link second argument.

## Environment variables

- `RIFT_AGENT_DEVICE_BIN` — agent-device binary path (default
  `agent-device`).
- `RIFT_LOCATE_TIMEOUT_MS` — how long to poll snapshots for a unique match
  before `LOCATOR_NOT_FOUND` (default 5000).
- Secret values are resolved from the environment variables named by
  `RunnerContext.secretRefs` at fill time and scrubbed from errors,
  evidence snapshots and logs (RFC §12.2); recipes only carry references.
- `FAKE_AGENT_DEVICE_STATE_DIR` — state/log directory for the fake fixture
  in tests (default: a `rift-fake-agent-device` dir under the OS tmpdir).

## Capabilities

`semantic_locator`, `screenshot`, `device`: true. `trace`,
`network_capture`, `video_recording`, `parallel_execution`: false.
Evidence per run: final screenshot plus final snapshot (text + JSON) in the
run artifacts directory, referenced with SHA-256 via `@rift/evidence`.
