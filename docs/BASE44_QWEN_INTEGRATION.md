# Base44 ↔ Qwen ↔ Agenmotor integration status

## Source-of-truth boundary

- The Terrackia application UI and its Base44 entities/functions remain in the Base44 app.
- Agenmotor runtime code remains in this repository.
- The existing GitHub repository is not a mirror of the Base44 app. Do not overwrite its root with an app export.
- Native Base44 ↔ GitHub connection is unavailable in the current workspace plan (Base44 returned HTTP 402 for the GitHub integration). No automatic source sync is active.

## Constructor and roles

- Qwen3-Coder running locally at `http://127.0.0.1:8080` is the only code constructor.
- TERRY is an advisor, not a constructor.
- JARVIS coordinates work and approvals.
- Base44 hosts the application, state, and approval interface; it must not silently substitute another model as constructor.

## Base44 Builder changes (preview, not published)

- The Builder page now calls the local Qwen OpenAI-compatible API.
- Qwen first selects relevant files, then receives a bounded code context and proposes exact edits.
- Proposed edits are shown as before/after text and require an explicit admin approval click.
- The Base44 `qwenBuilder` function enforces path allowlists, protects its own code and critical guardrail/payment/runtime files, creates a checkpoint before changes, applies exact edits, and runs `npm run build`.
- A successful build creates a second checkpoint. The function does not publish the app.
- The former `builderAgent` path that invoked Claude Sonnet 5 is disabled with HTTP 410.
- Frontend build passed in Base44. The local browser-to-Qwen connection still requires a real test from the user's PC; the llama.cpp server must be running and permit the app origin through CORS/local-network policy.

## Agenmotor runtime status

- The Base44 Agenmotor status endpoint currently reports `runtime_active=false` and `runtime_verified=false`.
- The current heartbeat is self-reported communication only. It does not prove the runtime is executing jobs.
- Do not mark the runtime connected or operational until a real authenticated task round-trip is demonstrated.
- No payment, transfer, withdrawal, top-up, publication, or external action is authorized by this integration.

## Sync and release

- Base44 remains the canonical home for the migrated Terrackia app until a complete source export/sync route is available.
- This document records the interface contract only; it is not a full Base44 source mirror.
- Keep PR #19 draft and do not merge while CI is failing without logs and runtime/provider smoke tests are absent.
