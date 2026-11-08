# Qwen local inference (Agenmotor)

Agenmotor uses the local Qwen model through the OpenAI-compatible llama.cpp server. The main agent, orchestrator and in-process workers share the same provider registry. The default registry disables cloud inference providers; it does not silently fall back to paid APIs.

## Windows PowerShell

Start llama.cpp in a separate terminal:

```powershell
& "C:\llama.cpp\build\bin\llama-server.exe" `
  -m "C:\llama.cpp\models\Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf" `
  --host 127.0.0.1 --port 8080 -c 8192 -ngl 0
```

Verify the server before starting Agenmotor:

```powershell
Invoke-RestMethod http://127.0.0.1:8080/health
Invoke-RestMethod http://127.0.0.1:8080/v1/models
```

To start Agenmotor with one command after cloning/updating the repository, run this from the project root:

```powershell
.\scripts\run-local.ps1
```

The script verifies llama.cpp, reads the exact model ID from `/v1/models`, builds Agenmotor, and starts the local-only runtime. It does not start or download the model server; keep llama.cpp running in its own terminal.

For manual startup, use `corepack pnpm run build` and then `node .\dist\index.js --run-local`.

`QWEN_MODEL` must exactly match the model ID returned by `/v1/models`. If llama.cpp reports a different ID, set that exact value. Do not upload the GGUF model, API keys, `.env` files, or `node_modules` to GitHub.

## Safety boundaries

- Use `--run-local` to opt into local-only mode. Plain `--run` retains the existing standard startup behavior.

- Cloud inference providers are disabled in the default provider registry.
- All three inference tiers route only to the local llama.cpp provider; no cloud fallback is configured.
- Conway registration, remote heartbeat, and remote-sandbox state versioning are skipped in local-only mode.
- Local workers run in-process and use the same Qwen inference client.
- Automatic remote sandbox spawning and automatic credit top-ups are disabled in this integration.
- Automatic agent funding and credit recall are blocked.
- Tool permissions and human approval checks remain in the existing execution path; inference does not grant additional tool permissions.
- The llama.cpp endpoint is local to the machine running Agenmotor. A Colab runtime cannot reach a Windows `127.0.0.1` endpoint.


## Phase 1 execution hold

In `--run-local` mode, JARVIS task creation, listing, approval, and rejection are
available without starting workers. Approved tasks stay in `pending` and the
orchestrator records `workers_disabled` until Phase 2 is explicitly enabled.

Do not set `AGENMOTOR_WORKERS_ENABLED=1` during Phase 1. After the JARVIS task
and approval flow has been verified end to end, Phase 2 can be enabled explicitly
with `AGENMOTOR_WORKERS_ENABLED=1`. The standard non-local runtime behavior is
unchanged.
