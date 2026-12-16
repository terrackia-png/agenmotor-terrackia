# TERRY ↔ Agenmotor Cloudflare relay (Block 1)

This branch replaces the public-origin reverse proxy with a Cloudflare Worker
and one SQLite-backed Durable Object relay. The Durable Object accepts one
outbound Agenmotor WebSocket. Base44 server requests are queued only in memory
for the duration of the request and forwarded over that socket; no public
Agenmotor origin, inbound PC port, domain, KV, or R2 is needed.

## Public routes

- `GET /v1/goals`
- `GET /v1/tasks`
- `GET /v1/tasks/:id` (read-only task detail)
- `POST /v1/tasks` (task creation only)

Everything else returns `404 ROUTE_NOT_ALLOWED`, including task approval and
rejection, tool approval, chat/action routes, wallet, payment, transfer, and
finance endpoints. Task creation remains subject to Agenmotor's existing
`awaiting_approval` contract; the relay never approves or starts a worker.

## Connector authentication and secret ownership

- `TERRY_BRIDGE_TOKEN`: Worker secret + Base44 backend secret; authenticates
  Base44-to-Worker HTTP requests.
- `TERRY_AGENT_CONNECTOR_TOKEN`: Worker secret + Agenmotor runtime secret;
  authenticates the outbound WebSocket using a subprotocol header, not a URL.
- `ASSISTANT_API_TOKEN`: Agenmotor runtime only; sent only from the connector
  to the local loopback AssistantGateway.
- `TERRY_SECURE_TOKEN`: Agenmotor runtime only; this connector never reads or
  transmits it.

The browser must never call the Worker directly or receive any of these
secrets. The Worker returns `503 AGENMOTOR_CONNECTOR_OFFLINE` when there is no
active WebSocket and `504` on connector timeout.

## Agenmotor client (opt-in)

`src/terry/worker-connector.ts` exports
`startTerryWorkerConnector()`. It is not auto-started. Runtime bootstrap may
call it only when `TERRY_REMOTE_BRIDGE_ENABLED=true`, with
`TERRY_WORKER_URL`, `TERRY_AGENT_CONNECTOR_TOKEN`, and
`ASSISTANT_API_TOKEN` configured. The default gateway is
`http://127.0.0.1:8090`; any override must remain a plain HTTP loopback origin.
The connector reconnects after disconnect and can be stopped through its
returned handle. It requires Node.js global WebSocket support (Node 22+).

The active lifecycle is wired in `src/index.ts`: after
`AssistantGateway.start()` succeeds, Agenmotor checks the explicit opt-in flag
and verifies the gateway's actual bind host is loopback before starting the
connector. It passes the actual bound host/port to the connector. Shutdown
stops connector ingress before draining workers and stopping AssistantGateway.
Startup/configuration errors fail closed and leave the local runtime running
without the remote connector.

## Configure/deploy later (not performed)

1. Review the Worker and connector source, then deploy from this directory with
   Wrangler only after explicit approval.
2. Configure Worker secrets `TERRY_BRIDGE_TOKEN` and
   `TERRY_AGENT_CONNECTOR_TOKEN`.
3. Configure the Agenmotor runtime with
   `TERRY_REMOTE_BRIDGE_ENABLED=true`,
   `TERRY_WORKER_URL=https://<worker>.<subdomain>.workers.dev`,
   `TERRY_AGENT_CONNECTOR_TOKEN`, and existing
   `ASSISTANT_API_TOKEN`.
4. Keep `TERRY_SECURE_TOKEN` local. Enable the connector only after the
   Worker and runtime settings are deliberately configured.
5. Only after the Worker hostname exists, update Base44's existing backend
   helper to use `TERRY_WORKER_URL` and `TERRY_BRIDGE_TOKEN`. Do not create
   duplicate functions or use the Base44 AI builder.

No account, Worker, secret, hostname, Base44 change, or production deployment
is created by this source branch.

## Exact environment and secret map (no values committed)

