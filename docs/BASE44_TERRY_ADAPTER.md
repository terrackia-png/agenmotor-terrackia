# Base44 TERRY task adapter (copy-only, not deployed)

This adapter is source code only. It has not been imported into or deployed from the Terrackia Base44 app.

## Files

- `base44/shared/terryTasks.ts`: canonical server-side handlers.
- `base44/shared/browser-sanitize.ts`: recursive browser-boundary sanitizer.
- `base44/shared/terryValidation.ts`: strict Worker URL and task ID validators.
- `base44/functions/agenmotorCreateTask/`: self-contained function bundle.
- `base44/functions/agenmotorGetTask/`: self-contained function bundle.
- `base44/functions/agenmotorListTasks/`: self-contained function bundle.

Each function folder includes local copies of its helper modules because Base44 packages functions independently. Keep those copies synchronized with `base44/shared/`.

## Function contract

All three Base44 functions accept POST requests from an authenticated Base44 user. They authenticate with `createClientFromRequest(request)` and `auth.me()`.

- `agenmotorCreateTask`: JSON `{ goalId, title, agentRole?, metadata? }`; calls Worker `POST /v1/tasks`; preserves HTTP 202 and `awaiting_approval`.
- `agenmotorGetTask`: JSON `{ taskId }`; validates the task ID and calls Worker `GET /v1/tasks/:id`.
- `agenmotorListTasks`: calls Worker `GET /v1/tasks`.

No approve, reject, wallet, payment, transfer, finance, or publish route is implemented in this adapter.

## Required Base44 server secrets

Configure only on the server/function side, never in browser code:

- `TERRY_WORKER_URL`: HTTPS Cloudflare Worker origin under `*.workers.dev`, no path, query, fragment, credentials or explicit port.
- `TERRY_BRIDGE_TOKEN`: Bearer token matching the Worker bridge secret.

Do not configure or copy `TERRY_SECURE_TOKEN`, `TERRY_AGENT_CONNECTOR_TOKEN`, or `ASSISTANT_API_TOKEN` into browser code. Those remain on their respective trusted server components.

## Browser response boundary

Every successful Worker JSON response is parsed server-side and passed through `sanitizeForBrowser` before the Base44 function returns it. The sanitizer recursively removes credential-bearing keys from nested objects and arrays, extracts one-time `approvalToken` values before removing their keys, and redacts those values plus configured secret values from arbitrary nested strings. Error responses use fixed, non-secret error codes.

The Worker-to-Agenmotor connector is server-to-server. Its response may contain the one-time approval capability required by the internal API contract; that capability must never be forwarded directly to a browser. The Base44 adapter is the browser boundary and strips it before returning the response.

## Validation and test status

The isolated Vitest suite covers the sanitizer, validators, temporary-SQLite approval hold, relay route blocks, connector task forwarding, disconnect/reconnect and bounded timeout behavior.

The Base44 SDK handlers themselves have not been executed in a Base44 runtime. This documentation does not claim a deployed integration. No Base44 app, production Worker, domain, paid service, or production secret was changed.
