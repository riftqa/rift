# Release checklist — `@riftqa/cli`

Status: **preparation only — NOT published on npm.** The GitHub repository
`riftqa/rift` is public; the npm org/scope `riftqa` has not been created yet
and publishing requires the maintainer's npm account, 2FA and explicit
approval. Do not run npm login/publish from this checklist without the
maintainer executing those account steps.

## Current readiness audit (2026-12-24, post-rename)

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
  `https://github.com/riftqa/rift`.
- Repository visibility at audit time: **PUBLIC**
  (`https://github.com/riftqa/rift`), default branch `main`.
- LICENSE: root `LICENSE` is MIT (Copyright (c) 2026 RIFT contributors),
  SHA-256 `fc0677d6deb902fc942a4e2cde24f9646a7595714e81bb7cdedca47b1a10157a`;
  the packed tarball contains a byte-identical `package/LICENSE`.
- Historical records: `CHANGELOG.md` and
  `docs/acceptance/onboarding-smoke.md` preserve earlier `@rift/cli` /
  `rift-cli-0.1.0.tgz` audit entries as historical evidence; those names are
  not current install instructions.

### Package-name and scope availability check (read-only; no login/publish)

Checked against `https://registry.npmjs.org` on 2026-12-24 (machine has no
npm login: `npm whoami --registry=https://registry.npmjs.org` → `ENEEDAUTH`;
local npm config registry is `https://registry.npmmirror.com/`, so explicit
`--registry=https://registry.npmjs.org/` is required for every registry
command):

| Check | Result |
|---|---|
| `GET /@riftqa%2fcli` | HTTP **404** `{"error":"Not found"}` |
| `GET /-/org/riftqa/user` | HTTP **404** `{"error":"Scope not found"}` (scope not registered yet) |
| `GET /@rift%2fcli` | HTTP **404** `{"error":"Not found"}` |
| `GET /-/org/rift/user` | HTTP **200** `{}` (scope/org name already registered; not available) |
| `GET /@riftqa` scope search | `scope:rift` → `total: 0`; no public packages under `@rift/` |
| `GET /rift` | HTTP **200**, unscoped `rift@0.1.2` (unrelated package, maintainer `ehesp`; unavailable) |

Interpretation:

- `@riftqa/cli` is **not published** and the `@riftqa` scope is **not yet
  registered**; it is the chosen target name, subject to the maintainer
  creating/claiming the npm org `riftqa` with 2FA before publishing.
- The `@rift` scope name is already registered on npm (org endpoint behaves
  like existing orgs, unlike nonexistent names returning `Scope not found`);
  it cannot be used without ownership. Unscoped `rift` is taken by an
  unrelated package.
- No authenticated npm state exists on this machine; no publish, login, token
  creation, org creation, or registry write was performed during this audit.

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

- Tarball `riftqa-cli-0.1.0.tgz`: **268,060 bytes**, npm reports 268.1 kB /
  71 files; SHA-256
  `5325e7a90398425c3120f15fa5e74e51c48bc7cf1ab21b8d103f21656fdd480a`
  (npm shasum/SHA-1 `17a261b8bca09ce739801f8e6275b36235c5d6d3`).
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
  README documents the local tarball path first and marks npm commands as not
  yet published.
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
rift demo "$TMP/demo"            # exit 0, wall 21.58 s
rift validate "$TMP/demo" --quiet   # Validation PASSED
rift doctor --project "$TMP/demo" --json  # exit 0, ok=true
```

Observed:

- `rift demo` completed in **21,189 ms** (wall 21.58 s), exit 0, labels
  `FAKE scripted provider + FAKE agent-browser fixture — offline pipeline
  walkthrough, NOT real-provider/real-browser evidence`.
- Candidate `order-request-refund-explore-exp-20261224091854`, canonical
  SHA-256
  `f55981df24e29dfc92e47cd89b6cab71d913bf5007902051836af2f6ccd7a8e4`,
  lifecycle `TESTED`; G4/G6/G1/G2 passed and promoted recipe
  `order.request_refund.web@1.0.0`; 3/3 zero-LLM regressions passed.
- Evidence indexes:
  - `demo-regression-1.json` SHA-256
    `b029d489e2e2252fb51e87d871e6ef8a815e2a83fffd5cfb633c63dabbd2047d`
  - `demo-regression-2.json` SHA-256
    `bc99c670c8cd4f3445ffe945d03667351926f55b14fe0457e48e14452a296393`
  - `demo-regression-3.json` SHA-256
    `1ebb601ba71d9d33c89a5099bd4748ad20d3369708f735476445f0ed3cc48cae`
  - `demo-summary.json` SHA-256
    `d4443ddc00bac026f99f6de95f6eb1a34c96b4a47e41cdb71f88e0af7c673952`
- Post-demo `rift doctor --project ... --json`: `ok: true` with
  `project:ok`, `project-assets:ok`, `provider:warn` (demo fake provider config
  disabled after run; `k6` optional warning).
- This confirms the packaged tarball installs and runs the full offline
  fake-tested loop from an unrelated directory. It says nothing about npm
  registry delivery (not published) or real-provider/real-browser behavior.

### Repository security settings status (read-only check)

- Private vulnerability reporting: **enabled**.
- Secret scanning: **enabled**; secret scanning push protection: **enabled**.
- Dependabot security updates: disabled (optional); secret scanning validity
  checks / non-provider patterns: disabled (optional).
- Branch protection on `main`: **not configured** (`404 Branch not protected`);
  enable it before or with the npm release (require PR + `build` check +
  conversation resolution + block force pushes/deletions).
- Repository history is the public root commit plus PR history on `riftqa/rift`.

## Release checklist (maintainer-owned; execute only after explicit approval)

### 0. Decisions / prerequisites

- [ ] Maintainer approves npm publishing and chooses timing; external
  announcements and GitHub Release publication remain held until then.
- [ ] Create/claim npm org **`riftqa`**; verify account has owner/publish
  access and 2FA enabled. Keep tokens in npm credential store / environment
  only — never in chat, files, shell history, or repo.
- [ ] Confirm `npm whoami --registry=https://registry.npmjs.org/` returns the
  maintainer account and `npm org ls riftqa --json --registry=https://registry.npmjs.org/`
  shows owner/developer access.
