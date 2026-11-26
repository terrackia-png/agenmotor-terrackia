# Terrackia Commercial Engine

- Local inference creates unpublished digital-product drafts and sales-page copy.
- SQLite persists drafts and verified incoming payments with provider/payment idempotency.
- Delivery is callable only after a verifier confirms an approved payment.

## Provider adapters

Implement and inject a PaymentWebhookVerifier for each provider. It must validate the authentic provider signature against the exact raw request body and, where required, query the provider API before returning an approved normalized payment. Never trust client-supplied status, amount, currency, order ID or product ID.

Implement and inject a DigitalDeliveryAdapter for the selected member-area/download system. Delivery must be idempotent by external order ID, including the crash window after remote delivery and before SQLite records success.

## Not activated

No Mercado Pago or Airtm credentials, API calls, webhook secrets, ManyChat account or social account are embedded. Provider identifiers are extension points, not claims that provider adapters exist. Without a verifier, payment webhooks fail closed. Generated products and sales copy remain drafts; no checkout, public publication, outbound payment, transfer, withdrawal or paid campaign is initiated.
