# Demo shop decoy business rules

- Refunds are available only for orders in status `待支付` (awaiting payment)
  that have refund status `未申请`.
- Completed orders (`已完成`) and cancelled orders (`已取消`) are not eligible
  for a refund; attempting a refund on them must not reach `退款处理中`.
- A refund is complete only when the order's refund status changes to
  `退款处理中` after the refund request is confirmed.
