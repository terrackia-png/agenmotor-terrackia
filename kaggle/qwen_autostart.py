# Single-cell Qwen3 startup for Kaggle T4 x2
# Run this one cell after attaching:
#   - Dataset: terraquia/llama-bin-t4
#   - Model: qwen-lm/qwen-3/gguf/30b-a3b
#   - Accelerator: GPU T4 x2
#   - Kaggle Secret: QWEN_REMOTE_API_KEY
#
# This starts/reuses the persisted llama.cpp binary, starts Qwen, starts
# Cloudflare Quick Tunnel, verifies the API, and prints the current base URL.
# The URL is session-specific. Never commit it or the API key.

import os
import re
import glob
import stat
import time
import tarfile
import subprocess
import urllib.request
import json
from pathlib import Path

ROOT = Path("/kaggle/working")
BIN = ROOT / "llama-bin" / "llama-server"
CF = ROOT / "cloudflared"
SERVER_LOG = ROOT / "server.log"
TUNNEL_LOG = ROOT / "tunnel.log"
PORT = 8080

START_TIME = time.time()
def mark(label):
    print(f"[{time.time()-START_TIME:6.1f}s] {label}", flush=True)

print("=== TERRACKIA | QWEN AUTO-START ===", flush=True)

# 1) Confirm the two T4 GPUs before starting.
gpu = subprocess.run(
    ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
    capture_output=True, text=True
)
gpu_names = [x.strip() for x in gpu.stdout.splitlines() if x.strip()]
print("GPU:", gpu_names, flush=True)
assert len(gpu_names) >= 2 and all("T4" in x for x in gpu_names), (
    "Se requieren dos Tesla T4. Revisá Accelerator = GPU T4 x2."
)

# 2) Reuse the saved llama.cpp binary; extract only if missing.
if not BIN.exists():
    archives = glob.glob("/kaggle/input/**/llama-bin-t4.tar.gz", recursive=True)
    assert archives, "No está adjunto el dataset llama-bin-t4."
    with tarfile.open(archives[0], "r:gz") as archive:
        archive.extractall(ROOT)
    assert BIN.exists(), f"No se encontró el binario esperado: {BIN}"
    BIN.chmod(BIN.stat().st_mode | stat.S_IXUSR)
mark("BINARIO: OK")

# 3) Locate the attached model without downloading it again.
MODEL_CANDIDATES = [
    "/kaggle/input/models/qwen-lm/qwen-3/gguf/30b-a3b/1/Qwen3-30B-A3B-Q4_K_M.gguf",
]
MODEL = next((p for p in MODEL_CANDIDATES if Path(p).is_file()), None)
if MODEL is None:
    models = glob.glob("/kaggle/input/**/Qwen3-30B-A3B-Q4_K_M.gguf", recursive=True)
    MODEL = models[0] if models else None
assert MODEL, "No está adjunto Qwen3-30B-A3B-Q4_K_M.gguf."
mark("MODELO LOCALIZADO")

# 4) Read the API key from Kaggle Secrets; never print it.
from kaggle_secrets import UserSecretsClient
API_KEY = UserSecretsClient().get_secret("QWEN_REMOTE_API_KEY").strip()
assert len(API_KEY) >= 24, "QWEN_REMOTE_API_KEY ausente o demasiado corta."

# 5) Start exactly one server process.
subprocess.run(["pkill", "-x", "llama-server"], check=False)
time.sleep(2)

server_cmd = [
    str(BIN), "-m", MODEL, "-ngl", "99",
    "--split-mode", "layer", "--tensor-split", "1,1",
    "-c", "8192", "--parallel", "1",
    "--host", "127.0.0.1", "--port", str(PORT),
    "--api-key", API_KEY, "--jinja"
]
server_log = open(SERVER_LOG, "w")
subprocess.Popen(
    server_cmd, stdout=server_log, stderr=subprocess.STDOUT,
    start_new_session=True
)

def request_json(url, payload=None, auth=True, timeout=30):
    headers = {"Content-Type": "application/json"}
    if auth:
        headers["Authorization"] = "Bearer " + API_KEY
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as response:
        raw = response.read().decode("utf-8", errors="replace")
        return response.status, json.loads(raw) if raw else {}

