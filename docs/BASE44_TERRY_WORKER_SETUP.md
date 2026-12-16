# Base44 ↔ TERRY Worker — Block 1 integration notes

Status: inspected read-only; no Base44 files or secrets changed.

## Base44 app inspection

App: `Terrackia` (`6aca53b8ca230d105f86c2ea`).

Read-only profile:
- Framework: `vite_spa`.
- Backend runtime: `current`.
- Backend functions entitlement: enabled.
- Workflows entitlement: disabled.
- Core integrations are backend-functions-only.

The app already contains the TERRY/Agenmotor integration; do not create a duplicate:
- `base44/shared/terryTasks.ts`
- `base44/functions/agenmotorHealth/entry.ts`
- `base44/functions/agenmotorListTasks/entry.ts`
- `base44/functions/agenmotorGetTask/entry.ts`
- `base44/functions/agenmotorCreateTask/entry.ts`

The UI already calls those backend functions. No frontend redesign or builder-AI turn is needed.

At inspection time (2026-11) the app's own helper still read the legacy
names `AGENMOTOR_BASE_URL` and `ASSISTANT_API_TOKEN`; its secret-name
inventory contained neither, nor `TERRY_BRIDGE_TOKEN` or `TERRY_WORKER_URL`.
Secret values were not read. Existing unrelated secrets were not modified.

**Unified variable rule (E6.1):** Base44 stores exactly two values for TERRY:
`TERRY_WORKER_URL` (configuration, not a secret) and `TERRY_BRIDGE_TOKEN`
(the only TERRY secret in Base44). `AGENMOTOR_BASE_URL` is retired: Base44
never addresses Agenmotor directly, only the Worker. `ASSISTANT_API_TOKEN`
never goes into Base44: it is the local gateway credential and lives only in
the Agenmotor runtime.

## Exact minimal Base44 adjustment

Reuse the existing functions and change only the shared helper
`base44/shared/terryTasks.ts` after the Worker architecture and secrets are
ready:

- Replace the legacy lookup `AGENMOTOR_BASE_URL` with `TERRY_WORKER_URL`.
- Replace the legacy lookup `ASSISTANT_API_TOKEN` with `TERRY_BRIDGE_TOKEN`,
  then delete any `AGENMOTOR_BASE_URL` or `ASSISTANT_API_TOKEN` secret from
  Base44 if one was ever created.
- Update the user-facing missing-config/auth messages to name the Worker and
  `TERRY_BRIDGE_TOKEN`.
- Keep the fixed paths used by existing callers:
  `/v1/goals`, `/v1/tasks`, and `/v1/tasks/:id` as currently required.
- Keep HTTPS-only validation, private/loopback URL rejection, no-store,
  redirect rejection, timeout and one-request/no-retry behavior.

The existing functions already enforce admin access. In particular,
`agenmotorCreateTask` validates input, expects HTTP `202` and
`awaiting_approval`, normalizes the response, and does not return the
one-time `approvalToken` to the browser. It sets
`approval_token_retained: false`, so no approval token is currently retained
for a later approval flow. It does not auto-approve or expose an approval
endpoint. Keep that behavior for this test-only Block 1.

No new frontend function, component, route, entity, or workflow is required
for the initial connection check.

## Secrets and ownership

After the Worker is deployed and its final URL exists, add to Base44 Dashboard
→ Secrets:

- `TERRY_WORKER_URL`: the Worker base URL, e.g.
  `https://terry-agenmotor-bridge.<account-subdomain>.workers.dev`.
- `TERRY_BRIDGE_TOKEN`: a fresh high-entropy secret shared only by the
  Base44 backend and Cloudflare Worker.

Do not add `TERRY_SECURE_TOKEN` to Base44. It remains exclusively in the
Agenmotor runtime. In the selected outbound-relay design, Agenmotor's local
connector calls its loopback AssistantGateway with the existing
`ASSISTANT_API_TOKEN`; the gateway uses `TERRY_SECURE_TOKEN` internally
when invoking `TerryBridge`.

The relay will also need a distinct `TERRY_AGENT_CONNECTOR_TOKEN` shared
between the Cloudflare Worker and the Agenmotor runtime connector. It is not
the Base44 bridge token and must never be sent to the browser.

## Task response handling

The existing `agenmotorCreateTask` code normalizes the upstream response and
does not expose `approvalToken`. It explicitly reports
`approval_token_retained: false`. This is safe for the initial test, whose
only objective is to verify creation and leave the task in
`awaiting_approval`. The token expires after the configured TTL and is not
available for later approval.

When creation fails, the task never existed in Agenmotor. The repository
helper returns `{ error, taskId: null, status }` with a canonical task status
(`blocked` or `cancelled`), never a local `rejected` (E6.1). See
[BASE44_TERRY_ADAPTER.md](BASE44_TERRY_ADAPTER.md).

Before a future human-approval UI is implemented, add a server-only approval
token vault and a separate authenticated human action. Do not log the token
or persist it in browser storage, task metadata, analytics, or client-visible
entities. Do not add an auto-approval path.

## Why no Base44 change has been applied yet

The Worker has not been deployed, so there is no final
`TERRY_WORKER_URL`. The secret inventory confirms
`TERRY_BRIDGE_TOKEN` is not set. Base44's backend-function skill requires
the secret to exist before writing code that reads it. Therefore no function
or secret was changed and no builder-AI turn was sent.

The app profile confirms backend functions are enabled. The app's sandbox
file-edit tools report that they require the Builder plan. The platform's
direct coding API can save a backend file without a builder-AI turn, but saving
a backend function automatically deploys that function. Wait until the Worker
URL and shared secret exist, then make the single helper edit. No production
app deploy is required for that code-file change; do not call the app publish
endpoint.

## Network topology decision

The current reverse-proxy implementation in
`cloudflare/terry-bridge/src/index.ts` requires a reachable HTTPS
`AGENMOTOR_ORIGIN`. It cannot reach `127.0.0.1:8090` by itself.

Preferred no-domain/no-Oracle topology:
- Base44 backend → Worker `workers.dev`.
- Worker → SQLite-backed Durable Object mailbox.
- Agenmotor connector → outbound authenticated WebSocket to the Worker.
- Connector invokes its own local loopback AssistantGateway and returns the
  response over the WebSocket.
- No inbound port or public Agenmotor hostname is needed.

Use Durable Object WebSocket Hibernation to avoid active duration charges
while idle. Workers Free currently includes SQLite-backed Durable Objects,
subject to its free quotas. This topology requires a separate Worker relay
implementation and an Agenmotor runtime connector; it is not implemented by
the current reverse-proxy code.

Cloudflare official references:
- Quick Tunnels are temporary and change hostname:
  https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/
- SQLite-backed Durable Objects are available on Workers Free:
  https://developers.cloudflare.com/durable-objects/platform/pricing/
- WebSocket Hibernation keeps idle sockets connected without duration charges:
  https://developers.cloudflare.com/durable-objects/best-practices/websockets/
