# Terrackia Gateway & Agentic Wallet (foundation)
This package is intentionally **not connected to live money by default**.

## Files
- `orders.ts`: SQLite-persisted order creation, agent-scoped idempotency and constrained state transitions.
- `policy.ts`: agent enablement, currency/rail allowlists, per-order/daily/monthly ceilings.
- `ledger.ts`: SQLite WAL ledger in integer minor units; idempotency, balance updates and insufficient-funds checks execute in one `BEGIN IMMEDIATE` transaction. Default database: `~/.automaton/terrackia-gateway.sqlite`; override with `TERRACKIA_GATEWAY_DB`.
- `agent-wallet.ts`: SQLite-backed agent balances and durable future payment intents (never payment execution).
- `runtime.ts`: shared SQLite composition root for orders, ledger, wallet schedules, spend policies, Mercado Pago settlement and Airtm inbound receipt verification.
- `providers/mercadopago.ts`: Checkout Pro preference creation + webhook signature verifier.
- `webhooks/mercadopago.ts`: signature verification, authoritative payment lookup at MP, amount/order matching and idempotent order settlement. Customer revenue is not credited to an agent's spendable wallet.
- `providers/airtm.ts`: inbound USD receipt adapter contract; fail-closed until an Airtm-approved verifier is injected.

## Integration status
- Terry is the canonical assistant identity in the conversational system prompt and frontend branding. The legacy JARVIS bridge path/token names remain for compatibility.
- Terry mounts the Gateway runtime on the same SQLite connection used by the local backend. Authenticated routes cover policy registration, order creation/approval/checkout, wallet balances/schedules and treasury balances.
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
- `OrderService`, agent policies, wallet schedules and the ledger persist in the shared SQLite WAL database. Mercado Pago's verified approved-payment callback atomically marks the order paid and credits the merchant ARS revenue account; it does not credit an agent's spendable wallet. Airtm inbound receipts are credited to a separate USD revenue account only after an injected verifier returns a normalized confirmed receipt. This is an integration foundation, not production accounting: add reconciliation, audit logs, settlement operations and recovery procedures before real funds.
- Secrets belong in backend environment variables only; never commit them:
  `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `MP_WEBHOOK_URL`, `MP_SUCCESS_URL`, `MP_CANCEL_URL`, `MP_PENDING_URL`.

## Terry Gateway HTTP routes
All routes except provider webhooks require `Authorization: Bearer <TERRY_SECURE_TOKEN>`.
- `POST /v1/gateway/policies` — persist an agent spend policy (disabled wallets remain denied).
- `POST /v1/gateway/orders` — create an idempotent order; human approval is required by default.
- `POST /v1/gateway/orders/:id/approve` — record the authenticated owner's approval.
- `POST /v1/gateway/orders/:id/checkout` — create the provider checkout only after approval.
- `GET /v1/gateway/wallet/:agentId/:currency` — read an enabled agent wallet.
- `GET|POST /v1/gateway/wallet/:agentId/schedules` — persist intent-only schedules.
- `GET /v1/gateway/treasury/mercadopago` and `/airtm` — inspect merchant revenue balances.
- `POST /v1/gateway/webhooks/mercadopago` — signature-verified payment settlement.
- `POST /v1/gateway/webhooks/airtm` — disabled until an approved Airtm inbound verifier is injected.

Airtm's adapter intentionally does not invent API paths or mark transfers received without provider-side verification. Configure its official merchant integration in the deployment and inject a verifier through `createTerrackiaGateway({ airtmInboundVerifier })` before enabling inbound settlement.


## Local sandbox mode

Set `TERRACKIA_GATEWAY_MODE=mock` to enable credential-free, local-only payment simulation. The mode never contacts Mercado Pago or Airtm and never represents real funds.

- Mercado Pago mock checkout returns a local sandbox URL. Settle only an order that has passed the normal approval flow and entered `processing` using authenticated `POST /v1/gateway/sandbox/mercadopago/settle` with `orderId` and a unique `paymentId`.
- Airtm mock receiving is simulated with authenticated `POST /v1/gateway/sandbox/airtm/credit` using a unique `reference` and positive `amountMinor` (USD cents).
- Both simulation routes are hidden (404) unless mock mode is enabled and require the Terry bearer token. Credits are idempotent by simulation reference.
- The public provider webhooks remain signature/verifier-gated and are not replaced by sandbox simulation.

Use a separate sandbox database, e.g. `TERRACKIA_GATEWAY_DB=./.data/terrackia-sandbox.sqlite`. Never enable mock mode in production.
