# Terrackia integration status and implementation sequence

Last reviewed against branch `integracion-zip-noviembre` source. This is a source inspection snapshot, not a runtime test report.

## Current wiring (source evidence)

- `src/agent/loop.ts` constructs `ProviderRegistry`, calls `configureQwenLocalOnly()`, then creates one `UnifiedInferenceClient`. Main think loop, orchestrator, compression and local workers use this shared local inference instance.
- `src/index.ts` still constructs legacy `createInferenceClient()` from Conway inference configuration and passes it to `runAgentLoop`. The loop's main think path currently uses its own `unifiedInference`, so this legacy object appears redundant for that path but remains passed into the loop and tool context boundaries. Do not remove until every call site/type contract is mapped.
- `src/index.ts` starts `startJarvisHttpServer()` (approval UI bridge). `src/assistant/gateway.ts` is a separate authenticated local assistant API with chat/transcribe/speech/vision/research routes, but the inspected startup does not instantiate it.
- The assistant gateway's chat prompt explicitly says it is conversational only and has no OS-action tools. Therefore it must not be presented as a full desktop operator yet.
- `ProviderRegistry.configureQwenLocalOnly()` disables non-local providers and empties tier fallback order. The loop sets Qwen local model ID and uses the same unified inference for worker/orchestrator. This is source-level evidence only; an actual local runtime test remains required.
- The local worker pool is in-process and the orchestrator uses it instead of paid Conway sandbox spawning. This does not yet equal a resilient, independently supervised desktop service.
- Existing Hotmart ingestion and Terry JARVIS-class docs are specifications; they do not prove production integrations.

## Integration blockers to resolve (ordered)

### 0. Baseline / branch hygiene
- Confirm branch head and PR #9 diff; retain all work on `integracion-zip-noviembre`.
- Run typecheck, unit tests, security tests and CI; preserve exact failing logs.
- Do not merge PR #9 while any required CI check is red or unavailable.

### 1. One inference composition root
- Create a single local inference factory/configuration used by the runtime, assistant gateway, main agent, orchestrator and worker pool.
- Ensure all roles call the same provider registry/model policy; no hidden Conway/OpenAI/Ollama fallback.
- Startup health check should verify llama.cpp `/health` and `/v1/models`, display selected model and fail closed (or enter clearly marked offline mode).
- Keep provider keys out of logs and task records.
- Acceptance: with local server stopped, all inference-dependent paths report local unavailable; no external request is attempted.

### 2. Terry assistant API is actually started
- Instantiate `AssistantGateway` exactly once in the supervised runtime using the shared inference factory and persistent DB.
- Use loopback binding by default; require a strong bearer token for any non-loopback bind.
- Keep Jarvis approval bridge separate until routes and token semantics are migrated and regression-tested.
- Add graceful close and readiness reporting.
- Acceptance: /health is reachable; protected chat works in Spanish; unauthorized requests fail; shutdown closes both servers; no OS tool executes from chat alone.

### 3. Task execution contract
- Define persisted task schema: goal, owner (Terry/worker), role, dependencies, input references, acceptance criteria, status, retry policy, timestamps, output artifact references, QA result, approval requirements and audit events.
- Terry creates DAG, schedules independent work, assigns narrow tools, observes worker results and resumes after restart.
- Every worker has a bounded context and explicit deliverable. Workers cannot self-approve or expand permissions.
- Acceptance: a multi-worker task survives process restart, has deterministic state transitions, and cannot run dependent task before prerequisite success.

### 4. Approvals and external actions
- Map every action to read-only, reversible local, or high-impact/external.
- Bind approval token to exact action hash, target, user, expiry and one-use nonce.
- Reject replay, altered payload, expired approval, and approval from wrong actor.
- Audit requested, approved, denied, executed, failed states.
- Acceptance: negative tests prove no publication/payment/refund/transfer or destructive action without matching approval.

### 5. Voice and avatar
- STT/TTS provider interface separate from Qwen; Spanish JARVIS-inspired voice, interruptible streaming and optional push-to-talk/wake word.
- Avatar is UI state/visualization only; it never indicates listening, task completion or system health unless backend events confirm it.
- Microphone and camera are permissioned and visibly indicated.

### 6. Desktop control and environment
- Add a dedicated allowlisted desktop tool adapter; workspace sandbox and command allowlists first.
- Background service with task queue, logs, watchdog, cancellation and restart recovery.
- Smart-home/camera/device adapters are opt-in and begin read-only. High-impact/physical actions need separate safety gates.
- Acceptance: each tool is scoped, logged and tested against path traversal, prompt injection, command injection and permission bypass.

### 7. Commercial factory
- Product lifecycle: research -> selection -> specification -> production -> independent QA -> approval -> publish-ready package -> authenticated sales events -> reconciliation -> fulfillment -> support.
- Hotmart inbound webhook only; verify HOTTOK, normalize event versions, deduplicate transactionally, append audit event and outbox.
- No fulfillment without confirmed purchase/product/entitlement; refund/chargeback revokes access according to policy.
- External publication, checkout activation, messages and refunds remain user-approved.
- Acceptance: replay, duplicate, forged, out-of-order and refund test fixtures produce safe idempotent outcomes.

## Release gates

- **Gate A — Local brain:** all inference roles use Qwen local; offline/fail-closed tests pass.
- **Gate B — Terry interface:** API + voice service lifecycle + avatar states connected to real events.
- **Gate C — Agent factory:** task DAG, workers, durable state, retries, QA and approval gates.
- **Gate D — Workstation:** scoped local tools, supervised service and security tests.
- **Gate E — Commercial:** verified sales ingestion, entitlement, fulfillment and support.
- **Gate F — Production:** documented backup/restore, monitoring, threat model, manual kill switch and approved deployment.

Do not label a gate complete until test evidence is committed and runtime behavior is observed. Keep local development and production deployment distinct; GitHub commits do not automatically synchronize the Windows working copy.
