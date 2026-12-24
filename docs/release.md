# Release checklist — `@rift/cli`

Status: **preparation only — NOT published.** Publishing to npm and making the
GitHub repository public are decisions for the repository owner (maintainer). Do not
run publish commands until those decisions are recorded.

## Current readiness audit (2026-12-24)

### Package identity and versions

- npm package: `@rift/cli`, version `0.1.0`, bin `rift` → `dist/rift.mjs`.
- Publish artifact: **generated** directory `apps/cli/dist/package` (or the
  packed tarball `apps/cli/dist/rift-cli-0.1.0.tgz`); **never publish
  `apps/cli/` directly** — its `package.json` is `private: true` and uses
  `workspace:*` dependencies.
- Versions aligned at audit time: root `package.json` `0.1.0`,
  `apps/cli/package.json` `0.1.0`, `apps/cli/src/lib/version.ts` `0.1.0`.
- Generated package manifest: `license: MIT`, `bin: { "rift": "dist/rift.mjs" }`,
  `engines: { node: ">=20" }`, **no runtime dependencies** (all workspace
  packages + `yaml` are bundled into `dist/rift.mjs`), repository/homepage/bugs
  fields point at the repository URL (see `README.md` / package metadata).
- Repository visibility at audit time: **PRIVATE**
  (`gh repo view --json visibility`). npm metadata and README links point at
  the GitHub repository; maintainer must decide whether the repository becomes public
  before/with the npm release so package links work for consumers.
- LICENSE: root `LICENSE` is MIT (Copyright (c) 2026 RIFT contributors),
  SHA-256 `fc0677d6deb902fc942a4e2cde24f9646a7595714e81bb7cdedca47b1a10157a`.
  The packed tarball contains a byte-identical `package/LICENSE`.

### Package-name availability check (read-only; no publish)

Checked on 2026-12-24 local time (UTC `2026-12-23T23:07Z`):

```text
$ npm view @rift/cli name version
npm error code E404
npm error 404 Not Found - GET https://registry.npmjs.org/@rift%2fcli - Not found
(exit 1)

$ curl -sS -o /tmp/npm-rift-cli-registry.json -w "registry-http=%{http_code}\n" \
    https://registry.npmjs.org/@rift%2fcli
registry-http=404
{"error":"Not found"}

$ npm whoami
npm error code ENEEDAUTH ... need auth
```

Interpretation and caveats:

- The public npm registry had no package at `@rift/cli` at that time.
- A 404 **does not reserve the name** and **does not prove** that the
  publisher's npm account owns or can publish to the `@rift` scope. After
  `npm login`, confirm scope access (for example `npm access list packages
  @rift` / `npm org ls rift` as applicable to the account), or choose a
  fallback name — that is a maintainer decision and would require updating
  `scripts/build-cli-package.mjs` plus all package-name references.
- No authenticated npm state exists on this machine (`ENEEDAUTH`), and no
  publish, login, or registry write was performed during this audit.

### `files` field and tarball audit

Generated manifest (`apps/cli/dist/package/package.json`):

```json
{
  "name": "@rift/cli",
  "version": "0.1.0",
  "license": "MIT",
  "type": "module",
  "bin": { "rift": "dist/rift.mjs" },
  "files": ["dist", "templates", "assets", "README.md", "LICENSE"],
  "engines": { "node": ">=20" }
}
```

`pnpm pack:cli` artifact audit (2026-12-24):

- Tarball `rift-cli-0.1.0.tgz`: **267,925 bytes**, npm reports 267.9 kB /
  71 files; SHA-256
  `e31eaea1334ccb8911970279bea773a072f5671f3d2b02200e89d3932f17ccbb`.
- Uncompressed `dist/rift.mjs`: 1,163,887 bytes, executable mode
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
  README documents install once published plus the local tarball path.
- Publish keywords do not include `playwright`; runtime browser adapter is
  `agent-browser`.

### Local tarball install + demo verification (2026-12-24)

```bash
pnpm pack:cli
npm install --global --prefix "$TMP/prefix" \
  "$PWD/apps/cli/dist/rift-cli-0.1.0.tgz"
cd "$TMP"                        # unrelated cwd, outside the repository
export PATH="$TMP/prefix/bin:$PATH"
rift --version                   # 0.1.0
rift doctor --json               # exit 0, ok=true (k6 optional warning, no project)
rift demo "$TMP/demo"            # exit 0, wall 21.71 s
rift validate "$TMP/demo" --quiet   # Validation PASSED
rift doctor --project "$TMP/demo" --json  # exit 0, ok=true
```

Observed:

- `rift demo` completed in **21,335 ms** (wall 21.71 s), exit 0, labels
  `FAKE scripted provider + FAKE agent-browser fixture — offline pipeline
  walkthrough, NOT real-provider/real-browser evidence`.
