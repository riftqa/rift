# Security policy

## Supported versions

Security fixes are applied to the latest released `@talonlabs/rift` version
(currently the `0.1.x` line). Older releases may not receive fixes.

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities or
include secrets, access tokens, private keys, or customer data in public
issues, pull requests, or logs.

Report vulnerabilities privately through GitHub Security Advisories:

1. Open the repository's **Security** tab.
2. Click **Report a vulnerability** (private vulnerability reporting).
3. Include a description, minimal reproduction, affected version/commit, and
   potential impact. Redact credentials and personal data.

If private vulnerability reporting is unavailable in the repository settings,
contact the maintainers through a private channel before disclosing publicly.
Maintainers will acknowledge the report, investigate, and coordinate a fix and
disclosure timeline on a best-effort basis.

## Scope notes

- RIFT stores API keys and credentials only as secret references resolved from
  environment variables (`RIFT_SECRET_<REF>`). Do not include real key values
  in reports; a reference name alone is sufficient.
- The built-in `rift demo` is an offline fake-tested walkthrough (scripted fake
  provider + fake browser fixture). It is not a real-provider or real-browser
  security guarantee.
- Real-environment behavior depends on the target project, browser/device
  tooling, and BYOK provider configured by the operator.
