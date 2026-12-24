# Configure a project for AI exploration (`rift configure`)

`rift configure` is the local setup UX for the BYOK provider used by
`rift explore` (RFC-0001 §14, RFC-0002 Q1). It edits only the project
profile `rift.yaml`:

- `framework.ai.{enabled,provider,model,api_key_secret,base_url}`
- the matching `credentials.<name>.secret` reference

It never accepts, prints, or writes the API key value. The key stays
in the environment variable named by the secret reference
(`RIFT_SECRET_<REF>`), exactly as at runtime (§12.2). It makes no
network or model calls, so it verifies configuration shape and
readiness, not whether the key is accepted by the provider.

## Show current configuration (read-only)

```bash
rift configure --project ./my-project-tests
```

Prints the enabled state, provider, model, base URL, secret reference,
matching credential name, and whether `RIFT_SECRET_<REF>` is set in
the current environment (`set (value not shown)` / `not set`). Without
flags the command never writes `rift.yaml`.

## Configure and check

```bash
rift configure --project ./my-project-tests --enable \
  --provider openai-compatible \
  --model <model-id> \
  --base-url https://your-endpoint.example/v1 \
  --api-key-secret provider-key

# The value lives only in the shell environment, never in rift.yaml.
export RIFT_SECRET_PROVIDER_KEY=<your-key>

rift configure --check --project ./my-project-tests
```

For `step5-provider-key`, the environment variable is
`RIFT_SECRET_STEP5_PROVIDER_KEY`. `rift configure --check` is
read-only and exits non-zero unless the profile is schema-valid,
enabled, has a supported provider adapter, declares a model, resolves
the BYOK reference through `credentials.<name>.secret`, uses an
allowed base URL, and has the environment variable set. It exits `0`
with `Configuration READY` only when every check passes.

| Flag | Meaning |
|---|---|
| `--enable` / `--disable` | Set `framework.ai.enabled`. Enabling requires a model and `api_key_secret` (from flags or existing profile values). |
| `--provider <id>` | `openai-compatible` (default when enabling) or `openai`. Unsupported providers fail until an adapter exists. |
| `--model <model-id>` | Model identifier passed to the provider. |
| `--base-url <url>` | Optional OpenAI-compatible endpoint. HTTPS anywhere; HTTP only for `localhost` / `127.0.0.1` / `::1`; embedded credentials are rejected. |
| `--no-base-url` | Remove `base_url` and fall back to `https://api.openai.com/v1`. |
| `--api-key-secret <ref>` | Secret **reference name** matching `^[a-z0-9][a-z0-9._-]*$`, never a key value. |
| `--credential <name>` | Credential entry key to create or match. Defaults to an existing entry with the same secret reference, otherwise a derived key such as `step5_provider_key`. An existing entry with a different secret reference is refused, never silently overwritten. |
| `--project <directory>` | Project repository containing `rift.yaml` (default `.`). |
| `--check` | Read-only readiness check; cannot be combined with configuration flags. |

Staged updates work: `--model` and `--api-key-secret` update fields
while disabled, then `--enable` turns the provider on once required
fields are present. Any plaintext-key flag (`--api-key`, `--key`,
`--token`, etc.) is rejected without echoing its value; a
`--api-key-secret` shaped like `sk-…` is refused as a likely key.

## Guarantees

- Only `framework.ai` fields and the matching `credentials.<name>.secret`
  are edited; comments and unrelated profile content are preserved.
- The resulting profile is validated with the project schema and the
  BYOK cross-field check before writing; on any failure `rift.yaml` is
  left untouched.
- Environment/policy setup is separate: `environments.<env>.exploration.allowed`
  and `exploration.policy` stay project decisions. Use `rift validate` for
  the full project check.

`explore` still requires the target environment to declare
`exploration.allowed: true` and a positive policy vocabulary; see the
[explore guide](explore-step5.md) and [unguided guide](explore-unguided.md).

Real-provider smoke evidence (clean Conduit read-only exploration using
only `rift configure` for provider setup): `docs/acceptance/configure-real-provider-smoke.md`.