# 7) Wait for server readiness and verify model listing.
ready = False
for _ in range(180):
    try:
        status, _ = request_json(f"http://127.0.0.1:{PORT}/health", timeout=5)
        if status == 200:
            ready = True
            break
    except Exception:
        time.sleep(5)
assert ready, f"llama-server no inició. Revisá {SERVER_LOG}"

status, model_data = request_json(f"http://127.0.0.1:{PORT}/v1/models")
assert status == 200, "No responde /v1/models."
mark(f"SERVIDOR READY | MODELOS: {len(model_data.get('data', []))}")

# 8) Verify one short real inference, not only /health.
chat_payload = {
    "model": model_data.get("data", [{}])[0].get("id", "qwen"),
    "messages": [
        {"role": "system", "content": "Respondé siempre en español. Sé breve."},
        {"role": "user", "content": "Respondé únicamente: QWEN ACTIVO"}
    ],
    "max_tokens": 32,
    "temperature": 0
}
status, chat_data = request_json(
    f"http://127.0.0.1:{PORT}/v1/chat/completions",
    payload=chat_payload, timeout=180
)
answer = chat_data["choices"][0]["message"]["content"]
mark("INFERENCIA: " + answer)
assert status == 200 and answer.strip(), "Falló la inferencia de prueba."

# 6) Start the tunnel while Qwen loads, so both startup tasks overlap.
# Download cloudflared only when it is not already cached in /kaggle/working.
if not CF.is_file():
    download_url = (
        "https://github.com/cloudflare/cloudflared/releases/latest/"
        "download/cloudflared-linux-amd64"
    )
    urllib.request.urlretrieve(download_url, str(CF))
    CF.chmod(CF.stat().st_mode | stat.S_IXUSR)
mark("CLOUDFLARED: BINARIO OK")

subprocess.run(["pkill", "-x", "cloudflared"], check=False)
tunnel_log = open(TUNNEL_LOG, "w")
subprocess.Popen(
    [str(CF), "tunnel", "--no-autoupdate", "--url",
     f"http://127.0.0.1:{PORT}"],
    stdout=tunnel_log, stderr=subprocess.STDOUT, start_new_session=True
)
mark("TUNEL: INICIANDO EN PARALELO")

# 7) Wait for server readiness and verify model listing.
ready = False
for _ in range(180):
    try:
        status, _ = request_json(f"http://127.0.0.1:{PORT}/health", timeout=5)
        if status == 200:
            ready = True
            break
    except Exception:
        time.sleep(5)
assert ready, f"llama-server no inició. Revisá {SERVER_LOG}"

status, model_data = request_json(f"http://127.0.0.1:{PORT}/v1/models")
assert status == 200, "No responde /v1/models."
mark(f"SERVIDOR READY | MODELOS: {len(model_data.get('data', []))}")

# 8) Verify one short real inference.
chat_payload = {
    "model": model_data.get("data", [{}])[0].get("id", "qwen"),
    "messages": [
        {"role": "system", "content": "Respondé siempre en español. Sé breve."},
        {"role": "user", "content": "Respondé únicamente: OK"}
    ],
    "max_tokens": 4,
    "temperature": 0
}
status, chat_data = request_json(
    f"http://127.0.0.1:{PORT}/v1/chat/completions",
    payload=chat_payload, timeout=90
)
answer = chat_data["choices"][0]["message"]["content"]
mark("INFERENCIA: " + answer)
assert status == 200 and answer.strip(), "Falló la inferencia de prueba."

# Resolve the tunnel URL after both processes have been starting concurrently.
public_url = None
for _ in range(60):
    if TUNNEL_LOG.exists():
        log_text = TUNNEL_LOG.read_text(errors="ignore")
        match = re.search(r"https://[a-z0-9-]+\\.trycloudflare\\.com", log_text)
        if match:
            public_url = match.group(0)
            break
    time.sleep(2)
assert public_url, f"No se detectó el túnel. Revisá {TUNNEL_LOG}."
mark("TUNEL: READY")
print("\n=== QWEN LISTO ===", flush=True)
print("BASE URL PARA AGENMOTOR:", public_url + "/v1", flush=True)
print("La URL cambia en cada sesión. No guardarla en GitHub.", flush=True)
print("La clave permanece en Kaggle Secrets.", flush=True)
