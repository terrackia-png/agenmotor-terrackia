# Open-source architecture evaluation

Date: 2026-11-17
Branch: `feat/free-ai-provider-pool`
Decision principle: zero-spend first, reuse existing TypeScript runtime, avoid duplicate databases and background services, and do not claim shared hardware unless a real multi-node inference test passes.

## Executive decision

Do not install the entire suggested stack. It would duplicate capabilities, add several daemons and consume RAM/CPU on the current Windows machine. Adopt only components that add a distinct capability and can be tested independently.

| Layer | Candidate | Decision | Reason |
|---|---|---|---|
| Agent trace memory | `huggingface/funes` | Research only; Windows compatibility gate first | Apache-2.0 Rust/Lance tool indexes sessions from Claude Code, Codex, pi and Hermes; other agents can integrate through its JSONL turns format. The published prebuilt binaries currently list Linux x86_64/ARM64 and macOS Apple Silicon, not Windows. Agenmotor integration and Windows build are unverified. Local embeddings/reranking also add downloads and resource use. |
| Structured shared memory | Existing Agenmotor Supabase adapter | Keep | Already has project-scoped records, full-text search, expiry, confidence and secret/personal-data filtering. SQLite remains local source of truth. |
| Graph memory | `topoteretes/cognee` | Defer | Useful for entity/relationship graphs and can run local extraction/embeddings, but introduces Python/model downloads and its Postgres graph backend is documented as demo. Revisit only when graph queries are a concrete requirement. |
| Mem0 / Letta | `mem0ai/mem0`, `letta-ai/letta` | Do not add now | Additional memory orchestration overlaps existing SQLite + shared store. Mem0 defaults to OpenAI LLM and embeddings unless explicitly overridden. |
| AI router | Existing Agenmotor TypeScript router | Keep for now | Already has allowlisted providers, context-aware routing, failover and no-spend restrictions. |
| LiteLLM | `BerriAI/litellm` | Do not deploy yet | Mature routing/fallbacks, but adds a Python proxy and deployment/DB/Redis operational surface. Useful only if a separate OpenAI-compatible endpoint is needed by multiple applications. |
| Portkey Gateway | `Portkey-AI/gateway` | Benchmark alternative only | Lightweight local Node gateway and retries/fallbacks, but its README marks Gateway 2.0 as pre-release. Duplicates current router today. |
| DB connection pooling | Supabase Supavisor / Neon PgBouncer | Use provider-managed endpoint | Supavisor and PgBouncer pool PostgreSQL connections; they do not pool databases or vector indexes. Supabase transaction mode is already exposed by hosted Supavisor; Neon provides pooled connection strings with `-pooler`. No separate pooler process needed for the first project. |
| Vector DB | LanceDB | Prefer as Funes' embedded store only | Disk-oriented local dataset is a good fit for trace memory; do not add a second standalone vector service until vector retrieval is needed by Agenmotor. |
| Vector DB | Qdrant | Defer | Adds a separate server and persistent storage. Qdrant needs a POSIX block filesystem; not a fit for arbitrary object storage. |
| GPU/RAM multi-device | `Nehanth/pooled` | Highest-priority isolated proof of concept | Actual browser P2P layer/model sharding via WebGPU + WebRTC. Not yet an Agenmotor backend. Requires at least two compatible devices with WebGPU; peer trust, browser lifecycle, network latency and Windows support must be tested. |
| Distributed inference | `exo-explore/exo` | Defer | Real cluster inference, but current README says macOS uses GPU and Linux currently CPU-only. Not the best fit for the current Windows PC; revisit with suitable nodes. |
| CPU offload | `NEO-MLSys25/NEO` | Defer | Research system for CPU/GPU offload and online batching; build requires PyTorch, CUDA/NVCC and custom C++/ISPC toolchain. Not a free remote GPU pool and not a drop-in llama.cpp setting. |
| GPU memory sharing | `antgroup/glake` | Reject | Archived since 2025-10-20; targets connected NVIDIA systems, not unrelated free cloud GPUs. |
| Hosted GPU burst | HF ZeroGPU / Kaggle / Colab | Experimental only | Quotas and sessions are limited/ephemeral; not persistent OpenAI-compatible inference endpoints. No promise of H200/RTX Pro GPU per call or 2x T4. |

