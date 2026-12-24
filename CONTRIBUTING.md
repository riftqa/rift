# Contributing to RIFT

Thanks for considering a contribution. RIFT is an evidence-first AI E2E testing
framework. Its core rule is simple: **claims must be backed by reproducible
evidence, and failures are recorded honestly**.

## Before you start

- **Architecture is frozen by [RFC-0001 v1.0](docs/RFC/RFC-0001.md).** Changes
  listed in RFC §20.3 require a new RFC or a revised version; do not expand
  concepts ad hoc. `explore` is covered by
  [RFC-0002](docs/RFC/RFC-0002-explore.md).
- **Keep framework code project-agnostic.** No business rules, domains,
  accounts, or test data in framework code; project vocabulary lives in
  project profiles (`rift.yaml`).
- **Schema, TypeScript types, and runtime validation must stay consistent**
  (RFC §15.1). Canonical schemas live in `packages/schema/schemas/`; root
  `schemas/` is a byte-identical mirror enforced by tests.
- **Never promote AI-generated assets without independent verification**
  (candidate-first). Human review/confirmation gates and G1–G6 gates are
  deliberate; do not bypass them for convenience.
- **Secrets and large binary evidence stay out of Git.** Credentials are secret
  references only; key values live in environment variables
  (`RIFT_SECRET_<REF>`), never in `rift.yaml`, chat, logs, or tests.
- **Label evidence honestly:** keep `implemented`, `fake-tested`, and
  `real-environment-verified` claims separate. Failure findings are never
  converted into passes.

## Development setup

Prerequisites: Node.js >= 20 and pnpm 10 (`corepack enable` if needed).

```bash
pnpm install
pnpm build
pnpm demo /tmp/rift-demo   # offline fake-tested demo (~20 s, no key/Chrome)
pnpm lint
pnpm typecheck
pnpm test
```

The built-in demo is offline and explicitly fake-tested (scripted fake provider
+ fake agent-browser fixture); it does not prove real-provider or real-browser
behavior. Real-environment runs are documented separately in
`docs/status.md` and `docs/acceptance/`.

## Making changes

1. Branch from `main`; keep changes focused on one issue/task. Do not expand
   scope or change acceptance criteria.
2. Write commit messages in English. Keep unrelated formatting/docs out of
   behavior changes.
3. Add or update tests for behavior changes:
   - include **negative cases** (ambiguity/failure/refusal paths), not only the
     happy path;
   - default CI must stay deterministic and offline: use the fake
     `agent-browser` / `agent-device` / `k6` fixtures and local HTTP servers;
   - do not make network, Chrome, device, or real-provider calls part of the
     default test suite.
4. If you touch schemas/contracts/compiler/runner/assertion/gate code, run the
   affected unit/integration tests and `pnpm typecheck`; keep `schemas/` and
   `packages/schema/schemas/` identical.
5. Update documentation and `CHANGELOG.md` when behavior/CLI changes; explain
   boundaries and what was not verified.
6. For DB/API/data-factory changes, ensure cleanup/teardown always runs and
   never leaves fixture data behind.

## Commit identity

Configure Git with a GitHub noreply address before committing so a personal
email address is never embedded in commit history:

```bash
git config user.name "Your Name"
git config user.email "<github-id>+<username>@users.noreply.github.com"
```

GitHub shows your noreply address under **Settings → Emails** (enable "Keep my
email addresses private" / "Use GitHub noreply…"). Do not commit personal email
addresses; maintainers may require history cleanup for commits that contain
them.

## Pull requests

A reviewable PR includes:

- **What changed and why**, linked to the driving issue/task.
- **Evidence** separated by label: implemented / fake-tested / real-verified,
  with commands and real output excerpts where relevant. If something failed,
  say so; do not backfill prompts or fabricate evidence to turn a failure into
  a pass.
- **Negative tests** covering the failure/refusal behavior.
- **Boundary statement**: what remains unverified or out of scope (and whether
  a new RFC is required).
- **No secrets, tokens, credentials, or personal data** in code, fixtures,
  logs, commit messages, PR descriptions, or artifacts.

Maintainers own review and merge decisions; exploratory/pilot records stay
pending review until explicitly accepted. Do not force-merge or auto-accept
evidence.

## Reporting issues

For security vulnerabilities, do not open a public issue — follow
[`SECURITY.md`](SECURITY.md) for private reporting. For other bugs, include the
command, RIFT version (`rift --version`), Node version, a minimal
reproduction (project files/commit), expected vs actual behavior, and whether
the target was local/fake or a real environment. Redact secrets and personal
data before posting logs/evidence.

## Release changes

Release preparation (package-name checks, tarball audit, local install smoke,
publish checklist, rollback) is documented in
[`docs/release.md`](docs/release.md). Publishing and repository visibility are
maintainer-owned decisions.

## License

By contributing, you agree that your contributions are licensed under the
repository's [MIT License](LICENSE).
