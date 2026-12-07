# TERRY ↔ Agenmotor Cloudflare Worker bridge

This is a narrow server-to-server HTTPS reverse proxy for the existing
Agenmotor AssistantGateway. It is intended to receive requests from a Base44
backend function through a stable `workers.dev` hostname.

## Allowed routes

- `GET /v1/goals`
- `GET /v1/tasks`
- `POST /v1/tasks`

All other routes are denied. In particular, the bridge does not expose task
approval/rejection, tool approvals, chat, wallet, payment, transfer, or other
write/action endpoints.

The Worker does not create or approve tasks itself. `POST /v1/tasks` is
forwarded unchanged to Agenmotor, whose existing contract returns HTTP 202 and
`awaiting_approval`. No approval route is proxied.

## Required Worker variables/secrets

- `AGENMOTOR_ORIGIN`: HTTPS origin only, with no path, query, or fragment.
- `TERRY_BRIDGE_TOKEN`: secret shared only between the Base44 backend and Worker.
- `ASSISTANT_API_TOKEN`: secret used by the Worker when authenticating to Agenmotor.

Do not place any of these values in browser code, public repositories, task
metadata, or logs. `TERRY_SECURE_TOKEN` remains exclusively in Agenmotor's
runtime environment and is not copied to Cloudflare or Base44.

The Base44 browser must call its own backend function. That function calls this
Worker with `Authorization: Bearer <TERRY_BRIDGE_TOKEN>`. The Worker replaces
that header with `Authorization: Bearer <ASSISTANT_API_TOKEN>` for Agenmotor.

## Critical network prerequisite

The Worker cannot reach `127.0.0.1:8090` on a user's PC. It requires an
already-running Agenmotor gateway reachable at a public HTTPS origin. This
repository does not currently identify an active hosted Agenmotor endpoint.
Until one exists, the Worker deliberately returns
`503 AGENMOTOR_ENDPOINT_NOT_CONFIGURED` or `502 AGENMOTOR_UNREACHABLE`.

A stable `workers.dev` hostname is not a tunnel and does not create a route
into a private machine. Cloudflare Quick Tunnels use temporary
`trycloudflare.com` hostnames; named Cloudflare Tunnels require a Cloudflare
zone/domain. This Worker proxy mode therefore remains separate from any future
host/network decision.

## Deploy later (not performed)

1. Create/choose a Cloudflare account on the Free plan.
2. From this directory, deploy with Wrangler after reviewing this source:
   `npx wrangler deploy`.
3. Configure `TERRY_BRIDGE_TOKEN` and `ASSISTANT_API_TOKEN` as Worker secrets.
4. Set `AGENMOTOR_ORIGIN` only after a real HTTPS Agenmotor endpoint exists.
5. Record the resulting `https://terry-agenmotor-bridge.<subdomain>.workers.dev`
   URL in Base44 backend configuration only (never in browser code with secrets).

No account, Worker, hostname, secret, or deployment is created by this source
commit. Do not deploy until the origin and credentials are available and the
test plan in `docs/CLOUDFLARE_WORKERS_BRIDGE_BLOCK1.md` is reviewed.
