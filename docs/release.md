# Release checklist — `@talonlabs/rift`

Status: **PUBLISHED** — `@riftqa/cli@0.1.0` is live on the public npm registry
(published 2026-12-24T13:39:52.850Z from `main` @
`e8d090d1ee2b6426133627a1b0ffcb1b7826451f`) under the neutral maintainer
account `riftqa-maint` / npm org `riftqa`.

The GitHub Release `v0.1.0` remains a **draft** (not published), and the
promotion article / Show HN remain **held**. `0.1.0` is immutable on npm; do
not republish it. The audit and checklist below are retained as release
evidence and as a template for future versions/patch releases.

The publishable package was renamed from `@riftqa/cli` to `@talonlabs/rift`;
repository/homepage/bugs URLs point at `https://github.com/talonlabs/rift`,
and `pnpm pack:cli` now produces `apps/cli/dist/talonlabs-rift-<version>.tgz`.
`@talonlabs/rift` is **not yet published** to npm. The published-release
evidence and pre-publish audit below record the earlier `@riftqa/cli@0.1.0`
release and are left as written. In the checklist template, package and
tarball names are updated to `@talonlabs/rift` / `talonlabs-rift-*`.

## Published release evidence (2026-12-24)

- Registry: `@riftqa/cli@0.1.0`, `dist-tags.latest: 0.1.0`; npm page
  <https://www.npmjs.com/package/@riftqa/cli>; source commit `main` @
  `e8d090d1ee2b6426133627a1b0ffcb1b7826451f`.
- Publisher identity: neutral npm account `riftqa-maint`, npm org `riftqa`;
  registry `_npmUser` and `maintainers` show `riftqa-maint`.
- Live tarball: 71 files, **268,636 bytes**; registry tarball SHA-256 matches
  the audited local artifact
  `ad08d051df330d841fdba946e5f29b925ae927d9be323c4114c3be55f871fdf9`;
  registry `dist.shasum` `6aa5ecede29e6ba46bea5209de5084a56d64c251`;
  `dist.integrity`
  `sha512-b8GwXMUwWR2+0fDe13Ku7GmjCeQnNfBp+WPvWFZAfOcyHZLNXpVp9PrDFEWkAw6F3//lNFHFMafUFL7ASq38dQ==`.
- Anonymous verification (`npm_config_userconfig=/dev/null`, official
  registry, no auth):
  - `npm view @riftqa/cli@0.1.0 name version dist-tags dist.shasum dist.integrity maintainers` → PASS (`riftqa-maint`).
  - `curl -fsS https://registry.npmjs.org/@riftqa/cli/-/cli-0.1.0.tgz` SHA-256
    matches `ad08d051…`; live tarball `package/package.json` has
    `name: @riftqa/cli`, `publishConfig.access: public`,
    `bin.rift: dist/rift.mjs`; live `package/README.md` has no pre-publish
    404/not-yet wording.
  - `npx --yes @riftqa/cli@0.1.0 --version` → `0.1.0`.
  - `npx --yes @riftqa/cli@0.1.0 doctor --json` → exit 0, `ok: true`.
  - `npx --yes @riftqa/cli@0.1.0 demo /tmp/rift-demo` → exit 0, 3/3 zero-LLM
    regressions (offline fake-tested labels; 25,456 ms in the verifier run).
  - `npx --yes @riftqa/cli@0.1.0 validate /tmp/rift-demo --quiet` → PASSED.
  - `npx --yes @riftqa/cli@0.1.0 init /tmp/my-tests --name my-project` then
    `validate` → PASSED.
- Live npx demo evidence SHA-256: run1
  `0ab621792aabb318ab54ab7710ffaf32a1f6c211d103ea73ea09470991e04dfb`,
  run2 `329c813257b20de0226f4f0274fa787a8d1aef271f281b32755d6e8cbafb66f5`,
  run3 `43f42b0714243bc9ed08b20c9d8a2107a5cad02b7042cc545404ede644a6dea8`,
  summary `2172360aa97b7f761f2549ba033a0c3a77d07080898f221f64e391acd65b0f59`.
