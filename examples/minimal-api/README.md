# Check an API with RIFT

This project has one scenario, `service.readiness`. The
`service.check_health` capability uses an HTTP recipe to call `GET /health`
and extract `$.status`. The `service.ready` contract requires the value
`ready`. An HTTP 200 response on its own cannot satisfy the contract.

## Offline checks

From the repository root, install dependencies and build once with
`pnpm install --frozen-lockfile` and `pnpm build`. These checks then run
without a server, credentials or network access:

```sh
node apps/cli/dist/main.js validate examples/minimal-api
node apps/cli/dist/main.js api check --project examples/minimal-api
node apps/cli/dist/main.js compile --check --project examples/minimal-api
```

These check the project, compare the recipe with `api/openapi.yaml` and
reproduce the committed plan. After changing the recipe, regenerate it with
`node apps/cli/dist/main.js compile service.readiness --project examples/minimal-api`.

## Optional local regression

Start the loopback stub from the repository root in one terminal:

```sh
node examples/minimal-api/stub.mjs
```

In a second terminal at the same root, run the scenario on a temporary copy
so the evidence stays outside the example. The recipe resolves the
`health-token` reference at runtime. Use a disposable value for the stub,
which ignores the authorization header.

```sh
work=$(mktemp -d)
cp -R examples/minimal-api "$work/project"
RIFT_SECRET_HEALTH_TOKEN=$(node -p "require('node:crypto').randomUUID()") \
  node apps/cli/dist/main.js regression service.readiness --env local --project "$work/project"
```

The assertion should pass with `service_status="ready"`. For a failing
example, stop the stub with Ctrl+C, restart it with
`node examples/minimal-api/stub.mjs starting` and repeat the regression.
The HTTP response still succeeds, but the assertion reports `starting`
and the command exits with status 1. Stop the stub when finished.

This tests the local HTTP and assertion paths only. It does not verify a
deployed service or its authentication.
