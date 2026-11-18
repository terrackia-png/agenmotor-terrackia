# Kaggle Qwen3-Coder-30B remote constructor

This notebook-side launcher is intended for a Kaggle session with **2 Tesla T4 GPUs**.
It does not run on Windows. Keep the model in Kaggle's working/input storage and
keep the bearer key in Kaggle Secrets (never commit it).

## Kaggle setup

There is a ready-to-import notebook at `kaggle/terrackia-qwen-remote.ipynb`.
Download that single file from this branch and import it into Kaggle; it contains
the launcher cell, so there is no need to copy the Python script manually.

1. Attach the model files or download the approved GGUF into Kaggle storage.
2. On Windows, run `powershell -ExecutionPolicy Bypass -File .\\scripts\\generate-qwen-remote-key.ps1`. It generates a cryptographically random key, saves it encrypted with DPAPI, and copies it to the clipboard. In Kaggle Add-ons → Secrets create `QWEN_REMOTE_API_KEY` and paste that value into Value. Clear the clipboard after saving.
3. Run the notebook cells in order. The notebook verifies both CUDA GPUs and automatically clones/builds `llama.cpp` with CUDA if the server binary is not already present.
4. The launcher starts the server across both GPUs, verifies real inference and native tool calling, and only then exposes port 8000 through an HTTPS tunnel.
5. Set Agenmotor's `QWEN_REMOTE_BASE_URL` to the tunnel URL (the client appends `/v1`)
   and `QWEN_REMOTE_API_KEY` to the same secret value.

Run the checked-in Kaggle launcher from a notebook cell after cloning this repository
(or copying `kaggle/start_qwen_remote.py` into the notebook):

```python
%run /kaggle/working/agenmotor-terrackia/kaggle/start_qwen_remote.py
```

The launcher reads `QWEN_REMOTE_API_KEY` from Kaggle Secrets, checks for two CUDA
GPUs, starts llama.cpp with both GPUs, downloads Cloudflare Tunnel if it is not
already installed, waits for the server, verifies a real completion and native tool calling, then
prints the HTTPS endpoint only if both checks pass. It does not print the secret.

**Important:** Kaggle GPU allocation, model compatibility, available VRAM, and
llama.cpp build flags must be checked in the live notebook. Two T4 GPUs do not
guarantee that every quantization/context fits. Do not expose port 8000 without
the API key. A tunnel URL is ephemeral and changes when the Kaggle session restarts.

## Agenmotor environment

```dotenv
TERRACKIA_QWEN_BUILDER_ENABLED=true
TERRACKIA_QWEN_BUILDER_WORKSPACE=/path/to/Terrackia
QWEN_REMOTE_BASE_URL=https://YOUR-HTTPS-TUNNEL
QWEN_REMOTE_API_KEY=... # inject via secret manager, never .env committed to Git
QWEN_MODEL=Qwen3-Coder-30B-A3B-Instruct
```

After Kaggle prints the URL and the E2E probe passes, configure the Agenmotor
runtime on Windows without starting a local model:

```powershell
powershell -ExecutionPolicy Bypass -File .\\scripts\\configure-qwen-kaggle-remote.ps1
```

The script securely prompts for the HTTPS URL, reads the locally DPAPI-encrypted key, verifies `/v1/models`,
stores the endpoint in the current Windows user's environment, and clears
the obsolete `QWEN_BASE_URL` / `TERRACKIA_LOCAL_ONLY` settings. Restart Agenmotor
afterward. The Windows machine runs Agenmotor's tools only; inference remains in Kaggle.

If Kaggle disconnects during a task, Agenmotor blocks that task and saves the full
checkpoint. After the Kaggle launcher passes its health and tool-call probes again,
an operator can resume that exact task:

```bash
pnpm exec tsx scripts/resolve-qwen-builder-approval.ts resume TASK_ID "Kaggle endpoint and tool-call probe passed"
```

The task is not automatically replayed after an outage; this explicit operator step
prevents accidental repetition of a partially completed file operation.

If the endpoint, HTTPS, or key is missing, the builder fails closed. There is no
127.0.0.1 fallback and no provider/model fallback. Existing SQLite task queue,
checkpoints, file read-back verification, allowlisted commands, and human approval
pause remain in Agenmotor.


## GitHub access is mediated by Agenmotor

Qwen inference runs in Kaggle, but the model does not receive GitHub credentials. The Agenmotor tool host exposes scoped, read-only tools for the configured Terrackia repository/feature branch. Configure the fine-grained read-only token on Windows with:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\configure-qwen-github-readonly.ps1
```

The token is encrypted with Windows DPAPI and loaded only into the Agenmotor process. Do not add a GitHub token to Kaggle Secrets, the notebook, or the repository. Qwen can list/read existing repository files; its code writes remain in the audited local workspace. Pushes, PR creation, merges, and other external publication remain human-approved.

See [Qwen GitHub access](qwen-github-access.md) for the exact permission set and verification steps.
