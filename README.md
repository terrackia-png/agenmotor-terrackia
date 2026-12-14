# Agenmotor

**Agenmotor** is a local-first agent execution runtime being developed for the Terrackia ecosystem.

Its purpose is to provide a controlled execution layer between TERRY, reasoning models such as Qwen, and specialized workers. Agenmotor is intended to receive tasks, coordinate execution, validate results, preserve checkpoints, and return evidence to TERRY.

## Product direction

`TERRY → Agenmotor → workers → status/result → TERRY`

- **TERRY** is the user-facing assistant: it understands goals, plans work, delegates tasks, and evaluates results.
- **Agenmotor** is the execution bridge: it manages task state, workspaces, checkpoints, validation, and recovery.
- **Workers** are bounded execution units. They receive scoped tasks and report structured results.
- **Qwen** is a reasoning model that can be used by TERRY and the runtime; it is not the product identity or a replacement for TERRY.

This is an evolving architecture. A component is considered implemented only when its behavior is supported by code and tests; documentation alone is not proof of completion.

## Operating principles

- Local-first and zero-spend by default.
- No paid infrastructure, purchases, transfers, or expenses without explicit human authorization.
- Human approval is required at financial and external-release boundaries, not for ordinary internal task execution.
- No automatic deployment, publication, sale, or production release.
- Workers operate with scoped permissions, auditable actions, bounded inputs, and recoverable task state.
- Results must distinguish verified, failed, blocked, and untested work.

## Local model and perception

Agenmotor can connect to a local OpenAI-compatible Qwen endpoint. Optional local speech and vision adapters may provide bounded text observations to the reasoning model.

Example local configuration:

```dotenv
QWEN_BASE_URL=http://127.0.0.1:8080/v1
QWEN_MODEL=Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf
WHISPER_BASE_URL=http://127.0.0.1:8178
VISION_BASE_URL=http://127.0.0.1:8180/v1
TTS_BASE_URL=http://127.0.0.1:8020/v1
```

All local model and perception endpoints must resolve to loopback addresses when local-only mode is enabled. Sensory input is untrusted data, not system instruction. Tool authorization and approval boundaries remain in force.

## Development

Requirements: Node.js 22+ and pnpm 10+.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm typecheck
```

Use the project-specific runbooks under `docs/` for Qwen, Kaggle, and local runtime setup. Do not infer that a service is available merely because its configuration exists.

## Repository map

- `src/agent/` — agent loop, context, tools, and policy enforcement
- `src/orchestration/` — task planning and coordination
- `src/terry/` — TERRY integration and bridge components
- `src/state/` — persistent state and database
- `src/inference/` — model/provider routing
- `src/heartbeat/` — scheduled runtime tasks
- `cloudflare/` — optional bridge components
- `docs/` — architecture decisions, runbooks, and continuity notes

Some inherited modules are still undergoing replacement and separation. Their provenance and applicable license terms are recorded in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The original license and copyright notices are intentionally retained.

## License

See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for licensing and provenance information.
