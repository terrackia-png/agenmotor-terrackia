# Block 1 — Durable Object + outbound WebSocket relay

Status: implementation source committed on an isolated branch; Node 20/22 CI typechecks,
builds, full test suites, dependency audit, and isolated TERRY security tests passed
in CI run #2199. Not deployed, not activated, and not yet end-to-end tested.

## Data path

```text
Base44 backend (server-side only)
  -> Worker HTTPS: GET goals/tasks/task detail; POST task creation
  -> SQLite-backed Durable Object (one active connector)
  -> outbound WSS connection initiated by Agenmotor
  -> local AssistantGateway at 127.0.0.1:8090
  -> existing Agenmotor/TerryBridge runtime
```

Agenmotor makes the outbound connection, so no public PC port or
`AGENMOTOR_ORIGIN` is needed. The Durable Object returns
`503 AGENMOTOR_CONNECTOR_OFFLINE` when no connector is connected and
`504 AGENMOTOR_CONNECTOR_TIMEOUT` if the local runtime does not answer.

## Security boundary

- Base44-to-Worker HTTP uses `TERRY_BRIDGE_TOKEN`.
- Worker-to-agent WebSocket uses `TERRY_AGENT_CONNECTOR_TOKEN`.
- Agenmotor-to-local-gateway uses `ASSISTANT_API_TOKEN`.
- `TERRY_SECURE_TOKEN` is never read by the connector and stays in Agenmotor.
- Only `GET /v1/goals`, `GET /v1/tasks`, `GET /v1/tasks/:id`, and
  `POST /v1/tasks` are relayed.
- Approval/rejection, tool approval, wallet, payments, transfers, and all
  other routes are denied with 404. Task creation must remain
  `awaiting_approval`; no approval action is exposed.
- The connector defaults off. It requires explicit
  `TERRY_REMOTE_BRIDGE_ENABLED=true` and all required runtime settings.
- Worker rejects browser Origin requests; Base44 must call server-side.

## What is implemented

- Worker route allowlist, Base44 token check, bounded JSON request body.
- Durable Object SQLite binding and WebSocket endpoint.
- Single-agent request/response relay with offline 503 and timeout 504.
- Agenmotor outbound client with reconnect, loopback-only gateway target,
  independent connector/gateway credentials, and safe-route allowlist.
- Copy-only Base44 adapter helpers are present in this PR but are not imported
  into or deployed from the Base44 app; no Base44 secrets, Builder credits,
  local PC, SQLite application DB, or stash were touched.

## What remains before a real test

1. **Runtime lifecycle wiring — implemented:** `src/index.ts` starts the
   connector only after `AssistantGateway.start()` succeeds, only when
   `TERRY_REMOTE_BRIDGE_ENABLED=true`, and only if the actual gateway bind
   address is loopback. It passes the gateway's actual host/port to the
   connector. Shutdown stops the connector before stopping AssistantGateway.
   Startup errors fail closed and do not prevent the local runtime from
   continuing.
2. **Typecheck/tests — passed in CI run #2199:** Node 20 and 22 both completed
   Agenmotor typecheck, Cloudflare Worker/Durable Object typecheck, workspace builds,
   and the full test suite. The dedicated TERRY relay/security job passed (58/58),
   and the dependency audit reported zero findings. This verifies CI only, not a live network handshake.
3. **Cloudflare setup:** create Worker/Durable Object on Free tier, configure
   the two Worker secrets, deploy only after explicit approval.
4. **Agenmotor runtime configuration:** set the opt-in flag, Worker URL,
   connector token, and existing `ASSISTANT_API_TOKEN` on the actual runtime
   host. The client uses the bound gateway port, not a guessed default.
5. **Base44 helper:** only after Worker hostname exists, minimally switch the
   existing backend helper from direct Agenmotor URL to Worker URL and use
   `TERRY_BRIDGE_TOKEN`. No Builder credits or UI redesign.
6. **Real test:** use a disposable test goal/runtime. Verify unauthorized 401,
   forbidden approval/finance routes 404, no connector 503, read routes 200,
   create task 202/`awaiting_approval`, no approval token in browser, and
   disconnect/reconnect behavior. Never call approve/reject.

## Local-only and approval guardrails

- `TERRACKIA_LOCAL_ONLY=true` is recognized as the product-level local-only
  switch; `AGENMOTOR_LOCAL_ONLY` remains a compatible legacy alias.
- Local-only mode forces the Assistant API bind to `127.0.0.1` and restricts
  tool execution through the central authorization ledger.
- Dangerous shell actions and external financial/publication actions remain
  blocked until their one-use human approval is granted. External agent funding
  is disabled; the orchestrator only selects in-process `local://` workers or
  self-assigns to the parent.

## Reuse audit (2026-12-03)

- [Tasklease](https://github.com/provos/tasklease) is Apache-2.0 and has useful
  leases/fencing patterns, but its documented service setup requires Cloudflare
  R2 access keys, bills requests, and assumes a paid Workers plan. It is not
  adopted under Terrackia's zero-spend constraint.
- [Qwen-Agent](https://github.com/QwenLM/Qwen-Agent) is Apache-2.0 and provides
  Qwen tool-calling/MCP patterns, but it is a Python agent framework. Importing
  it here would duplicate the existing TypeScript `UnifiedInferenceClient`
  and add another runtime. Keep it as a reference, not a new runtime.
- [Cloudflare Agents SDK](https://github.com/cloudflare/agents) is MIT and is
  the strongest future reuse candidate: its Lifecycle can be added to an
  existing SQLite-backed Durable Object without rewriting it as an Agent
  subclass, and it offers stable WebSockets, State, Scheduler, and MCP
  capabilities. Block 1 does not add it because the current relay already
  implements the required single-connector WebSocket path; reconsider it only
  if a later block needs durable jobs, sessions, or MCP orchestration.

## Test deployment guide (E6.3)

Exact steps to deploy the test Worker, connect Agenmotor, apply the Base44
changes by hand and run E-13/E-14 are in
[BASE44_RELAY_TEST_DEPLOY.md](BASE44_RELAY_TEST_DEPLOY.md). Every deployment
step there needs the creator's approval; none was executed.

Since E6.1/E6.2: Base44 stores only `TERRY_WORKER_URL` and the secret
`TERRY_BRIDGE_TOKEN`; a failed creation returns a canonical `blocked` or
`cancelled` status with `taskId: null`; and every approval route on the local
gateway requires a verified human identity (`TERRY_APPROVAL_IDENTITY`).

## Explicitly not done

No deployment, activation, real request, Base44 app import or deployment,
secret creation,
production publication, PR merge, financial capability, local PC operation,
SQLite application database operation, or stash operation.
