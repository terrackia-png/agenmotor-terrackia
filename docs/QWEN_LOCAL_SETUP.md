# Qwen local inference (Agenmotor)

Agenmotor uses the local Qwen model through the OpenAI-compatible llama.cpp server. The main agent, orchestrator and in-process workers share the same provider registry. The default registry disables cloud inference providers; it does not silently fall back to paid APIs.

## Windows PowerShell

Start llama.cpp in a separate terminal. With the winget package (`winget install ggml.llamacpp`) the binary is:

```powershell
$llama = "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\ggml.llamacpp_Microsoft.Winget.Source_8wekyb3d8bbwe\llama-server.exe"
& $llama `
  -m "C:\llama.cpp\models\Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf" `
  --host 127.0.0.1 --port 8080 --jinja -c 16384 -ngl 99
```

- `--jinja` is required: without it llama.cpp rejects the tool definitions the workers send.
- `--host 127.0.0.1`: never bind to `0.0.0.0`.
- `-ngl` is the number of layers offloaded to the GPU: `-ngl 99` offloads everything the GPU backend (e.g. Vulkan) can take; `-ngl 0` runs on CPU only (much slower). Lower it if the GPU runs out of memory.
- If you built llama.cpp yourself, the binary is usually `C:\llama.cpp\build\bin\llama-server.exe`.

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

`QWEN_MODEL` must exactly match the model ID returned by `/v1/models` (llama.cpp reports the full model path, e.g. `C:/llama.cpp/models/Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf`). If llama.cpp reports a different ID, set that exact value. Do not upload the GGUF model, API keys, `.env` files, or `node_modules` to GitHub.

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

## Worker settings

- `WORKER_TEMPERATURE` (optional, 0 to 1.2): fixed sampling temperature for worker inference. Unset = provider default. `0` gives the most repeatable tool calls; invalid values are ignored with a warning.
- `AUTONOMY_MODE` (`supervised` by default): `supervised` keeps a human approval in front of every task and every write. `autonomous` runs internal work on its own and only stops publication, money and system actions for a human; see `docs/QWEN_ROLES_AND_APPROVAL_BOUNDARY.md` §4.1 and §5.1 for the classes, quotas, kill switch and audit log.
- `LOCAL_LLM_FALLBACKS` (optional) [implementado]: up to 3 more LOCAL OpenAI-compatible servers, in order, as `url|model-id` separated by commas, e.g. `http://127.0.0.1:8081/v1|Qwen2.5-7B-Instruct-Q4_K_M.gguf`. Only 127.0.0.1 / localhost / ::1 are accepted, cost is always 0, and it only works in local-only mode. If the primary server is unreachable or times out the request moves to the next one; a health probe (`GET /v1/models` every 60 s, checking the configured model id) takes a down server out of rotation for 30 s and puts it back when it answers. Unset = a single local provider, as before.
- End-to-end check against the running server (no cloud, no spend):

```powershell
$env:QWEN_MODEL = "C:/llama.cpp/models/Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf"
$env:WORKER_TEMPERATURE = "0"
node scripts/e2e/qwen-slice.mjs                # supervised
node scripts/e2e/qwen-slice.mjs --autonomous   # autonomous
node scripts/e2e/qwen-slice.mjs --stub         # no model needed
```
