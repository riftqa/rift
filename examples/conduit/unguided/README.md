# Conduit real-target unguided exploration pilot assets

Installed into a COPY of `examples/conduit/project` (never the canonical
project) by the offline pilot setup.

## Read-only pilot (`article.read`)

- `article.read_flow.yaml` -> `scenarios/`
- `article.read.yaml` -> `capabilities/`
- `conduit.read_article.yaml` -> `fixtures/`

Run and evidence: `docs/acceptance/conduit-unguided-pilot-record.md`
(**ACCEPTED, declared by maintainer 2026-12-23**).

## Write-path form-input pilot (`article.author`)

- `article.author_flow.yaml` -> `scenarios/` (declares `input_refs`,
  planned writes, `article.authored` pending assertion spec)
- `article.author.yaml` -> `capabilities/`
- `conduit.ui_article.yaml` -> `fixtures/` (baseline count; optional
  teardown lookup/delete of the UI-authored article)

Run and evidence: `docs/acceptance/conduit-unguided-write-pilot-record.md`
(**ACCEPTED, declared by maintainer 2026-12-23**).

The copy also enables `environments.local.exploration.allowed: true`
with a project-declared policy and `framework.ai` configured from env
(`STEP5_PROVIDER_MODEL`, optional `STEP5_PROVIDER_BASE_URL`,
`RIFT_SECRET_STEP5_PROVIDER_KEY` via `credentials.provider_key`). Add
credentials for the write pilot's input refs:

```yaml
credentials:
  article_title: { secret: conduit-article-title }
  article_description: { secret: conduit-article-description }
  article_body: { secret: conduit-article-body }
```

Run from the repo (real provider key never printed/committed):

```bash
set -a; source <local-path>/step5.env; set +a
export RIFT_SECRET_CONDUIT_EMAIL=rift@example.com
export RIFT_SECRET_CONDUIT_PASSWORD=rift-conduit-pass
# write pilot only:
export RIFT_SECRET_CONDUIT_ARTICLE_TITLE='RIFT unguided authored article'
export RIFT_SECRET_CONDUIT_ARTICLE_DESCRIPTION='Authored through unguided exploration'
export RIFT_SECRET_CONDUIT_ARTICLE_BODY='Body written through declared input references.'
node apps/cli/dist/main.js explore article.read_flow --project <copy> \
  --execute --unguided --budget-tokens 30000 --budget-steps 20 \
  --intent "<business goal only>"
node apps/cli/dist/main.js explore article.author_flow --project <copy> \
  --execute --unguided --allow-writes --budget-tokens 45000 --budget-steps 25 \
  --intent "<business goal only>"
```

Each pilot record lists its attempts, framework fixes, candidate hash,
confirmation/evidence hashes, verify gates and zero-LLM regression
results. Stage B (`--confirm`, verify, promote, regression) is
human-gated.