- [ ] Confirm release notes/version (`0.1.0`) and whether a git tag / GitHub
  Release (currently draft) is published with npm release.

### 1. Version and preflight (on clean `main` after PR merge)

- [ ] Merge the `@riftqa/cli` package rename; `git status` clean on `main`.
- [ ] `pnpm install --frozen-lockfile`.
- [ ] `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test` → all exit 0.
- [ ] Verify build log prints `✓ packaged @riftqa/cli@0.1.0`.
- [ ] `pnpm demo /tmp/rift-demo-check` → exit 0 with expected fake-tested
  labels and 3/3 zero-LLM regressions.

### 2. Build and audit the release artifact

- [ ] `pnpm pack:cli` → `apps/cli/dist/riftqa-cli-0.1.0.tgz`.
- [ ] Audit tarball contents (`tar -tzf apps/cli/dist/riftqa-cli-0.1.0.tgz`),
  generated manifest name/bin/files, LICENSE, README, executable
  `dist/rift.mjs`, absence of source/tests/secrets/runtime evidence; record
  size and SHA-256.
- [ ] Install tarball into a fresh prefix and run `rift --version`,
  `rift doctor --json`, `rift demo`, `rift validate --quiet`, and post-demo
  `rift doctor --project ... --json` from an unrelated cwd; record output and
  evidence hashes.

### 3. Publish (only after step 0–2 approval; maintainer executes account steps)

- [ ] `npm login --registry=https://registry.npmjs.org/` (browser/2FA), then
  `npm whoami --registry=https://registry.npmjs.org/`.
- [ ] Optional non-publishing check (against audited tarball):
  `npm publish --dry-run ./apps/cli/dist/riftqa-cli-0.1.0.tgz --access public --registry=https://registry.npmjs.org/`
  (verify file list/manifest; never publish from `apps/cli/`).
- [ ] Publish the audited tarball:
  `npm publish ./apps/cli/dist/riftqa-cli-0.1.0.tgz --access public --registry=https://registry.npmjs.org/`
  (scoped packages require `--access public`; complete 2FA if prompted).
- [ ] Confirm registry metadata:
  `npm view @riftqa/cli@0.1.0 version dist.tarball dist.integrity --registry=https://registry.npmjs.org/`.
- [ ] Fresh-cache install smoke from an unrelated cwd/empty cache:
  `npm_config_cache="$TMP/npm-cache" npm_config_registry=https://registry.npmjs.org/ npx --yes @riftqa/cli@0.1.0 --version`
  and
  `npm_config_cache="$TMP/npm-cache" npm_config_registry=https://registry.npmjs.org/ npx --yes @riftqa/cli@0.1.0 demo "$TMP/rift-npm-demo"`
  → exit 0, fake-tested labels, expected evidence files.
- [ ] Post-publish docs PR: update README/quickstart/apps-cli/status wording
  (“not yet published” → published), add registry evidence, update release
  notes draft if needed, mark acceptance only with real published evidence.

### 4. Post-release / rollback

- [ ] Record release evidence in `docs/acceptance/` with registry version,
  tarball SHA-256, install/demo output and date.
- [ ] If a release is broken: prefer
  `npm deprecate @riftqa/cli@0.1.0 "<reason>" --registry=https://registry.npmjs.org/`
  and publish a patch; use `npm unpublish` only within registry policy/time
  limits and only by the package owner.
- [ ] Update `docs/status.md` onboarding row only with real published/verified
  evidence (not before).

## Open decisions / notes for maintainer

- npm org `riftqa` does not exist yet; creating it (and enabling 2FA) is the
  blocking account step before publish. This machine has no npm login.
- Branch protection on `main` is still unset; recommended before/with release.
- GitHub Release `v0.1.0` is prepared as a **draft** only; do not publish it
  until wording reflects the actual npm status and the maintainer approves.
- Article posting, Show HN, and npm publish remain held per observation-week
  plan.
