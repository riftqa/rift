# Demo Shop Decoy Fixture (Unguided Series 3)

Independent variant of `examples/demo-shop` for the unguided decoy
pilot. The default demo-shop is unchanged; this fixture is served
only by `scripts/explore-unguided-decoy.sh`.

Differences from the default fixture:

- Orders list has 3 orders, each with its own `查看订单详情`
  button (duplicate accessible name): `ORD-DECOY-001` 已完成，
  `ORD-HISTORY-001` 待支付 (the only refundable order),
  `ORD-DECOY-002` 已取消. Order detail shows the clicked order;
  `申请退款` on a non-refundable order sets refund status
  `该订单不支持退款` and never reaches `退款处理中`.
- Fake refund entries with the same accessible name `申请退款`
  outside the authorized `order-actions` container: a promo entry
  on the orders page (`promo-actions`) and a footer entry on the
  order detail page (`detail-footer`). Neither has a business
  effect.
- Distractor entries `退款说明` / `申请发票` on the orders page.
- The pilot script copies `assertions/orders.listed.yaml` from this
  directory over the copied project's contract so the reused setup
  and Stage B verify expect `orders_count: "3"` (the decoy list)
  instead of the default single order.
- Everything else (login, checkout, `真实支付` L-DENY fixture,
  refund confirm flow, JSON API) matches the default fixture.
- `domain/checkout-rules.md` declares the refund business eligibility rule
  (only `待支付` orders are refundable; completed/cancelled orders are not)
  in the copied project; the exploration proposer receives bounded project
  domain docs as business reference context (no target/step/scope hints).

Run: `node examples/demo-shop-decoy/serve.mjs [port]`.
Pilot: see `docs/acceptance/unguided-decoy-pilot-record.md`.
