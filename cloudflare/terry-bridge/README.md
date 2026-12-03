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