- GitHub Release `v0.1.0` remains draft (`isDraft: true`,
  `publishedAt: null`); no `v0.1.0` git tag exists yet. Article/Show HN held.

## Pre-publish readiness audit (2026-12-24, post-rename; historical)

### Package identity and versions

- npm package: **`@riftqa/cli`**, version `0.1.0`, bin `rift` → `dist/rift.mjs`.
  The package was renamed from `@rift/cli` to align with the `riftqa` GitHub
  org; internal private workspace packages (`@rift/*`, e.g.
  `@rift/contracts`) keep their names because they are bundled into
  `dist/rift.mjs` and are never published.
- Publish artifact: **generated** directory `apps/cli/dist/package` (and the
  packed tarball `apps/cli/dist/riftqa-cli-0.1.0.tgz`); **never publish
  `apps/cli/` directly** — its `package.json` is `private: true` and uses
  `workspace:*` dependencies.
- Versions aligned at audit time: root `package.json` `0.1.0`,
  `apps/cli/package.json` `0.1.0`, `apps/cli/src/lib/version.ts` `0.1.0`.
- Generated package manifest: `name: @riftqa/cli`, `license: MIT`,
  `publishConfig: { "access": "public" }`, `bin: { "rift": "dist/rift.mjs" }`,
  `engines: { "node": ">=20" }`, **no
  runtime dependencies** (all workspace packages + `yaml` are bundled into
  `dist/rift.mjs`), repository/homepage/bugs fields point at
  `https://github.com/talonlabs/rift`.
- Repository visibility at audit time: **PUBLIC**
  (`https://github.com/talonlabs/rift`), default branch `main`.
- LICENSE: root `LICENSE` is MIT (Copyright (c) 2026 RIFT contributors),
  SHA-256 `fc0677d6deb902fc942a4e2cde24f9646a7595714e81bb7cdedca47b1a10157a`;
  the packed tarball contains a byte-identical `package/LICENSE`.
- Historical records: `CHANGELOG.md` and
  `docs/acceptance/onboarding-smoke.md` preserve earlier `@rift/cli` /
  `rift-cli-0.1.0.tgz` audit entries as historical evidence; those names are
  not current install instructions.
- **Publisher identity:** npm records the publishing account's username and
  email permanently in public registry metadata (`_npmUser` and maintainers)
  for `0.1.0`. Published from the dedicated neutral npm account `riftqa-maint`
  (not a personal account), owning the `riftqa` org/scope; see Published
  release evidence above.

### Pre-publish package-name and scope availability check (historical; before publication)

Checked against `https://registry.npmjs.org` on 2026-12-24 before publication
(machine had no npm login: `npm whoami --registry=https://registry.npmjs.org`
→ `ENEEDAUTH`; local npm config registry is `https://registry.npmmirror.com/`,
so explicit `--registry=https://registry.npmjs.org/` was required for every
registry command):

| Check | Result |
|---|---|
| `GET /@riftqa%2fcli` | HTTP **404** `{"error":"Not found"}` |
| `GET /-/org/riftqa/user` | HTTP **404** `{"error":"Scope not found"}` (scope not registered yet) |
| `GET /@rift%2fcli` | HTTP **404** `{"error":"Not found"}` |
| `GET /-/org/rift/user` | HTTP **200** `{}` (scope/org name already registered; not available) |
| `GET /-/v1/search?text=scope%3Arift` | `total: 0` (no public packages under `@rift/`) |
| `GET /rift` | HTTP **200**, unscoped `rift@0.1.2` (unrelated package, maintainer `ehesp`; unavailable) |

Interpretation (pre-publish snapshot):

