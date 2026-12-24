# `rift configure` real-provider end-to-end smoke — record (2026-12-23)

Status: **ACCEPTED — declared by maintainer 2026-12-23.** SMOKE PASSED —
`configure` DEFAULTS TO REAL PROVIDER END TO END; CANDIDATE
REVIEW-PENDING. Pre-registered 2026-12-23T15:35Z. This smoke validates the productized `rift configure`
path with a real provider end to end: configure writes only
`framework.ai` + secret reference, `--check` verifies readiness with env
present, `validate` passes, and `rift explore --execute` actually
resolves the provider through that configured profile. It is a
configuration UX smoke, not a new exploration capability pilot.

## Setup (pre-registered)

- Target: local self-hosted Conduit backend `http://127.0.0.1:3000`,
  frontend `http://127.0.0.1:4100`, fixture user; real provider from
  `<local-path>/step5.env` (`openai-compatible`, `deepseek-v4.1-flash`,
  OpenCode Go endpoint; key env-only, never printed or committed); real
  agent-browser/Chrome.
- Fresh workdir: `<local-path>/pilots/configure-smoke-1/project`, copied from
  `examples/conduit/project`, with the read-only unguided overlay
  (`article.read_flow.yaml`, `article.read.yaml`,
  `conduit.read_article.yaml`) installed and `environments.local.
  exploration` enabled with the project-declared read/write policy used
  by the accepted Conduit read pilot. Environment policy setup is
  explicitly outside `configure` scope (configure only owns provider/
  model/base URL/BYOK secret-ref setup); no `framework.ai` or
  `credentials.provider_key` will be edited by hand.
- Provider setup happens **only** through:
  `rift configure --project <copy> --enable --provider openai-compatible
  --model "$STEP5_PROVIDER_MODEL" --base-url "$STEP5_PROVIDER_BASE_URL"
  --api-key-secret step5-provider-key`
  then `rift configure --check --project <copy>` with
  `RIFT_SECRET_STEP5_PROVIDER_KEY` in the environment.
- Read-only scenario `article.read_flow` (reuse `identity.login`; gap
  `article.read`; fixture `conduit.session` + `conduit.read_article`)
  is explored with `rift explore article.read_flow --project <copy>
  --execute --unguided --budget-tokens 30000 --budget-steps 20
  --intent "<business goal only>"`. Stage B human confirmation is not
  run by this smoke; a generated candidate stays review-pending.

## Pre-registered criteria and stop-loss

1. `configure` writes `/framework/ai/{enabled,provider,model,
   api_key_secret,base_url}` + matching `credentials.<name>.secret`;
   key value is absent from files/logs; `validate` passes.
2. `configure --check` exits 0 with the env var present and prints no
   key value; without the env var (if tested) it must exit non-zero.
3. `explore --execute` makes a real provider call through the configured
   profile (not a fake provider), honoring the configured model/base URL
   and env secret; reuse setup passes, fixtures clean up, and evidence
   shows `llmCalls: 0` for deterministic setup steps. Candidate quality
   is recorded honestly and is not the smoke pass criterion (exploration
   pilots cover that); a provider/transport failure is a finding, not a
   pass.
4. On a real config defect, fix with tests and rebuild; rerun from a
   fresh copy up to 2 attempts, recording every attempt honestly.
5. No key material in logs, committed files, candidates, or trace; final
   evidence hashes and boundaries recorded. Verdict pending maintainer.

## Attempts

### Attempt 1 — PASS

- Date / branch: 2026-12-23; branch
  `test/configure-real-provider-smoke`; workdir
  `<local-path>/pilots/configure-smoke-1/project`; provider env from
  `<local-path>/step5.env` (never printed/committed); real agent-browser/Chrome.
- Project overlay (outside `configure` scope): read-only unguided
  `article.read_flow` scenario/capability/fixture and
  `environments.local.exploration.allowed: true` + project policy;
  `framework.ai` started as `{enabled:false}` (untouched by hand).
- `rift configure --project <copy> --enable --provider openai-compatible
  --model deepseek-v4.1-flash --base-url
  https://opencode.ai/inference/go/openai/v1 --api-key-secret
  step5-provider-key`:
  - wrote `framework.ai.{enabled:true,provider,model,api_key_secret,
    base_url}` and `credentials.step5_provider_key.secret:
    step5-provider-key`; `rift.yaml` sha256
    `7d3c279af96fdbdfa12717532a91ec07b85b1be7a18269a6898123acc0e1f554`;
    key value absent; `rift validate` PASSED.
  - configure log sha256
    `81d74e821cf949a5456fe85b51ef75905120b0999c25843c68ba09fbb3a187e5`.
- `rift configure --check`:
  - env set → `Configuration READY` exit 0 (output notes `set (value not
    shown)`); log sha256
    `c73ffab7c83ed0bf9a4255d5f4b9170d4234f889fde75318692b7f3552badb98`.
  - env unset → `Configuration NOT READY (1 problem)`, exit 1; no key
    value printed. `check-missing-env.log` recorded in workdir.
- `rift explore article.read_flow --execute --unguided --budget-tokens
  30000 --budget-steps 20` using the profile configured solely by
  `configure`:
  - setup fixtures `conduit.session` (HTTP 200) and
    `conduit.read_article` (HTTP 201, slug
    `RIFT-unguided-reading-probe-1`); reuse `identity.login` passed
    (`auth_marker="New Article"`); teardown `conduit.read_article` HTTP
    204; API `articlesCount: 0`.
  - real provider ran: one invalid shape response was retried within the
    bounded shape-only retry (trace `proposal_invalid`), then two
    steps executed (`Global Feed` button; probe article link via
    role_name/scope_semantic) and gap `article.read` completed. Used
    **12,492 tokens / 2 steps / 16,514 ms**; validation evidence
    `llmCalls: 0` for deterministic setup; `explore` exit 0.
  - candidate `article-read-explore-exp-20261223153622` (recipe
    `article.read.web@1.0.0`, review pending; references
    `article.viewed`; canonical hash
    `67cc2b3c1db93543c9ca3c02ce92960ad049c03fcf0759e732b8303e02e6296f`,
    file sha256
    `6fbc6c46636a0cbffce66c86e215eb81f22018de7e0c61e10656275ee68a2a06`).
    Stage B (human confirm/verify/promote/regression) was **not** run.
  - evidence index sha256
    `33baebf40503497003d59fa16923cbd5c8d0b8b53f8ecb539868a49937ab511f`;
    trace manifest sha256
    `f90d766d17cef3976fc12c2067af81ca6981433cf5b0cc40850ba2b535cbc12f`;
    trace.json sha256
    `0f0952dec6e3bb96ef05c943cb916840ad7a816a2bed7b00dbb2b597d9cdf0a2`.
- Key leakage check: grep for the key value across the entire smoke
  workdir → absent (only env-presence text recorded).
- Boundaries: local self-hosted Conduit, read-only `article.read_flow`,
  one provider/model, one machine; environment policy overlay prepared
  outside `configure`; candidate remains review-pending and this smoke
  does not declare exploration acceptance.

## Verdict

- Smoke criteria 1–5 met: configure + check + validate + real provider
  exploration path passed; no key leaked.
- **Verdict: ACCEPTED — declared by maintainer 2026-12-23.**
