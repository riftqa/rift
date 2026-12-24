# demo-shop — Phase 1 + Phase 2 example

Tiny dependency-free static site (`index.html` + `app.js`, serve with
`node serve.mjs 4173`) plus a RIFT project test repository in `project/`.

The checkout page deliberately has **two** 提交订单 buttons — one inside the
`order-summary` container (creates the order) and one in the footer (does
not) — proving scope disambiguation: the scoped recipe clicks the right
one; a no-scope recipe fails on ambiguity instead of clicking the first.

Demo credentials (fixture only): `demo-user` / `demo-pass`, supplied via
`RIFT_SECRET_DEMO_USERNAME` / `RIFT_SECRET_DEMO_PASSWORD`.

The project also carries the Phase 2 reuse proof: scenario
`checkout.cart_ready` recombines `identity.login` + `cart.add_item`, resolves
against the knowledge registry with zero gaps, and its generated plan is
committed under `project/generated/` for compile-drift checking.

`examples/demo-shop/android-fixture/` holds a source-only native Android
fixture app (`com.example.demoshop`) used to run the existing Android
recipes on a physical device (see its README and
`docs/acceptance/mobile-real-device.md`).

See `project/README.md`, `docs/guides/phase1-web-loop.md`, and
`docs/guides/phase2-knowledge-reuse.md`.
