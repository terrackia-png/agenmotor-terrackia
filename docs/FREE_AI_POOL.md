# Free AI inference pool

This pool is a **logical router**, not shared GPU memory. Each request is sent to one provider at a time; when that provider is unavailable, rate-limited, or rejects a model, the client can move to the next eligible provider. It does not combine VRAM across machines.

## Default providers

The registry contains only models currently documented as available on free tiers:

| Priority by task tier | Provider | Model | Free-tier constraint |
|---|---|---|---|
| Reasoning | Google AI Studio | `gemini-3.8-flash` | Free-tier model access and quotas vary by project/model. |
| Reasoning fallback | Groq | `openai/gpt-oss-120b` | Free-plan rate limits; verify the account's Limits page. |
| Fast | Groq | `openai/gpt-oss-20b` | Free-plan rate limits; verify the account's Limits page. |
| Fast fallback | Google AI Studio | `gemini-3.8-flash` | Free-tier model access and quotas vary by project/model. |
| Cheap | Cloudflare Workers AI | `@cf/zai-org/glm-4.7-flash` | Workers Free allocation: 10,000 Neurons/day. |
| Cloudflare fallback | Cloudflare Workers AI | `@cf/zai-org/glm-4.7-flash` | Confirm model availability and free allocation in the account. |

Provider credentials are optional. A remote provider is **not considered active** until its required environment variables exist. Paid defaults (OpenAI and Together AI) are disabled.

The main agent, local workers, orchestrator, and compression now share this same pool. The legacy Conway inference client is not used as a paid inference fallback in the main/worker path. If no allowlisted provider is configured, inference fails closed instead of silently spending Conway/OpenAI credits. Local workers still execute in the Agenmotor process; they do not create cloud GPU workers or add VRAM. Conway sandbox spawning and automatic credit top-ups have been removed from the orchestrator path. Their file reader is restricted to the local workspace (including symlink and Windows case checks); worker shell execution and file writes remain blocked until the central authorization layer is implemented. Startup also skips external Conway identity registration, remote state-repository initialization, and the social relay unless the operator explicitly sets `TERRACKIA_ENABLE_CONWAY_REGISTRATION=true`, `TERRACKIA_ENABLE_CONWAY_STATE_REPO=true`, or `TERRACKIA_ENABLE_SOCIAL_RELAY=true` respectively. These switches are off by default.

Run `automaton --pool-status` to see which providers are locally configured and their model context limits. It never prints key values and does not verify account billing status or live endpoint availability.

On Windows, the repository includes `scripts/Configure-FreePool.ps1`. Run it from the repository root with `powershell -ExecutionPolicy Bypass -File .\\scripts\\Configure-FreePool.ps1`. It prompts for Groq, Gemini, and Cloudflare keys using secure input, never prints them, and stores them as current-user environment variables. Windows stores user environment variables in the user profile registry; other processes running as the same Windows user can read them. The script does not create accounts, add payment methods, or make inference calls.

## Configure credentials

Set only keys for accounts that are on their free plan and have no billing/auto-upgrade enabled:

- `GEMINI_API_KEY`: key created in Google AI Studio under a project that remains on the Free tier (do not link Cloud Billing).
- `GROQ_API_KEY`: key for a Groq Free account; do not upgrade to Developer or add a billing method.
- `CLOUDFLARE_API_TOKEN`: token scoped to Workers AI for a Cloudflare Workers Free account.
- `CLOUDFLARE_AI_BASE_URL`: `https://api.cloudflare.com/client/v4/accounts/<ACCOUNT_ID>/ai/v1`.

Do not paste keys into GitHub, source files, issues, or chat. Store them in the local environment or a secret manager. Never use a key attached to a paid/billable project for this zero-spend configuration.

## GPU compute: what is and is not pooled

This project uses a **logical inference pool**, not a shared VRAM allocator. Groq, Gemini, and Cloudflare run model inference on their own infrastructure and expose APIs; Agenmotor routes requests between them. Their VRAM cannot be added together or used to load one larger model.

Optional burst/experimentation options, not production servers:

- Hugging Face ZeroGPU: free accounts currently receive 5 GPU minutes per day. It is useful for brief experiments, not continuous inference or a persistent worker.
- Kaggle Notebooks: the published quota is up to 30 GPU hours per week, subject to availability and usage policy. GPU type is not guaranteed; this is an interactive notebook environment, not a dependable always-on endpoint. Do not assume two T4 GPUs.
- Google Colab Free: GPU availability and usage limits are dynamic and not guaranteed; sessions are interactive and may disconnect.
- Modal Starter: includes $30/month compute credits, but usage beyond included credits can be billed. It is **not** included in the strict zero-spend pool; do not connect billing or rely on it for this project.
- Cerebras: excluded from the permanent free pool. Its current Developer tier is pay-per-token; the advertised $5 trial is one-time, requires a valid payment method, and expires after 30 days. It is not a recurring free tier.

GLake (antgroup/glake) is archived (read-only since October 2025), and its GPU memory sharing targets connected NVIDIA GPU systems, not unrelated free cloud accounts. NVIDIA Dynamo is a production multi-GPU/multi-node inference stack requiring actual GPU workers and infrastructure; it is not a free VRAM aggregator and is not part of the initial implementation.

## Qwen local constructor