- At the time of this check, `@riftqa/cli` was **not published** and the
  `@riftqa` scope was **not yet registered**. Afterward the maintainer created
  the neutral account `riftqa-maint` and org `riftqa` and published
  `@riftqa/cli@0.1.0` (see Published release evidence).
- The `@rift` scope name is already registered on npm (org endpoint behaves
  like existing orgs, unlike nonexistent names returning `Scope not found`);
  it cannot be used without ownership. Unscoped `rift` is taken by an
  unrelated package.
- No authenticated npm state existed on this audit machine; this audit
  performed no login, token creation, org creation, or registry write.
  Publication was executed later by the maintainer from the neutral account.

### `files` field and tarball audit

Generated manifest (`apps/cli/dist/package/package.json`, abbreviated):

```json
{
  "name": "@riftqa/cli",
  "version": "0.1.0",
  "license": "MIT",
  "type": "module",
  "publishConfig": { "access": "public" },
  "bin": { "rift": "dist/rift.mjs" },
  "files": ["dist", "templates", "assets", "README.md", "LICENSE"],
  "engines": { "node": ">=20" }
}
```

`pnpm pack:cli` artifact audit (2026-12-24, post-rename tree):

- Tarball `riftqa-cli-0.1.0.tgz`: **268,636 bytes**, npm reports 268.6 kB /
  71 files; SHA-256
  `ad08d051df330d841fdba946e5f29b925ae927d9be323c4114c3be55f871fdf9`
  (npm shasum/SHA-1 `6aa5ecede29e6ba46bea5209de5084a56d64c251`).
- Uncompressed `dist/rift.mjs`: 1,164,203 bytes, executable mode
  (`-rwxr-xr-x`), no runtime dependencies.
- Tarball top-level contents: `package.json` (1), `README.md` (1), `LICENSE`
  (1), `dist/` (1), `templates/` (16), `assets/` (51).
- Required assets present: `templates/default/rift.yaml`,
  `assets/demo-shop/{serve.mjs,index.html,app.js}`,
  `assets/demo-shop/step5/{checkout.refund.yaml,order.request_refund.yaml}`,
  `assets/fixtures/fake-agent-browser.mjs`.
- Audit exclusions passed: no `src/`, `tests/`, `node_modules/`, `.git/`,
  `.env*`, `.rift/` runtime evidence, `evidence/*.json`, or `.map` files in the
  tarball; secret-pattern scan found no credential-shaped strings.
- 12 `.gitkeep` placeholder files from the template/demo directories are
  intentionally included; they contain no data.
- `package/README.md` is byte-identical to `apps/cli/README.md`; the package
  README is an npm landing page with published install/demo commands
  (`npm install --global @riftqa/cli` / `npx @riftqa/cli demo`), honest
  fake-tested/real-verified boundaries, and repository/benchmark links. Root
  repository README/quickstart are synced to published npm/npx commands.
- Publish keywords do not include `playwright`; runtime browser adapter is
  `agent-browser`.

### Local tarball install + demo verification (2026-12-24, post-rename)

```bash
pnpm pack:cli
npm install --global --prefix "$TMP/prefix" \
  "$PWD/apps/cli/dist/riftqa-cli-0.1.0.tgz"
cd "$TMP"                        # unrelated cwd, outside the repository
export PATH="$TMP/prefix/bin:$PATH"
rift --version                   # 0.1.0
rift doctor --json               # exit 0, ok=true (k6 optional warning, no project)
rift demo "$TMP/demo"            # exit 0, wall 21.67 s
rift validate "$TMP/demo" --quiet   # Validation PASSED
rift doctor --project "$TMP/demo" --json  # exit 0, ok=true
```

Observed:

- `rift demo` completed in **21,164 ms** (wall 21.67 s), exit 0, labels
  `FAKE scripted provider + FAKE agent-browser fixture — offline pipeline
  walkthrough, NOT real-provider/real-browser evidence`.
