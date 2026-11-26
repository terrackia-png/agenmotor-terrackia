# Hotmart integration — implementation status

## Current scope

The first integration slice lives in `src/integrations/hotmart.ts`. It is deliberately provider-specific and side-effect free:

- verifies `X-HOTMART-HOTTOK` using a constant-time SHA-256 digest comparison;
- does not accept credentials in query strings;
- normalizes the stable v2 webhook envelope and the product, buyer, purchase and subscription identifiers;
- maps purchase events to entitlement intents;
- preserves the paid-through date for subscription cancellation;
- exposes timestamp ordering so delayed/replayed older events cannot overwrite newer state.

The module does **not** open an HTTP listener, persist events, grant course access, create revenue records, call Hotmart APIs, or contact buyers. No real payments or fulfilment are enabled.

## Event policy

| Hotmart event | Intent | Notes |
| --- | --- | --- |
| `PURCHASE_APPROVED`, `PURCHASE_COMPLETE` | `grant` | Candidate for course entitlement after persistent idempotency and product mapping are implemented. |
| `PURCHASE_CANCELED`, `PURCHASE_REFUNDED`, `PURCHASE_CHARGEBACK` | `revoke` | Must be applied only if this event is newer than the last applied event for the transaction. |
| `PURCHASE_PROTEST`, `PURCHASE_DELAYED`, `PURCHASE_EXPIRED` | `hold` | Do not grant access based on a pending/overdue state. |
| `SUBSCRIPTION_CANCELLATION` | `schedule_revoke` | Retain access through `date_next_charge` when supplied; cancellation alone must not erase already-paid access. |
| Other events | `ignore` | Acknowledge/record separately when a durable receiver is added. |

## Required next implementation steps

1. Add a durable webhook inbox with a unique provider event ID and transaction/product indexes. The event insert and entitlement update must be atomic.
2. Add a receiver deployed on an HTTPS endpoint reachable by Hotmart. It must verify the Hottok before parsing, enforce a small body limit, acknowledge quickly, and enqueue durable processing.
3. Map Hotmart product IDs to Terrackia course IDs explicitly. Unknown products must be quarantined, never auto-granted.
4. Add a course entitlement record keyed by buyer identity + course, with source transaction, state, paid-through date, last event timestamp, and audit trail.
5. Implement retries/dead-letter handling and a replay tool. Never use in-memory idempotency for production.
6. Add optional Hotmart Sales API confirmation for high-value or ambiguous events before granting access.
7. Only after sandbox tests and human review, configure a real Hotmart webhook. Do not add payment credentials or enable real fulfilment during development.

## Operational constraints

- Keep Hotmart as the first sales provider; do not add Stripe.
- Do not store Hottok, buyer documents, payment details, or raw secrets in Git.
- Do not treat webhook payloads as proof of funds received by Terrackia; they are provider notifications that must be authenticated and reconciled.
- Keep all financial movements, refunds issued by Terrackia, publication, and external communications outside the automatic workflow unless separately approved.
- Revenue reporting must distinguish projected amounts from provider-confirmed transactions and must not be inferred from a webhook alone.

## Validation

Unit tests are in `src/__tests__/hotmart-integration.test.ts`. They cover token checks, event normalization, event-to-intent mapping, paid-through cancellation, timestamp ordering, and malformed input. The GitHub Actions status for the new commits must be checked before treating the tests as passed.
