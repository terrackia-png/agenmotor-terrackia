# Terrackia Gateway & Agentic Wallet (foundation)
This package is intentionally **not connected to live money by default**.

## Files
- `orders.ts`: idempotent order creation and constrained state transitions.
- `policy.ts`: agent enablement, currency/rail allowlists, per-order/daily/monthly ceilings.
- `ledger.ts`: integer minor-unit ledger with no negative balances and idempotent entry IDs.
- `agent-wallet.ts`: agent balance queries and future payment intents (not payment execution).
- `providers/mercadopago.ts`: Checkout Pro preference creation + webhook signature verifier.
- `webhooks/mercadopago.ts`: signature verification, authoritative payment lookup at MP, idempotent credit.
- `providers/airtm.ts`: disabled adapter placeholder pending Airtm's verified merchant API contract.

## Safety gates
- Human approval is required by default in `OrderService`.
- Agent policies must explicitly enable wallet, currencies, rails and limits.
- Webhook credits only after signature validation **and** querying MP's API.
- Never accept browser redirects as payment proof.
- Airtm stays disabled; do not guess endpoints or automate settlements.
- This in-memory ledger is a development foundation, not production accounting. Persist with transactional DB, reconciliation, audit logs and concurrency controls before real funds.
- Secrets belong in backend environment variables only; never commit them:
  `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `MP_WEBHOOK_URL`, `MP_SUCCESS_URL`, `MP_CANCEL_URL`, `MP_PENDING_URL`.
