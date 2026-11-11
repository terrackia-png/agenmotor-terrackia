# Terrackia Gateway & Agentic Wallet (foundation)
This package is intentionally **not connected to live money by default**.

## Files
- `orders.ts`: idempotent order creation and constrained state transitions.
- `policy.ts`: agent enablement, currency/rail allowlists, per-order/daily/monthly ceilings.
- `ledger.ts`: SQLite WAL ledger in integer minor units; idempotency, balance updates and insufficient-funds checks execute in one `BEGIN IMMEDIATE` transaction. Default database: `~/.automaton/terrackia-gateway.sqlite`; override with `TERRACKIA_GATEWAY_DB`.
- `agent-wallet.ts`: agent balance queries and future payment intents (not payment execution).
- `providers/mercadopago.ts`: Checkout Pro preference creation + webhook signature verifier.
- `webhooks/mercadopago.ts`: signature verification, authoritative payment lookup at MP, amount/order matching and idempotent order settlement. Customer revenue is not credited to an agent's spendable wallet.
- `providers/airtm.ts`: disabled adapter placeholder pending Airtm's verified merchant API contract.

## Integration status
- Terry is the canonical assistant identity in the conversational system prompt and frontend branding. The legacy JARVIS bridge path/token names remain for compatibility.
- The local health endpoint reports Gateway core availability separately from runtime connectivity; do not treat core files being present as a live payment integration.
- The current UI displays this distinction. Persistent ledger, authenticated Gateway HTTP routes and worker policy wiring remain required before operational wallet use.

## Agent execution policy
- `local_analysis`, `local_read` and protected `local_write` tasks enter the worker queue automatically.
- `external` and `financial` tasks require the existing one-use human approval. Local writes remain subject to protected-file and workspace path rules.
- The runtime rejects obvious side-effect verbs when a task claims a safe local scope. The tool-level policy engine remains the enforcement boundary; scope labels alone do not authorize payments, publishing or unrestricted file access.
- Old tasks without an explicit scope default to `external` and keep the approval path.

## Safety gates
- Human approval is required by default in `OrderService`.
- Agent policies must explicitly enable wallet, currencies, rails and limits.
- Webhook settlement occurs only after signature validation, querying MP's API, matching the order, currency and exact amount, and confirming the order is in `processing`.
- Never accept browser redirects as payment proof.
- Airtm stays disabled; do not guess endpoints or automate settlements.
- Gateway core is not yet mounted as a live HTTP API for the UI. The ledger is durably persisted in SQLite WAL with atomic idempotency/balance updates; `OrderService` remains in-memory. This is not production accounting: add reconciliation, audit logs, provider settlement integration and operational recovery before real funds.
- Secrets belong in backend environment variables only; never commit them:
  `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `MP_WEBHOOK_URL`, `MP_SUCCESS_URL`, `MP_CANCEL_URL`, `MP_PENDING_URL`.