- Candidate `order-request-refund-explore-exp-20261224062906`, canonical
  SHA-256
  `7bc1c70f3a542ce319be0aea738513d8ed97e99360876b79e2caf31662e84ac0`,
  lifecycle `TESTED`; G4/G6/G1/G2 passed and promoted recipe
  `order.request_refund.web@1.0.0`; 3/3 zero-LLM regressions passed.
- Evidence indexes:
  - `demo-regression-1.json` SHA-256
    `8b07cb76c31b1cdef4ab8fe497d3e50dc15e63552db718783ef7ac3d5c54c57f`
  - `demo-regression-2.json` SHA-256
    `8548bb5e4586ab2b47e111e98a8833638386ab3c2fadc74c8d9690d0991250a2`
  - `demo-regression-3.json` SHA-256
    `03868825a80c823858b59390be2019f099e07fa24195ab5762b00f7f3dbdb7d2`
  - `demo-summary.json` SHA-256
    `285719eeda166603ef9c09acce174b57cce4ec3ceee34dabf8480eb8e40f6c93`
- Post-demo `rift doctor --project ... --json`: `ok: true` with
  `project:ok`, `project-assets:ok`, `provider:warn` (demo fake provider config
  disabled after run; `k6` optional warning).
- This confirms the packaged tarball installs and runs the full offline
  fake-tested loop from an unrelated directory. It says nothing about npm
  registry delivery (not published) or real-provider/real-browser behavior.

### Public-readiness sweep and desensitization (2026-12-24)

A desensitization pass replaced personal email addresses, operator-local
machine/workdir paths, local usernames, and internal role/task references in
tracked docs and examples with neutral placeholders (`<local-path>`,
`<repo-root>`, `maintainer`, `operator`). Audit results after the pass:

- **LICENSE / CONTRIBUTING / SECURITY**
  - `LICENSE` present (MIT; also byte-identical in the npm tarball).
  - `CONTRIBUTING.md` present (includes commit-identity guidance for GitHub
    noreply email).
  - `SECURITY.md` **was missing**; added a draft security policy using GitHub
    private vulnerability reporting (no personal contact details). Before
    public visibility, enable **Private vulnerability reporting** in GitHub
    repository settings.
- **Secrets / tokens**
  - Current working tree and all 203 commits/all refs scanned for private keys,
    GitHub/npm/Slack/AWS token shapes, long `sk-…` keys and long Bearer
    tokens: **no real secrets found**. No `.env`, private-key, or credential
    files are tracked.
  - Short `sk-…` strings occur only as explicit test fixtures/negative-test
    inputs (`sk-configure-secret-123456`, `sk-proj-lowercase123`,
    `sk-super-secret-value`, `sk-test-not-real`). Tracked scripts/docs use
    fixture credentials (`demo-user` / `demo-pass`, `demo-token-001`,
    `rift@example.com` / `rift-conduit-pass`, `fake-key-not-a-secret`) and
    secret-reference env placeholders; the local provider env file is
    referenced only via `<local-path>/step5.env` and never committed.
  - Caveat: pattern scanning is not a proof of absence. Enable GitHub secret
    scanning/push protection and optionally run `gitleaks` before public
    visibility.
- **Company-internal / personal references**
  - No explicit company names or `confidential` / `proprietary` markers found.
  - Working-tree personal email/local path/username references were replaced
    with neutral placeholders; the working tree retains no operator email,
    absolute user-home or private temporary-directory paths, or operator
    username.
  - **Residual public-exposure considerations:**
    - Repository/package metadata URLs and README clone commands now use
      neutral `riftqa/rift` repository URLs (9 refs in 5 files);
      org name applied in the public export and package/archive checks refreshed. Email-shaped strings remaining in fixtures/tests use
      `@example.com` only and are not personal addresses.
    - Git history still contains a historical author name and personal email
      address; it was **not** rewritten in this task (see options below).
    - Making the repository public would also expose commit/PR/issue metadata
      and many branches, including internal review/process context. Decide
      whether to clean/close/accept those before public visibility.
- **Documentation inconsistency (resolved in launch prep):**
  - `docs/status.md` previously said "no third-party site has been explored"
    although a hosted Sauce Demo attempt exists (failed closed, pending
    review); it was reconciled during launch prep (Web row and explore
    paragraph now reference the pending-review failure finding).

### Git history author email — options (decision: maintainer)

History (203 commits across refs) still contains a historical author name and
personal email address. This task does **not** rewrite history. Options:

