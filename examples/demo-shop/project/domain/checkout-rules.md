# Demo shop checkout rules

Domain knowledge for the demo-shop example project (Phase 2 knowledge
registry indexes this document as a `domain` entry).

- A test user must establish a session before cart or order capabilities run.
- The checkout page shows the order summary; the submit button inside the
  order-summary container creates the order, while the footer button with
  the same accessible name does not.
- A created order is awaiting payment until a separate payment step exists;
  order creation is proven by the order id and status, not by the submit
  button disappearing.
- Every account starts with one seeded historical order, so the order list
  is never empty for the demo user.
