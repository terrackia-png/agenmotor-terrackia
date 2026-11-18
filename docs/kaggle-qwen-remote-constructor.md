# Kaggle Qwen3-Coder-30B remote constructor

This notebook-side launcher is intended for a Kaggle session with **2 Tesla T4 GPUs**.
It does not run on Windows. Keep the model in Kaggle's working/input storage and
keep the bearer key in Kaggle Secrets (never commit it).

## Kaggle setup

1. Attach the model files or download the approved GGUF into Kaggle storage.
2. Add a Kaggle Secret named `QWEN_REMOTE_API_KEY` with a long random value.
3. Install/compile llama.cpp with CUDA support for the Kaggle image.
4. Start the server using both GPUs, then expose port 8000 through an HTTPS tunnel.
5. Set Agenmotor's `QWEN_REMOTE_BASE_URL` to the tunnel URL (the client appends `/v1`)
   and `QWEN_REMOTE_API_KEY` to the same secret value.

Example server command (adjust model path and context to actual Kaggle RAM/VRAM):
```bash
export QWEN_REMOTE_API_KEY="$(python -c 'import os; print(os.environ["QWEN_REMOTE_API_KEY"])')"
./llama.cpp/build/bin/llama-server \
  --model /kaggle/working/models/Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf \
  --host 0.0.0.0 --port 8000 \
  --api-key "$QWEN_REMOTE_API_KEY" \
  --n-gpu-layers 99 --split-mode layer --tensor-split 1,1 \
  --ctx-size 8192 --parallel 1
```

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

If the endpoint, HTTPS, or key is missing, the builder fails closed. There is no
127.0.0.1 fallback and no provider/model fallback. Existing SQLite task queue,
checkpoints, file read-back verification, allowlisted commands, and human approval
pause remain in Agenmotor.