## Important corrections to the supplied research

1. Hugging Face Datasets storage is not unlimited. Funes can store a local Lance dataset and can publish/bind a dataset, but Hub quotas, private storage, bandwidth and account limits still apply. Its published binaries currently do not list Windows, and its built-in integrations target Claude Code, Codex, pi and Hermes; Agenmotor support would need a tested integration.
2. ZeroGPU free quota is currently 5 GPU minutes per day for a Free account, not an always-on GPU pool. It is a queue-based allocation with daily quota.
3. Supavisor's ability to proxy very large numbers of client connections describes a deployed cluster; it does not mean every free Supabase database includes unlimited compute or unlimited database connections.
4. Neon pooled connections use PgBouncer in transaction mode; the `-pooler` host is a connection endpoint, not a separate database or extra RAM.
5. Pooled combines resources only from devices that actually join a room and run their assigned layers. It does not magically borrow idle GPUs from the public internet or from Kaggle/Hugging Face. It is not yet wired into Agenmotor's OpenAI-compatible inference interface.
6. Exo and NEO distribute or offload model execution; neither creates free GPU capacity. Both require compatible compute nodes and deployment work.

## Proposed layered architecture

```text
JARVIS / Terrackia / Qwen constructor / TERRY advisor
                         |
                  Agenmotor runtime
                         |
       +-----------------+------------------+
       |                 |                  |
  Inference router  Memory facade      Worker scheduler
       |                 |                  |
 Gemini / Groq /    SQLite local       In-process workers
 Cloudflare / Qwen  + optional remote  (no paid sandboxes)
       |             Supabase FTS
       |                 |
       |            Funes trace index
       |            (optional local Lance)
       |
       +---- optional Pooled bridge (experimental)
             WebGPU/WebRTC room with trusted peers

Database connection management:
Supabase managed Supavisor / Neon managed PgBouncer endpoint.
No separate pooler container in phase 1.
```

## Safe implementation order

### Phase A — verify current work
- Resolve GitHub Actions runner failure before merging the inference/memory branch.
- Run typecheck, unit tests and security tests locally or in a functioning CI runner.
- Keep PR #19 as draft until checks and provider smoke tests pass.

### Phase B — memory durability
- Keep SQLite as the local source of truth.
- Keep Supabase remote memory opt-in and project-scoped.
- Pilot Funes against synthetic/test traces only; measure incremental indexing time, disk use, RAM peak, retrieval quality and export/import.
- Never store secrets, wallet material, personal data, raw health records or unredacted private conversations in a shared/public dataset.
- Add a formal export/restore test before making it a durable cross-agent memory dependency.

### Phase C — actual distributed GPU proof
- Test Pooled separately with two devices that the user owns or explicitly trusts.
- Start with a small public model and synthetic prompts; do not pass private Terrackia source, secrets or personal data.
- Measure both devices' GPU/RAM use, network latency, tokens/sec, disconnect recovery and data isolation.
- Only if successful, design a narrow OpenAI-compatible bridge. Do not replace Qwen constructor or change TERRY's advisor role.
- If only one compatible device is available, this layer remains unavailable; use the remote API pool instead.

### Phase D — database scale
- Continue Supabase/Postgres full-text search while the dataset is small.
- Use the existing managed transaction pooler endpoint if short-lived concurrent connections become a measured issue.
- Add pgvector only after an embedding model with a verified zero-cost local path is selected and tested.
- Add Qdrant or a graph database only when workload measurements show the single Postgres store is insufficient.

## Acceptance criteria

- No recurring charge, payment method, upgrade, cloud GPU job or external publication is created by automation.
- Every external provider/database remains opt-in and secrets stay in local environment/secret storage.
- The inference router fails closed when no allowlisted provider is usable.
- Memory can be exported, restored, scoped by project and audited.
- GPU pooling is only marked operational after a two-device end-to-end test; documentation must distinguish experiment from production.
