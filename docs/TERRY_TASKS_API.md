# TERRY Tasks API contract

For the persistent SQLite location, runtime-host differences, and test database isolation, see [Runtime SQLite location and environment](RUNTIME_DATABASE_LOCATION.md).

This document describes the HTTP contract implemented by `AssistantGateway` and
`TerryBridge`. It is a local integration contract, not a claim that a public
Base44 endpoint is deployed.

## Runtime and authentication

- Default listener: `127.0.0.1:8090`; tests use an ephemeral port.
- When a gateway token is configured, every `/v1/tasks` request requires
  `Authorization: Bearer <ASSISTANT_API_TOKEN>` (or the configured gateway
  token). If no token is configured, the gateway accepts requests only when
  bound to loopback; non-loopback listeners require a token.
- All task list/detail/create/approve/reject routes require a configured
  `TERRY_SECURE_TOKEN` (legacy fallback: `JARVIS_SECURE_TOKEN`) and an
  initialized `TerryBridge` in the Agenmotor process.
- Browser origins are restricted by `ASSISTANT_ALLOWED_ORIGINS`; defaults are
  local development origins only.
- Do not expose this listener publicly as-is. A remote Base44 deployment needs
  an authenticated, TLS-protected bridge/proxy and an explicit origin policy.

## Endpoints

### `POST /v1/tasks`

Request:

```json
{
  "goalId": "existing-goal-id",
  "title": "Task title",
  "agentRole": "analyst",
  "metadata": {
    "description": "Optional task description",
    "stage": "optional-domain-stage",
    "evidence": "optional-domain-evidence"
  }
}
```

- `goalId` must refer to an existing goal.
- `title` is required, non-empty, and at most 300 characters.
- `agentRole` is optional and truncated to 80 characters.
- The task is persisted in `awaiting_approval`; it is not runnable yet.
- Success: HTTP `202`, with `taskId`, `status`, `message`, and a
  one-time `approvalToken`.
- Failure: the task was not created. The body is
  `{"error": "<code>", "taskId": null, "status": "blocked" | "cancelled"}`
  (E6.1). `cancelled`: the request was refused (invalid input, unknown goal,
  duplicate, semantic rule). `blocked`: something outside the request is
  missing (`TERRY_NOT_CONFIGURED`, credential, storage error). A local
  `rejected` status does not exist.

The approval token is a 32-byte random bearer capability, returned only at
creation, stored as a SHA-256 hash, expires after 15 minutes by default, and
can be consumed once for that task. Treat it as a secret. The API currently
relies on the trusted caller/UI to ensure a person actually reviews and
initiates approval; the token itself does not prove a separate human identity.
That is why every approval route also requires a verified human identity
(see "Human identity on approval routes").

### `POST /v1/tasks/:id/approve`

Request: `{"approvalToken":"<64 hex characters>"}`

- Requires a task in `awaiting_approval`.
- Atomically consumes the matching, unexpired, unused token and changes the
  task to `pending`.
- Inserts a durable wake event and signals the running Agenmotor process.
- Success: HTTP `200`, response status `accepted`.

### `POST /v1/tasks/:id/reject`

Request: `{"approvalToken":"<64 hex characters>"}`

- Requires a task in `awaiting_approval`.
- Consumes the matching one-time token and changes the task to `cancelled`.
- Success: HTTP `200`, response status `cancelled` (the same canonical status
  stored in SQLite; before E6.1 it said `rejected`).

### Human identity on approval routes (E6.2, risk R11)

Approve, reject, approval-token reissue, tool approvals and autonomy
pause/resume need the approval scope **and** a verified human identity.
Without a valid identity nothing is approved: the request fails and the task
stays in `awaiting_approval`. The approver is recorded in the wake event
(`approver`) and in the pause audit trail.

`TERRY_APPROVAL_IDENTITY` selects the verifier:

| Mode | Identity accepted | Status |
|---|---|---|
| `local-console` (default) | Gateway bound to loopback, TCP peer on loopback, and no `Forwarded`, `X-Forwarded-For`, `X-Real-IP`, `CF-Connecting-IP` or `X-Terry-Relay` header. The person is at the creator's PC. | implementado |
| `cloudflare-access` | `Cf-Access-Jwt-Assertion` with a valid signature, `iss` = `TERRY_ACCESS_TEAM_DOMAIN`, `aud` containing `TERRY_ACCESS_AUD`, valid `exp`/`nbf`, `type` = `app`, and `email` in `TERRY_APPROVER_EMAILS`. | Design and claim checks implemented; the signature verifier (planned: `jose`) is not installed, so this mode refuses every approval today. |
| anything else | nobody | fails closed |

Errors: `403 HUMAN_IDENTITY_REQUIRED`, `403 HUMAN_IDENTITY_INVALID`,
`403 HUMAN_IDENTITY_NOT_AUTHORIZED`, `503 HUMAN_IDENTITY_VERIFIER_UNAVAILABLE`.
The relay connector marks every forwarded request with `X-Terry-Relay: 1`, so a
relayed request can never count as the local console.

### `GET /v1/tasks` and `GET /v1/tasks/:id`

Return persisted task metadata, lifecycle status, timestamps, assignment and
parsed `result`. The list is limited to the latest 100 tasks. A missing task
returns HTTP `404`.

## Lifecycle status values

The database/API currently exposes the full task-graph enum, not only the five
headline states:

| Status | Meaning |
| --- | --- |
| `awaiting_approval` | Waiting for task approval or a worker tool approval |
| `pending` | Approved and eligible for scheduling |
| `assigned` | Scheduler assigned a worker; execution has not claimed it yet |
| `running` | Worker atomically claimed the task and began execution |
| `blocked` | Waiting for dependencies |
| `completed` | Worker result was persisted |
| `failed` | Execution failed and no retry remains |
| `cancelled` | Task was rejected/cancelled |

Retries may move a task from `running` back to `pending` or `blocked`.
The worker stores a structured result:
`{success, output, artifacts, costCents, duration}`.
A failed attempt can also persist a failure result while the task is retried.

## Execution and safety boundary

- The orchestrator assigns ready tasks and starts in-process local workers.
- The worker claims `assigned -> running` with a conditional SQLite update.
- Task approval/rejection and worker-tool approval/rejection write durable wake
  events and signal the runtime wake callback. Worker completion/failure and
  approval pauses do the same, so Agenmotor can advance the task graph.
- Worker tools are limited to local workspace operations, read-only inspection,
  and guarded shell execution. Workspace writes are path-confined; shell
  commands outside the safe allowlist require one-use tool approval.
- Financial/external-effect tool names remain behind the central
  `requiresHumanApproval` / one-use approval ledger. This PR does not modify
  financial policy, wallets, payment integrations, or transfer code.
- This task-worker E2E uses an in-memory SQLite database and mocked inference;
  it does not validate Qwen remote connectivity or production persistence.

## Remaining integration requirements

Before a hosted Base44 app can call this API, provide a secure network path to
Agenmotor (TLS, authentication/secret handling, origin allowlist, and service
availability). Do not put the one-time task approval token or the gateway
bearer token in browser-visible logs or ordinary task content.

## Client status contract

The UI must preserve the distinction between `pending`, `awaiting_approval`, `running`, `completed`, and `failed`. In particular, `awaiting_approval` is a durable, non-runnable state: no worker execution or external side effect may begin until the one-use approval route succeeds. After approval, the task can return to the runnable queue; `completed` and `failed` are terminal outcomes.