- Candidate `order-request-refund-explore-exp-20261224114140`, canonical
  SHA-256
  `9ad0cf877684f9fc39f5e42cc5947e56398c0484f79c0a49fd46f2aceb15da1f`,
  lifecycle `TESTED`; G4/G6/G1/G2 passed and promoted recipe
  `order.request_refund.web@1.0.0`; 3/3 zero-LLM regressions passed.
- Evidence indexes:
  - `demo-regression-1.json` SHA-256
    `f57114668bee307c4c96a6eee96666fb09f7af5fca96e112c138ad451de28e2c`
  - `demo-regression-2.json` SHA-256
    `18cd2973f8cc407b0e3d896e2c130bab24cec46525d9093de85ed3bbb00fd27e`
  - `demo-regression-3.json` SHA-256
    `c6937e22ac21d74d0ab33cff2877d26927e51dce25095c7784e9dca8acc754a6`
  - `demo-summary.json` SHA-256
    `5c09e3606f0dcb0f5adf9a1736e16753a374327c409477e2be67c13b137d3dc0`
- Post-demo `rift doctor --project ... --json`: `ok: true` with
  `project:ok`, `project-assets:ok`, `provider:warn` (demo fake provider config
  disabled after run; `k6` optional warning).
- This pre-publish local check confirms the audited tarball installs and runs
  the full offline fake-tested loop from an unrelated directory. Registry
  delivery for `0.1.0` is verified separately in Published release evidence
  above; this remains fake-tested offline evidence, not real-provider or
  real-browser evidence.

### Repository security settings status (read-only check)

- Private vulnerability reporting: **enabled**.
- Secret scanning: **enabled**; secret scanning push protection: **enabled**.
- Dependabot security updates: disabled (optional); secret scanning validity
  checks / non-provider patterns: disabled (optional).
- Branch protection on `main`: **not configured** (`404 Branch not protected`,
  re-checked after publication); recommended hardening before the next
  release (require PR + `build` check + conversation resolution + block force
  pushes/deletions).
- Repository history is the public root commit plus PR history on `riftqa/rift`.

## Release checklist (template for future versions/patch releases; `0.1.0` already published — do not republish)

For `0.1.0` the maintainer completed the account, build/audit, publish and
anonymous-verification steps on 2026-12-24 (see Published release evidence
above). For a future version, substitute the new version where `0.1.0` is
shown and run the steps with the neutral `riftqa-maint` account.

### 0. Decisions / prerequisites

- [ ] Maintainer approves npm publishing and chooses timing; external
  announcements and GitHub Release publication remain held until then.
- [ ] Create a **dedicated neutral npm account** (non-identifying email, not a
  personal account) and enable 2FA (auth-and-writes); create/claim npm org
  **`riftqa`** with that neutral account as owner and confirm publish access.
  Keep tokens in the neutral account's npm credential store only — never in
  chat, files, shell history, or repo.
- [ ] Confirm `npm whoami --registry=https://registry.npmjs.org/` returns the
  neutral account and `npm org ls riftqa --json --registry=https://registry.npmjs.org/`
  shows owner/developer access.
- [ ] Confirm release notes/version (`0.1.0`) and whether a git tag / GitHub
  Release (currently draft) is published with npm release.

### 1. Version and preflight (on clean `main` after PR merge)

- [ ] Merge the `@talonlabs/rift` package rename; `git status` clean on `main`.
- [ ] `pnpm install --frozen-lockfile`.
- [ ] `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test` → all exit 0.
- [ ] Verify build log prints `✓ packaged @talonlabs/rift@0.1.0`.
- [ ] `pnpm demo /tmp/rift-demo-check` → exit 0 with expected fake-tested
  labels and 3/3 zero-LLM regressions.

### 2. Build and audit the release artifact

