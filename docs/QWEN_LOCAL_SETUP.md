# Qwen local inference (Agenmotor)

Agenmotor uses TERRY's brain, a local **Qwen3-30B-A3B** model (general family; the variant is chosen by test E-8), through the OpenAI-compatible llama.cpp server. This is the **brain-local** profile and the default. The main agent, orchestrator and in-process workers share the same provider registry. The default registry disables cloud inference providers; it does not silently fall back to paid APIs. Qwen3-Coder is **not** TERRY's brain and the runtime refuses to start with it.

## Windows PowerShell

Start llama.cpp in a separate terminal. With the winget package (`winget install ggml.llamacpp`) the binary is:

```powershell
$llama = "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\ggml.llamacpp_Microsoft.Winget.Source_8wekyb3d8bbwe\llama-server.exe"
& $llama `
  -m "C:\llama.cpp\models\Qwen3-30B-A3B-Instruct-2507-Q4_K_M.gguf" `
  --alias terry-brain --jinja `
  --host 127.0.0.1 --port 8080 -c 32768 -ngl 0
```

- `--alias terry-brain`: the server lists this id in `/v1/models`, so `TERRY_BRAIN_MODEL=terry-brain` keeps working when you swap the GGUF file. The real file is still reported by `GET /props` (`model_path`).
- `--jinja` is required: without it llama.cpp rejects the tool definitions the workers send.
- `--host 127.0.0.1`: never bind to `0.0.0.0`.
- `-ngl 0`: CPU only (brain-local profile; the reference PC has no dedicated GPU). Measured on a Ryzen 7 7735U: about 70 tokens/s reading the prompt and 9–10 tokens/s generating.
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

For manual startup, set the brain variables, then use `corepack pnpm run build` and `node .\dist\index.js --run-local`:

```powershell
$env:TERRY_BRAIN_BASE_URL = "http://127.0.0.1:8080/v1"   # optional: this is the default
$env:TERRY_BRAIN_MODEL    = "terry-brain"                # required: there is no default model
```

`TERRY_BRAIN_MODEL` must exactly match an id returned by `/v1/models` (`terry-brain` with the alias above; without `--alias`, llama.cpp reports the full model path). There is no default model. The runtime refuses to start, and says why, when `TERRY_BRAIN_MODEL` is missing, when the id is not served, when `TERRY_BRAIN_BASE_URL` is not loopback, or when the model is a Qwen3-Coder. If the server is not up yet it only warns. If the file behind the id is not a 30B-A3B model it warns and keeps running (test bench only). The previous names `QWEN_BASE_URL` and `QWEN_MODEL` still work with a deprecation warning; the API key, if any, stays in `QWEN_API_KEY`. Do not upload the GGUF model, API keys, `.env` files, or `node_modules` to GitHub.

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

In `--run-local` mode, TERRY task creation, listing, approval, and rejection are
available without starting workers. Approved tasks stay in `pending` and the
orchestrator records `workers_disabled` until Phase 2 is explicitly enabled.

Do not set `AGENMOTOR_WORKERS_ENABLED=1` during Phase 1. After the TERRY task
and approval flow has been verified end to end, Phase 2 can be enabled explicitly
with `AGENMOTOR_WORKERS_ENABLED=1`. The standard non-local runtime behavior is
unchanged.

## Worker settings

- `WORKER_TEMPERATURE` (optional, 0 to 1.2): fixed sampling temperature for worker inference. Unset = provider default. `0` gives the most repeatable tool calls; invalid values are ignored with a warning.
- `AUTONOMY_MODE` (`supervised` by default): `supervised` keeps a human approval in front of every task and every write. `autonomous` runs internal work on its own and only stops publication, money and system actions for a human; see `docs/QWEN_ROLES_AND_APPROVAL_BOUNDARY.md` §4.1 and §5.1 for the classes, quotas, kill switch and audit log.
- `LOCAL_LLM_FALLBACKS` (optional) [implementado]: up to 3 more LOCAL OpenAI-compatible servers, in order, as `url|model-id` separated by commas, e.g. `http://127.0.0.1:8081/v1|Qwen2.5-7B-Instruct-Q4_K_M.gguf`. Only 127.0.0.1 / localhost / ::1 are accepted, cost is always 0, and it only works in local-only mode. If the primary server is unreachable or times out the request moves to the next one; a health probe (`GET /v1/models` every 60 s, checking the configured model id) takes a down server out of rotation for 30 s and puts it back when it answers. Unset = a single local provider, as before.
- End-to-end check against the running server (no cloud, no spend):

```powershell
$env:QWEN_MODEL = "terry-brain"   # these E2E scripts still read the previous variable names
$env:WORKER_TEMPERATURE = "0"
node scripts/e2e/qwen-slice.mjs                # supervised
node scripts/e2e/qwen-slice.mjs --autonomous   # autonomous
node scripts/e2e/qwen-slice.mjs --stub         # no model needed
```