| Variable | Cloudflare Worker | Agenmotor runtime | Base44 backend |
|---|---|---|---|
| `TERRY_BRIDGE_TOKEN` | Secret; bearer auth for Base44 HTTP requests | Not used | Secret; same value as Worker |
| `TERRY_AGENT_CONNECTOR_TOKEN` | Secret; authenticates outbound connector WebSocket | Secret; same value as Worker | Never |
| `ASSISTANT_API_TOKEN` | Never | Secret; authenticates only to the local AssistantGateway | Never |
| `TERRY_SECURE_TOKEN` | Never | Secret; local TERRY API only | Never |
| `TERRY_REMOTE_BRIDGE_ENABLED` | Not used | Boolean opt-in; keep `false` or unset until the controlled test | Never |
| `TERRY_WORKER_URL` | Not used | HTTPS origin ending in `.workers.dev`; not a secret | Backend configuration; not browser input |

Unified rule (E6.1): Base44 keeps exactly `TERRY_WORKER_URL` and the secret
`TERRY_BRIDGE_TOKEN`. The legacy `AGENMOTOR_BASE_URL` is retired (Base44 only
talks to the Worker), and `ASSISTANT_API_TOKEN` never goes into Base44.

Do not put secret values in `wrangler.toml`, source files, frontend variables,
query strings, logs, or committed `.env` files. Configure Worker credentials
with Wrangler's secret store only after an approved deployment. Configure the
Agenmotor credentials in its runtime secret store. Configure
`TERRY_BRIDGE_TOKEN` only in Base44's backend secret store. The browser must
send requests to an existing Base44 backend function; it must not know the
Worker URL/token pair or call `workers.dev` directly.

The connector is disabled unless the runtime value is exactly
`TERRY_REMOTE_BRIDGE_ENABLED=true`. Missing/unset/false values do not open a
WebSocket. Do not enable it as part of this preparation.

## Controlled-test security gates

Before any live handshake, all of these must be true:

1. The Agenmotor AssistantGateway has successfully started and its actual bind
   address is loopback (`127.0.0.1`, `localhost`, or `::1`). The connector
   rejects non-loopback, non-HTTP, credential-bearing, or path-bearing local
   gateway URLs.
2. `TERRY_WORKER_URL` is an HTTPS Worker origin; the WebSocket uses WSS.
   Connector authentication is in the WebSocket subprotocol, never the URL.
3. The Worker accepts only the four documented read/create routes. Approval,
   rejection, tool-approval, chat, wallet, payment, transfer, publishing, and
   financial routes remain denied.
4. Creating a task is not approving it. A task that requires human approval
   remains `awaiting_approval`; the relay has no approval route and never
   starts a worker as a side effect of transport.
5. The one-use `approvalToken` remains exclusively in the trusted server-side
   approval flow. It must never be forwarded to, stored in, or returned to
   browser code. A future UI/backend must require an explicit human action;
   the bearer token alone does not attest a human identity.
6. `TERRY_SECURE_TOKEN` remains Agenmotor-local and is not read or transmitted
   by this connector.

## Minimal Base44 backend contract (preparation only)

The Base44 server helper should read `TERRY_WORKER_URL` and
`TERRY_BRIDGE_TOKEN` from backend-only configuration, validate that the
configured URL is an HTTPS `.workers.dev` origin, and call only:

- `GET /v1/goals`
- `GET /v1/tasks`
- `GET /v1/tasks/:id`
- `POST /v1/tasks`

It should add `Authorization: Bearer <TERRY_BRIDGE_TOKEN>` server-side,
forward only the expected JSON body for task creation, use a bounded timeout,
and return a sanitized status/body to the authenticated app client. It must
not accept an arbitrary destination URL, pass through arbitrary paths/headers,
or expose either secret, `TERRY_SECURE_TOKEN`, or `approvalToken` to the
browser. The existing Base44 helper is outside this repository; no Base44
source file or secret was changed by this commit.