- [ ] `pnpm pack:cli` → `apps/cli/dist/talonlabs-rift-0.1.0.tgz`.
- [ ] Audit tarball contents (`tar -tzf apps/cli/dist/talonlabs-rift-0.1.0.tgz`),
  generated manifest name/bin/files, LICENSE, README, executable
  `dist/rift.mjs`, absence of source/tests/secrets/runtime evidence; record
  size and SHA-256. If a rebuild on another OS/npm version yields a different
  tar SHA-256, compare the sorted `tar -tzf` file list, `package/package.json`,
  and SHA-256 of extracted `package/dist/rift.mjs` before deciding whether
  contents actually differ (tar/gzip metadata may vary by tool version).
- [ ] Install tarball into a fresh prefix and run `rift --version`,
  `rift doctor --json`, `rift demo`, `rift validate --quiet`, and post-demo
  `rift doctor --project ... --json` from an unrelated cwd; record output and
  evidence hashes.

### 3. Publish (only after step 0–2 approval; maintainer executes account steps)

- [ ] `npm login --registry=https://registry.npmjs.org/` with the neutral
  account (browser/2FA), then `npm whoami --registry=https://registry.npmjs.org/`
  (expect the neutral account).
- [ ] Optional non-publishing check (against audited tarball):
  `npm publish --dry-run ./apps/cli/dist/talonlabs-rift-0.1.0.tgz --access public --registry=https://registry.npmjs.org/`
  (verify file list/manifest; never publish from `apps/cli/`).
- [ ] Publish the audited tarball:
  `npm publish ./apps/cli/dist/talonlabs-rift-0.1.0.tgz --access public --registry=https://registry.npmjs.org/`
  (scoped packages require `--access public`; complete 2FA if prompted).
- [ ] Confirm public anonymous access + registry metadata:
  `curl -fsS https://registry.npmjs.org/@talonlabs%2frift/0.1.0 > /dev/null` and
  `npm_config_userconfig=/dev/null npm view @talonlabs/rift@0.1.0 version dist.tarball dist.integrity --registry=https://registry.npmjs.org/`.
- [ ] Fresh-cache anonymous install smoke from an unrelated cwd/empty cache
  (using `npm_config_userconfig=/dev/null` so a logged-in `~/.npmrc` token
  cannot mask restricted access):
  `npm_config_userconfig=/dev/null npm_config_cache="$TMP/npm-cache" npm_config_registry=https://registry.npmjs.org/ npx --yes @talonlabs/rift@0.1.0 --version`
  and
  `npm_config_userconfig=/dev/null npm_config_cache="$TMP/npm-cache" npm_config_registry=https://registry.npmjs.org/ npx --yes @talonlabs/rift@0.1.0 demo "$TMP/rift-npm-demo"`
  → exit 0, fake-tested labels, expected evidence files.
- [ ] Post-publish docs PR: update README/quickstart/apps-cli/status wording
  (“not yet published” → published), add registry evidence, update release
  notes draft if needed, mark acceptance only with real published evidence.

### 4. Post-release / rollback

- [ ] Record release evidence in `docs/acceptance/` with registry version,
  tarball SHA-256, install/demo output and date.
- [ ] If a release is broken: prefer
  `npm deprecate @talonlabs/rift@0.1.0 "<reason>" --registry=https://registry.npmjs.org/`
  and publish a patch; use `npm unpublish` only within registry policy/time
  limits and only by the package owner.
- [ ] Update `docs/status.md` onboarding row only with real published/verified
  evidence (not before).

## Open decisions / notes for maintainer

- `@riftqa/cli@0.1.0` is published under neutral account `riftqa-maint` / org
  `riftqa`; do not republish `0.1.0` (npm versions are immutable).
- Branch protection on `main` is still unset (checked post-publish);
  recommended hardening.
- GitHub Release `v0.1.0` remains a **draft**; publish only after the
  maintainer approves and the notes reflect live npm facts.
- Article posting and Show HN remain held per launch plan.
