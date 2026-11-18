"""Kaggle-only launcher for the Terrackia Qwen constructor.

Run in a Kaggle notebook after enabling the GPU accelerator and attaching the
Qwen GGUF model. API key is read from Kaggle Secrets, never from the repo.
"""
import os
import shutil
import stat
import subprocess
import time
import urllib.request
from pathlib import Path

from kaggle_secrets import UserSecretsClient

MODEL = os.environ.get(
    "QWEN_MODEL_PATH",
    "/kaggle/working/models/Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf",
)
LLAMA_SERVER = os.environ.get(
    "LLAMA_SERVER_PATH",
    "/kaggle/working/llama.cpp/build/bin/llama-server",
)
PORT = int(os.environ.get("QWEN_PORT", "8000"))
API_KEY = UserSecretsClient().get_secret("QWEN_REMOTE_API_KEY")

if not API_KEY or len(API_KEY) < 32:
    raise RuntimeError("Set Kaggle Secret QWEN_REMOTE_API_KEY to a random value of at least 32 characters.")
if not Path(MODEL).is_file():
    candidates = []
    for root in (Path("/kaggle/input"), Path("/kaggle/working")):
        if root.exists():
            candidates.extend(root.rglob("Qwen3-Coder-30B*.gguf"))
    if candidates:
        MODEL = str(candidates[0])
        print("Discovered Qwen model:", MODEL)
    else:
        raise FileNotFoundError(
            f"Qwen GGUF not found at {MODEL}; attach the model dataset or set QWEN_MODEL_PATH."
        )
if not Path(LLAMA_SERVER).is_file():
    raise FileNotFoundError(f"llama-server not found: {LLAMA_SERVER}")

try:
    import torch
    if not torch.cuda.is_available() or torch.cuda.device_count() < 2:
        raise RuntimeError("Expected two available CUDA GPUs (Tesla T4) in this Kaggle session.")
    print("CUDA GPUs:", [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())])
except ImportError as exc:
    raise RuntimeError("PyTorch/CUDA runtime is unavailable in this Kaggle session.") from exc

server_cmd = [
    LLAMA_SERVER, "--model", MODEL, "--host", "127.0.0.1", "--port", str(PORT),
    "--api-key", API_KEY, "--n-gpu-layers", "99",
    "--split-mode", "layer", "--tensor-split", "1,1",
    "--ctx-size", os.environ.get("QWEN_CONTEXT_SIZE", "8192"),
    "--parallel", "1",
]
server_log = open("/kaggle/working/qwen-server.log", "w")
server = subprocess.Popen(server_cmd, stdout=server_log, stderr=subprocess.STDOUT)
for _ in range(180):
    if server.poll() is not None:
        raise RuntimeError("llama-server exited; inspect /kaggle/working/qwen-server.log")
    try:
        import urllib.request
        req = urllib.request.Request(
            f"http://127.0.0.1:{PORT}/health",
            headers={"Authorization": f"Bearer {API_KEY}"},
        )
        with urllib.request.urlopen(req, timeout=3) as response:
            if response.status == 200:
                break
    except Exception:
        time.sleep(2)
else:
    server.terminate()
    raise TimeoutError("Qwen server did not become healthy within six minutes.")

# Verify real inference and native tool calling before exposing the endpoint.
import json
probe_payload = {
    "model": os.environ.get("QWEN_MODEL", "Qwen3-Coder-30B-A3B-Instruct"),
    "messages": [
        {"role": "system", "content": "Call the provided function exactly once. Do not answer in prose."},
        {"role": "user", "content": "Run the Qwen constructor connectivity probe."},
    ],
    "tools": [{
        "type": "function",
        "function": {
            "name": "qwen_probe",
            "description": "Connectivity probe. Call this function to confirm tool calling works.",
            "parameters": {"type": "object", "properties": {"status": {"type": "string"}}, "required": ["status"]},
        },
    }],
    "tool_choice": "required",
    "temperature": 0,
    "max_tokens": 128,
}
probe_request = urllib.request.Request(
    f"http://127.0.0.1:{PORT}/v1/chat/completions",
    data=json.dumps(probe_payload).encode("utf-8"),
    headers={"Authorization": f"Bearer {API_KEY}", "Content-Type": "application/json"},
    method="POST",
)
with urllib.request.urlopen(probe_request, timeout=180) as response:
    probe_result = json.loads(response.read().decode("utf-8"))
tool_calls = probe_result.get("choices", [{}])[0].get("message", {}).get("tool_calls", [])
if not tool_calls or tool_calls[0].get("function", {}).get("name") != "qwen_probe":
    raise RuntimeError("Qwen answered but native tool calling failed; do not expose this server as Agenmotor's constructor.")
print("QWEN_E2E_OK: inference and native tool calling verified on Kaggle GPUs.")

# Cloudflare quick tunnel gives an HTTPS URL. The llama-server itself listens
# only on loopback; the tunnel is the only public ingress.
cloudflared = shutil.which("cloudflared")
if not cloudflared:
    cloudflared = "/kaggle/working/cloudflared"
    urllib.request.urlretrieve(
        "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64",
        cloudflared,
    )
    os.chmod(cloudflared, os.stat(cloudflared).st_mode | stat.S_IXUSR)

tunnel_log = open("/kaggle/working/qwen-tunnel.log", "w")
tunnel = subprocess.Popen(
    [cloudflared, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{PORT}"],
    stdout=tunnel_log, stderr=subprocess.STDOUT,
)
import re
public_url = None
for _ in range(90):
    if tunnel.poll() is not None:
        raise RuntimeError("Cloudflare tunnel exited; inspect /kaggle/working/qwen-tunnel.log")
    text = Path("/kaggle/working/qwen-tunnel.log").read_text(errors="ignore")
    match = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", text)
    if match:
        public_url = match.group(0)
        break
    time.sleep(2)
if not public_url:
    raise TimeoutError("Cloudflare did not provide a public HTTPS URL.")

print("QWEN_REMOTE_BASE_URL=" + public_url)
print("QWEN_MODEL=Qwen3-Coder-30B-A3B-Instruct")
print("QWEN_REMOTE_API_KEY is active; do not print or share it.")
print("Keep this Kaggle session running. URL changes after a session restart.")
