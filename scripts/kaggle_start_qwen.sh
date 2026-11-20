#!/usr/bin/env bash
set -euo pipefail

# Qwen3-Coder-30B on Kaggle. Reuses the existing CUDA llama.cpp build; never downloads or recompiles.
MODEL="${QWEN_MODEL_PATH:-/kaggle/input/models/qwen-lm/qwen-3/gguf/30b-a3b/1/Qwen3-30B-A3B-Q4_K_M.gguf}"
SERVER="${LLAMA_SERVER_PATH:-/kaggle/working/llama.cpp/build/bin/llama-server}"
PORT="${QWEN_PORT:-8080}"
CTX="${QWEN_CTX:-8192}"
LOG_DIR="/kaggle/working/qwen_state"
mkdir -p "$LOG_DIR"

if [[ -z "${QWEN_REMOTE_API_KEY:-}" ]]; then
  echo "ERROR: configure Kaggle Secret QWEN_REMOTE_API_KEY before starting."
  exit 2
fi
if [[ ! -f "$MODEL" ]]; then
  echo "ERROR: model not found: $MODEL"
  echo "Attach the existing Qwen GGUF Kaggle dataset as an input."
  exit 3
fi
if [[ ! -x "$SERVER" ]]; then
  echo "ERROR: compiled llama-server not found at: $SERVER"
  echo "Restore the saved CUDA build artifact; this script intentionally does not rebuild."
  exit 4
fi

if pgrep -f "$SERVER.*$MODEL" >/dev/null 2>&1; then
  echo "Qwen server already running:"
  pgrep -af "$SERVER.*$MODEL" || true
  exit 0
fi

GPU_COUNT="$(nvidia-smi -L 2>/dev/null | wc -l | tr -d ' ')"
GPU_ARGS=()
if [[ "$GPU_COUNT" -ge 2 ]]; then
  GPU_ARGS+=(--split-mode layer --tensor-split 1,1)
fi

nohup "$SERVER" \
  --model "$MODEL" \
  --n-gpu-layers 99 \
  "${GPU_ARGS[@]}" \
  --ctx-size "$CTX" \
  --host 0.0.0.0 \
  --port "$PORT" \
  --api-key "$QWEN_REMOTE_API_KEY" \
  > "$LOG_DIR/llama-server.log" 2>&1 &

echo $! > "$LOG_DIR/llama-server.pid"
echo "Started llama-server PID $(cat "$LOG_DIR/llama-server.pid")"
echo "Log: $LOG_DIR/llama-server.log"
echo "Wait for /health to report status=ok. Keep the Kaggle session running."