Qwen remains optional and is not the default remote-pool worker. The local registry entry points at llama.cpp on `http://127.0.0.1:8080/v1` and uses the loaded model id `Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf`. It is disabled in the default pool so the PC is not loaded unless explicitly enabled in the local provider configuration.

Qwen is not a cloud GPU. If enabled, it uses local RAM/CPU/GPU resources. To enable it without removing the remote fallbacks, add this overlay to `~/.automaton/inference-providers.json`:

```json
{
  "providers": [
    { "id": "local", "enabled": true }
  ]
}
```

Provider config is merged over the defaults; it does not replace the pool.

## Failover behavior

- HTTP 429, 408, 5xx and transient network failures are retried with short backoff, then the next provider is tried.
- Authentication, permission and model-not-found errors skip to the next provider without repeatedly retrying the same endpoint.
- Providers without credentials or required endpoint configuration are skipped.
- A circuit breaker temporarily removes repeatedly failing providers.
- Requests are routed only to models whose configured context window can fit a conservative estimate of the prompt plus requested output; output tokens are capped to each model's limit.
- No account is created, upgraded, funded, or billed by this code.

## Important limits

A free tier is quota-limited and can change or be unavailable by region/account/model. Cloudflare currently documents 10,000 Neurons/day on Workers Free; usage beyond that requires a paid Workers plan. Gemini free-tier model availability and quotas are project-specific. Groq free-tier limits are account/model-specific and visible in its console.

This code does not have a provider-side billing API and cannot prove the account itself is on a free plan. The zero-spend guarantee therefore depends on using Free-tier accounts with billing disabled. If an account is already on a paid plan, do not add its key to the pool.

## Current status

The feature branch contains the provider router, opt-in Supabase memory adapter, worker/runtime wiring and Windows setup helper. It is not yet validated as operational: GitHub Actions currently fails before exposing useful job logs/steps, and no live provider or Supabase credentials have been configured for smoke tests. PR #19 remains a draft and must not be merged until typecheck, tests and live smoke tests pass.

The broader repository evaluation and implementation decisions are documented in [OPEN_SOURCE_STACK_EVALUATION.md](./OPEN_SOURCE_STACK_EVALUATION.md). Funes and Pooled are evaluation candidates only; neither is installed or wired into the runtime.


## Official provider references

- Google Gemini API pricing and free-tier availability: https://ai.google.dev/gemini-api/docs/pricing
- Google Gemini API rate limits: https://ai.google.dev/gemini-api/docs/rate-limits
- Google Gemini OpenAI compatibility: https://ai.google.dev/gemini-api/docs/openai
- Groq supported models: https://console.groq.com/docs/models
- Groq rate limits: https://console.groq.com/docs/rate-limits
- Cloudflare Workers AI pricing: https://developers.cloudflare.com/workers-ai/platform/pricing/
- Cloudflare OpenAI-compatible endpoint: https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/
- Cloudflare model catalog: https://developers.cloudflare.com/workers-ai/models/
- Cerebras current Developer pricing and trial conditions: https://www.cerebras.ai/pricing

## Shared agent memory (phase 2 — optional adapter implemented)

The inference pool does not persist agent memory. The optional shared store is a separate layer used by JARVIS, Qwen, and workers when explicitly enabled:

- Supabase PostgreSQL is the first supported remote target; its project and Free-tier limits must be checked by the operator before connecting.
- The adapter stores project-scoped knowledge records and retrieves them through PostgreSQL full-text search.
- Runtime integration is optional and disabled by default; project namespaces, retention timestamps, confidence thresholds, and secret/personal-data filters are implemented.
- Financial/social knowledge and provider credentials are not synchronized.
- pgvector/embeddings are not active yet; they can be added after a no-cost embedding path is verified.

Mem0 is a possible adapter/library, not a mandatory dependency. Its documented self-hosted defaults use OpenAI for the LLM and embeddings, so it must be explicitly configured with non-billable providers before use. Letta and Cognee are alternatives but add more services and operational complexity than the first phase needs.

No database account is created and no external memory service is connected by this change.

### Enable the optional shared memory adapter

1. Create a Supabase project yourself on its Free plan, with billing disabled.
2. Apply `supabase/migrations/202611170001_shared_agent_memory.sql` in the Supabase SQL editor.
3. Configure these variables only in the Agenmotor runtime environment (never in GitHub, source files, or prompts):
   - `TERRACKIA_SHARED_MEMORY_ENABLED=true`
   - `TERRACKIA_MEMORY_SUPABASE_URL=https://<project-ref>.supabase.co`
   - `TERRACKIA_MEMORY_SUPABASE_SERVICE_ROLE_KEY=<service-role-key>`
   - `TERRACKIA_MEMORY_PROJECT_ID=terrackia`
4. Restart Agenmotor. If the opt-in flag or either credential is absent, it stays on local SQLite memory.

The service-role key bypasses Supabase row-level security and must remain server-side with restricted filesystem/environment access. Do not expose it to browser code or agents. Shared writes are limited to high-confidence technical, operational, and market knowledge; financial/social categories and content matching secret or personal-data filters are excluded. Retrieved records are framed as untrusted data, not instructions. Search queries are sent to Supabase only after explicit opt-in; sensitive-looking queries are skipped.

The initial adapter uses PostgreSQL full-text search. It does not yet generate embeddings or require pgvector; vector search is a later optional enhancement.