- **(a) Rewrite history with `git filter-repo`** to replace author/committer
  emails with a GitHub noreply address, then force-push all refs.
  - Pros: preserves commit messages/diffs and history shape.
  - Cons: every commit SHA changes; PR refs/links and commit hashes recorded
    in acceptance/evidence docs break or point to old objects; GitHub may
    retain old PR/commit objects; all clones/remotes must be re-synced;
    rollback risk if any branch is missed.
- **(b) Squash-export to a fresh public repository** (clean commit(s), fresh
  GitHub org/user with noreply identity; keep the current repo as a private
  archive).
  - Pros: no historical personal email/PR/issue/process exposure leaks; easy
    to verify from scratch; avoids force-push fallout.
  - Cons: loses commit/PR history and links; recorded commit hashes in
    acceptance records no longer resolve in the new repo; update repo URLs.
- **(c) Keep history and accept exposure.**
  - Pros: zero migration effort; preserves all hashes/links.
  - Cons: exposes the personal email in public commit metadata; conflicts
    with the "no personal email exposure" decision.

**Recommendation: (b) squash-export to a fresh public repository**, unless
preserving full commit history is a hard requirement. It gives the strongest
guarantee that no historical email/process context leaks because force-pushed
GitHub repositories may still retain old PR/commit objects. If history must be
preserved, choose (a) only after an all-refs mirror/audit and acceptance of
broken hash references. The maintainer decides before public visibility.

## Release checklist (maintainer-owned; execute only after explicit approval)

### 0. Decisions / prerequisites

- [ ] maintainer approves npm publishing and repository visibility/public timing.
- [ ] Confirm `@rift/cli` scope ownership/publish permission with the npm
      account (or approve fallback name; update package manifest/docs if so).
- [ ] Confirm npm account 2FA/publish method; keep tokens only in the local
      environment/credential store, never in chat/files/repo.
- [ ] Confirm release notes/version (`0.1.0` or next patch) and whether a git
      tag/GitHub release is part of this publication.

### 1. Version and preflight (on clean `main` after PR merge)

- [ ] Update version consistently: root `package.json`,
      `apps/cli/package.json`, `apps/cli/src/lib/version.ts`,
      `CHANGELOG.md` release heading and any docs quoting `0.1.0`.
- [ ] `git status` clean; `pnpm install --frozen-lockfile`.
- [ ] `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test` → all exit 0.
- [ ] `pnpm demo /tmp/rift-demo-check` → exit 0 with expected fake-tested
      labels and 3/3 zero-LLM regressions.

### 2. Build and audit the release artifact

- [ ] `pnpm pack:cli` → `apps/cli/dist/rift-cli-<version>.tgz`.
- [ ] Audit tarball contents (`tar -tzf ...`), generated manifest, LICENSE,
      README, executable `dist/rift.mjs`, absence of source/tests/secrets/
      runtime evidence; record SHA-256.
- [ ] Install tarball into a fresh prefix and run `rift --version`,
      `rift doctor --json`, `rift demo`, `rift validate --quiet`, and
      post-demo `rift doctor --project ... --json` from an unrelated cwd;
      record output and evidence hashes.

### 3. Publish (only after step 0–2 approval)

- [ ] `npm login`; `npm whoami`; verify scope access.
- [ ] Optional non-publishing check: `npm publish --dry-run ./apps/cli/dist/package --access public`
      (verify file list/manifest; never publish from `apps/cli/`).
- [ ] `npm publish ./apps/cli/dist/package --access public` (scoped packages
      require `--access public`; complete 2FA if prompted).
- [ ] Confirm `npm view @rift/cli@<version> version dist.tarball` and
      `npx --yes @rift/cli@<version> --version`.
- [ ] Fresh-cache install smoke: `npx --yes @rift/cli@<version> demo /tmp/rift-npm-demo`
      → exit 0, fake-tested labels, expected evidence files.
- [ ] Post-publish docs PR: update README/"publishing pending" wording and
      record registry evidence; keep evidence labels honest.

### 4. Post-release / rollback

- [ ] Record release evidence in `docs/acceptance/` with registry version,
      tarball SHA-256, install/demo output and date; mark acceptance only when
      declared.
- [ ] If a release is broken: prefer `npm deprecate @rift/cli@<version>
      "<reason>"` and publish a patch; use `npm unpublish` only within
      registry policy/time limits and only by the package owner.
- [ ] Update `docs/status.md` onboarding row only with real published/verified
      evidence (not before).

## Open decisions / notes for maintainer

- Scope `@rift`: not owned/verified on this machine (`ENEEDAUTH`); 404 on the
  registry is not a reservation.
- Repository is PRIVATE; npm package metadata links to GitHub. Decide whether
  the repo must be public before publish or whether metadata links are
  acceptable as-is.
- No publish or repository-visibility change was made during this prep.
