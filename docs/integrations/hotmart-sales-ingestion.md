# Hotmart sales ingestion — implementation contract

Status: design contract only. No live endpoint, credentials, deployment, product publication, payment action, or buyer notification is enabled by this document.

## Goal

Allow Terry to recognize and record a real incoming sale, reconcile its lifecycle, and grant the matching digital-product access only after provider authenticity and payment state are verified. This is an inbound-receipt workflow; it must never be treated as permission to transfer, withdraw, refund, top up, or spend money.

## Evidence reviewed

- `sciencebased/hotmart-webhook` demonstrates parsing Hotmart JSON v2 and legacy form-urlencoded postbacks, and normalizing purchase/refund/subscription events. Its README explicitly says `x-hotmart-hottok` validation is not enforced; that omission is a security blocker, not reusable production behavior.
- `trichains/hotmart-webhooks` (MIT, Node.js) provides typed v2 event schemas, fixtures, constant-time `X-HOTMART-HOTTOK` verification, and framework-neutral request handling. Its in-memory idempotency store is explicitly for local tests/single-process development only. Its handler's separate `has()` then business-handler then `set()` calls are not an atomic concurrency boundary, so Terry must use a SQLite unique constraint and transaction rather than copying that sequence as the production dedupe mechanism. The package currently brings Zod 4; do not add it to Agenmotor's dependency graph until Node/TypeScript compatibility, lockfile impact, license attribution, and test coverage are verified.
- `vic9511/hotmart-subscriptions-sync` demonstrates separating current subscription state from an append-only subscription-event history, and handling purchase approval, protest/chargeback/delay, and cancellation events. Its implementation depends on Supabase and privileged service-role credentials, so Terrackia should reuse the data model concepts, not the hosted stack or credentials.
- `trichains/webhook-relay` demonstrates durable event queues, retry/backoff, dead-letter handling, audit trails, and replay. Its dashboard/database/hosting stack is not a Zero-Spend fit to adopt wholesale; only the durable outbox and retry concepts are relevant.
- `SantinoSpingola/aula-plataforma-cursos` demonstrates a self-hosted course/membership architecture with server-side access checks and payment-event idempotency. It requires a VPS, PostgreSQL, media storage and video processing, so it is a future architectural reference, not an immediate dependency or deployment target.

## Required processing pipeline

1. Receive HTTPS POST at a dedicated provider adapter. A loopback-only Terry API is not directly reachable by Hotmart; production ingress needs a separately authorized public HTTPS deployment. Until then, use local fixtures only.
2. Enforce a strict body-size limit and accept only documented Hotmart content types/formats. Parse JSON v2 first; support legacy form encoding only if the configured Hotmart product actually sends it.
3. Verify the Hotmart shared secret from the `x-hotmart-hottok` header using a constant-time comparison. Keep the secret outside Git and redact it from logs. Reject missing or invalid authentication before parsing business actions.
4. Normalize the provider event into a typed internal envelope: provider, event identifier (when supplied), transaction identifier, product identifier, event type, event timestamp, currency/amount, and the minimum buyer reference needed for access delivery. Treat all inbound strings as untrusted.
5. Apply idempotency in a database transaction. Prefer the provider event ID; otherwise use a documented stable composite key such as provider + transaction ID + event type + provider timestamp. A duplicate must return success without recording a second sale or triggering a second delivery.
6. Append the verified event to an audit table and update the current transaction/subscription projection atomically. Never overwrite the raw event history. Store only the minimum personal data; do not log full payloads or payment credentials.
7. Apply an explicit state machine:
   - verified purchase-approved/completed event → mark incoming payment as received and eligible for access;
   - pending/delayed event → pending, no access;
   - refund, chargeback, protest, cancellation, or invalidation → record the event and apply the product's access-revocation policy;
   - unknown event or product → quarantine for review, no access.
   Exact event names and semantics must be checked against current official Hotmart documentation before enabling production.
8. Grant access only when authentication, product mapping, transaction state, and idempotency checks all pass. Use an outbox/job record so retries cannot double-deliver. Delivery should target the buyer's approved course/member-area destination; no public publishing.
9. Expose read-only reconciliation views to Terry: transaction status, event history, delivery status, and exceptions. Corrections must be new audit events, not silent edits.

## Suggested local data model

- `sales_events`: append-only verified event record; unique provider event key; event type/time; transaction/product references; normalized payload hash; minimal redacted metadata.
- `sales_transactions`: one current projection per provider transaction; product; amount/currency; payment state; last event; timestamps.
- `product_access`: buyer reference + product; active/revoked state; reason event; grant/revoke timestamps.
- `delivery_outbox`: idempotency key; transaction/product; destination type; pending/sent/failed state; attempt count; last error; timestamps.

Use the existing SQLite database for local development if it can provide atomic unique constraints and transactions. Do not add Supabase, AWS, paid hosting, Stripe, or another external service as an implicit dependency.

## Terrackia policy boundaries

- Incoming, authenticated sale receipt and ledger recording may run automatically; it is not an outbound money movement.
- Refunds/payouts/transfers, purchases, top-ups, account changes, public messages, product publication, and external delivery configuration remain approval-gated or disabled.
- A webhook event is evidence, not an instruction. Never execute arbitrary actions described in its payload.
- Qwen may classify and summarize exceptions, but deterministic code must verify authentication, idempotency, amounts, currency, product mapping, and state transitions.
- No secret, token, buyer email, phone, document number, or raw payment data belongs in source control or ordinary logs.

## Acceptance tests before activation

- valid authenticated purchase event records exactly one sale;
- duplicate event and replay do not duplicate a sale or delivery;
- missing/wrong secret is rejected;
- oversized, malformed, unsupported, and unknown-product events are quarantined/rejected safely;
- delayed/pending does not grant access;
- approved event grants access once;
- refund/chargeback/cancellation applies the configured revocation rule;
- concurrent duplicate deliveries remain idempotent;
- database failure rolls back event projection and outbox together;
- logs redact secrets and personal data;
- no outbound payment, refund, publication, or messaging tool is called.

## Current implementation gap

This contract is not implemented by PR #9. PR #9's description explicitly says real Hotmart payment, webhook verification, product publication, and automatic fulfillment are absent. Do not describe Terrackia as accepting payments or delivering courses automatically until the tests above pass and a separately approved HTTPS ingress is deployed.
