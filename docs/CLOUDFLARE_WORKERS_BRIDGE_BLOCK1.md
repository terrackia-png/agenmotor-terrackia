# Block 1 — Cloudflare Workers bridge (zero-spend preparation)

Status: source/configuration prepared in an isolated branch; not deployed.

## Goal and boundary

Provide a stable HTTPS `workers.dev` ingress for the Base44 backend to reach
Agenmotor's existing AssistantGateway. This is a reverse proxy only. It does
not host Agenmotor, move SQLite, run Qwen, approve tasks, or enable financial
operations.

The implementation is isolated under `cloudflare/terry-bridge/`. It does not
modify PR #8, PR #28, runtime configuration, database code, local files, or the
stash.

## Existing Agenmotor contract (PR #28 branch)

- `GET /v1/goals`: list active goals.
- `GET /v1/tasks`: list latest tasks.
- `POST /v1/tasks`: requires an existing `goalId` and non-empty `title`.
- Successful task creation returns HTTP `202`, a `taskId`, status
  `awaiting_approval`, and a one-time `approvalToken`.
- `POST /v1/tasks/:id/approve` and `/reject` exist upstream but are explicitly
  excluded from the Worker allowlist.
- The gateway authenticates with `ASSISTANT_API_TOKEN` (or its configured
  gateway token). Task routes additionally require `TERRY_SECURE_TOKEN` inside
  the Agenmotor process and an initialized `TerryBridge`.

## Request path

```text
TERRY UI (browser)
  -> Base44 backend function (server-side session/permission check)
  -> https://<worker>.<account-subdomain>.workers.dev
       Authorization: Bearer TERRY_BRIDGE_TOKEN
  -> Cloudflare Worker (strict method/path allowlist)
       Authorization: Bearer ASSISTANT_API_TOKEN
  -> HTTPS Agenmotor origin
  -> AssistantGateway -> TerryBridge -> existing runtime/database
```

The Worker never accepts an origin/target URL from the caller. It uses only the
server-configured `AGENMOTOR_ORIGIN`, requires HTTPS, blocks redirects, limits
request bodies, sends no browser cookies, and does not enable CORS. The browser
must not call the Worker directly.

## Secrets and ownership

| Name | Where it belongs | Purpose |
| --- | --- | --- |
| `TERRY_BRIDGE_TOKEN` | Cloudflare Worker secret + Base44 backend secret | Authenticates Base44 backend to Worker |
| `ASSISTANT_API_TOKEN` | Cloudflare Worker secret + Agenmotor runtime secret | Worker authenticates to AssistantGateway |
| `TERRY_SECURE_TOKEN` | Agenmotor runtime only | Existing TerryBridge internal authorization |
| `AGENMOTOR_ORIGIN` | Cloudflare Worker variable | HTTPS origin of a reachable Agenmotor gateway |

No real secret values are committed. Do not reuse one token for all three
purposes. Do not expose the one-time `approvalToken` to logs or browser
telemetry.

## What is ready now

- A dedicated Worker source with allowlist for exactly the three read/create
  routes.
- A Wrangler config enabling the standard `workers.dev` route; no custom
  domain is configured.
- Separate credentials for Base44→Worker and Worker→Agenmotor.
- Explicit 503 behavior until an HTTPS Agenmotor origin is configured.
- Approval/rejection and finance-related routes are not proxied.
- No deployment, Base44 edit, Cloudflare account action, or local PC command
  has been performed.

## What is not yet possible

A Worker cannot reach the existing loopback listener at
`127.0.0.1:8090`. A public stable hostname alone does not bridge into a
private PC or notebook. A real reachable HTTPS Agenmotor endpoint is still
required. Cloudflare Quick Tunnels are temporary and change hostname; a named
Cloudflare Tunnel requires a Cloudflare-managed domain. This branch therefore
does not pretend that TERRY is already connected.

## Test plan once an endpoint is active

Run only against a non-production test goal and a test runtime/database, after
the owner identifies the actual Agenmotor host and confirms its configured
`dbPath`. Do not assume Windows is the active runtime host.

1. **Worker auth:** missing/wrong `TERRY_BRIDGE_TOKEN` → HTTP `401`.
2. **Allowlist:** `POST /v1/tasks/:id/approve`, `/reject`, any tool-approval,
   wallet, payment, transfer, or arbitrary path → HTTP `404`.
3. **Origin safety:** missing origin → `503`; non-HTTPS/path/query origin →
   `503`; unreachable origin → `502`.
4. **Read path:** authenticated `GET /v1/goals` and `GET /v1/tasks` reach
   Agenmotor and return its status/body.
5. **Create path:** authenticated `POST /v1/tasks` with an existing test
   `goalId` and title returns HTTP `202`, status `awaiting_approval`.
6. **No auto-approval:** verify the task remains `awaiting_approval`; do not
   call approval/rejection routes and do not start a worker for this test.
7. **Secret hygiene:** verify no bearer token or `approvalToken` appears in
   browser requests, response logs, task metadata, or committed files.

## Release gates

- Review the Worker source and run its isolated typecheck/tests without touching
  the protected local runtime.
- Obtain an actual HTTPS Agenmotor origin.
- Configure Cloudflare Worker secrets and Base44 backend secrets manually;
  no credentials are requested or stored in this repository.
- Deploy the Worker only after explicit approval and after verifying the
  account remains on the Free plan.
- Configure Base44 backend-to-Worker call only after the Worker hostname is
  available. Do not use the Base44 AI builder or spend builder credits.
- Do not merge PR #8 or PR #28 as part of this block.
