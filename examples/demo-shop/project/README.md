# demo-shop — RIFT example project test repository

Phase 1 Web deterministic loop + Phase 2 knowledge reuse example. Serve the
site, then run regression:

```bash
node ../serve.mjs 4173 &
export RIFT_SECRET_DEMO_USERNAME=demo-user
export RIFT_SECRET_DEMO_PASSWORD=demo-pass
rift validate .
rift compile checkout.happy_path
rift regression checkout.happy_path
rift regression account.view_orders   # reuses identity.login
rift verify checkout-submit-order-v2  # candidate -> TESTED on gate success
# Phase 2 (no browser needed):
rift knowledge index                  # deterministic knowledge/index.json
rift knowledge resolve checkout.cart_ready  # zero gaps: login + cart reused
rift compile --check                  # generated plans reproduce, no drift
rift metrics                          # reuse 71.4% (5/7), exploration 0%
```

Without a real agent-browser/Chrome, point `RIFT_AGENT_BROWSER_BIN` at the
deterministic fake CLI used by the framework tests
(`tests/fixtures/fake-agent-browser.mjs`).
