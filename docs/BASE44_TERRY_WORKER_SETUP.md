# Base44 ↔ TERRY Worker — Block 1 integration notes

Status: inspected read-only; no Base44 files or secrets changed.

## Base44 app inspection

App: `Terrackia` (`6aca53b8ca230d105f86c2ea`).

Read-only agent profile:
- Framework: `vite_spa`.
- Backend runtime: `current`.
- Backend functions entitlement: enabled.
- Workflows entitlement: disabled.
- Core integrations are backend-functions-only.

The current secret-name inventory does not include `TERRY_BRIDGE_TOKEN`,
`TERRY_WORKER_URL`, or `TERRY_SECURE_TOKEN`. Secret values were not read.
Existing unrelated secrets were not modified.

## Required Base44 boundary

The browser must call a Base44 backend function, never the Worker directly.

Suggested function name: `terryTasks`.

The function accepts only a fixed action enum:
- `goals` → Worker `GET /v1/goals`
- `list` → Worker `GET /v1/tasks`
- `create` → Worker `POST /v1/tasks`

It must not accept an arbitrary URL, path, HTTP method, or forwarding headers
from the browser. It must authenticate the Base44 user and enforce the intended
admin/operator role before forwarding. The Worker URL and bridge bearer token
are read only inside the backend function.

## Secrets to add after the Worker route exists

- `TERRY_WORKER_URL`: public Worker base URL, for example
  `https://terry-agenmotor-bridge.<account-subdomain>.workers.dev`.
- `TERRY_BRIDGE_TOKEN`: a fresh high-entropy random secret shared between
  Base44 backend and the Worker.

Do not add `TERRY_SECURE_TOKEN` to Base44. It remains only in the Agenmotor
runtime. The Worker-to-Agenmotor local call authenticates with the gateway's
`ASSISTANT_API_TOKEN`; the task bridge reads `TERRY_SECURE_TOKEN` from the
Agenmotor process environment internally.

The Worker URL is not a credential, but keeping it in backend configuration
avoids hardcoding environment-specific addresses in the frontend.

## Task response handling

For the initial Block 1 verification, the Base44 function must never return
`approvalToken` to the browser. It should return only the task identifier,
status, and a sanitized message. It must not call an approval or rejection
route. The task must remain `awaiting_approval`.

The current PR #29 Worker deliberately does not expose approval/rejection.
Before a later human-approval UI is implemented, the one-time
`approvalToken` needs a server-only storage path and an explicit authenticated
human action. Do not log it or persist it in browser storage, task metadata,
analytics, or client-visible entities.

## Minimal server-side request behavior

1. Build the Worker URL from the server-side `TERRY_WORKER_URL` value and a
   hard-coded route selected from the action enum.
2. Send `Authorization: Bearer <TERRY_BRIDGE_TOKEN>` from the backend only.
3. Forward only the validated task fields: `goalId`, `title`, optional
   `agentRole`, and bounded `metadata`.
4. Use a short timeout and `cache: no-store`.
5. Preserve upstream HTTP status; sanitize the `POST /v1/tasks` response by
   removing `approvalToken` before returning it to the browser.
6. Do not expose any approval, tool-approval, wallet, payment, transfer, or
   arbitrary proxy action.

## Why no Base44 change has been applied yet

The Worker has not been deployed, so there is no final `TERRY_WORKER_URL`.
The app secret inventory also confirms that `TERRY_BRIDGE_TOKEN` is not set.
Base44's backend-function skill requires the secret to exist before writing a
function that reads it. Therefore no function or secret was created and no
builder-AI turn was sent. This avoids spending builder credits and avoids
creating a half-configured endpoint.

Base44's read-only profile confirms backend functions are enabled on this app.
The separate sandbox file-edit tools report that they require the Builder plan;
the platform's direct coding API is the no-builder-credit path to assess once
the required secret and final architecture are ready. No production deploy was
performed.

## Network topology decision

The current reverse-proxy implementation in `cloudflare/terry-bridge/src/index.ts`
requires a reachable HTTPS `AGENMOTOR_ORIGIN`. It cannot reach
`127.0.0.1:8090` by itself.

Preferred no-domain/no-Oracle topology for a later implementation:
- Base44 backend → Worker `workers.dev`.
- Worker → SQLite-backed Durable Object mailbox (Workers Free-compatible).
- Agenmotor connector → outbound authenticated WebSocket to the Worker.
- The connector invokes its own local loopback AssistantGateway, then returns
  the response over the WebSocket.
- No inbound port or public Agenmotor hostname is needed.

Use Durable Object WebSocket Hibernation to avoid keeping the object actively
running while the agent is idle. Verify current Free-plan quotas before
deployment. This topology requires a separate implementation and runtime
connector; it is not implemented by the current reverse-proxy code.

Cloudflare official references:
- Quick Tunnels are temporary and change hostname:
  https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/
- SQLite-backed Durable Objects are available on Workers Free:
  https://developers.cloudflare.com/durable-objects/platform/pricing/
- WebSocket Hibernation keeps idle sockets connected without duration charges:
  https://developers.cloudflare.com/durable-objects/best-practices/websockets/
