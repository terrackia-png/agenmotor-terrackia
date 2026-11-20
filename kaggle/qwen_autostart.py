# Fast single-cell Qwen3 startup for Kaggle T4 x2
# Inputs: terraquia/llama-bin-t4 + qwen-lm/qwen-3/gguf/30b-a3b
# Secret: QWEN_REMOTE_API_KEY. Never print or commit secrets or tunnel URLs.

import os, re, glob, stat, time, tarfile, subprocess, urllib.request, json
from pathlib import Path
from kaggle_secrets import UserSecretsClient

ROOT = Path("/kaggle/working")
BIN = ROOT / "llama-bin" / "llama-server"
CF = ROOT / "cloudflared"
SERVER_LOG = ROOT / "server.log"
TUNNEL_LOG = ROOT / "tunnel.log"
PORT = 8080
T0 = time.time()

def mark(message):
    print(f"[{time.time()-T0:6.1f}s] {message}", flush=True)

def request_json(url, payload=None, timeout=10):
    headers = {"Content-Type": "application/json", "Authorization": "Bearer " + API_KEY}
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as response:
        raw = response.read().decode("utf-8", errors="replace")
        return response.status, json.loads(raw) if raw else {}

print("=== TERRACKIA | QWEN FAST START ===", flush=True)

# GPU validation
gpu = subprocess.run(
    ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
    capture_output=True, text=True, check=True
)
gpu_names = [x.strip() for x in gpu.stdout.splitlines() if x.strip()]
assert len(gpu_names) >= 2 and all("T4" in x for x in gpu_names), f"Se requieren 2 T4: {gpu_names}"
mark("GPU x2: OK")

# Reuse llama.cpp; extract only when the executable is absent.
if not BIN.is_file():
    archives = glob.glob("/kaggle/input/**/llama-bin-t4.tar.gz", recursive=True)
    assert archives, "No está adjunto el dataset llama-bin-t4."
    with tarfile.open(archives[0], "r:gz") as archive:
        archive.extractall(ROOT)
    assert BIN.is_file(), f"No se encontró {BIN}"
    BIN.chmod(BIN.stat().st_mode | stat.S_IXUSR)
mark("LLAMA-SERVER: OK")

# Check the known Kaggle model path first; recursive scan is fallback only.
MODEL = "/kaggle/input/models/qwen-lm/qwen-3/gguf/30b-a3b/1/Qwen3-30B-A3B-Q4_K_M.gguf"
if not Path(MODEL).is_file():
    matches = glob.glob("/kaggle/input/**/Qwen3-30B-A3B-Q4_K_M.gguf", recursive=True)
    assert matches, "No está adjunto Qwen3-30B-A3B-Q4_K_M.gguf."
    MODEL = matches[0]
mark("MODELO: ENCONTRADO")

API_KEY = UserSecretsClient().get_secret("QWEN_REMOTE_API_KEY").strip()
assert len(API_KEY) >= 24, "QWEN_REMOTE_API_KEY ausente o demasiado corta."

# Start the model.
subprocess.run(["pkill", "-x", "llama-server"], check=False)
server_cmd = [
    str(BIN), "-m", MODEL, "-ngl", "99",
    "--split-mode", "layer", "--tensor-split", "1,1",
    "-c", "8192", "--parallel", "1",
    "--host", "127.0.0.1", "--port", str(PORT),
    "--api-key", API_KEY, "--jinja"
]
server_log = open(SERVER_LOG, "w")
subprocess.Popen(server_cmd, stdout=server_log, stderr=subprocess.STDOUT, start_new_session=True)
mark("QWEN: CARGANDO EN GPU")

# Download/start Cloudflare WHILE the 17 GB model is loading.
if not CF.is_file():
    urllib.request.urlretrieve(
        "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64",
        str(CF)
    )
    CF.chmod(CF.stat().st_mode | stat.S_IXUSR)
mark("CLOUDFLARED: BINARIO OK")

subprocess.run(["pkill", "-x", "cloudflared"], check=False)
tunnel_log = open(TUNNEL_LOG, "w")
subprocess.Popen(
    [str(CF), "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{PORT}"],
    stdout=tunnel_log, stderr=subprocess.STDOUT, start_new_session=True
)
mark("TUNEL: INICIADO EN PARALELO")

# Poll readiness every second; no fixed 5-second delay between checks.
ready = False
for _ in range(720):
    try:
        status, _ = request_json(f"http://127.0.0.1:{PORT}/health", timeout=3)
        if status == 200:
            ready = True
            break
    except Exception:
        time.sleep(1)
assert ready, f"Qwen no inició dentro de 12 minutos. Revisá {SERVER_LOG}"
status, model_data = request_json(f"http://127.0.0.1:{PORT}/v1/models")
assert status == 200 and model_data.get("data"), "El servidor no publicó el modelo."
mark("QWEN: READY")

# One-token smoke test: confirms actual inference with minimal extra delay.
payload = {
    "model": model_data["data"][0]["id"],
    "messages": [
        {"role": "system", "content": "Respondé en español."},
        {"role": "user", "content": "Decí OK."}
    ],
    "max_tokens": 1,
    "temperature": 0
}
status, result = request_json(
    f"http://127.0.0.1:{PORT}/v1/chat/completions", payload, timeout=90
)
assert status == 200 and result.get("choices"), "Falló la inferencia de prueba."
mark("INFERENCIA: OK")

# Tunnel should already be ready by now.
public_url = None
for _ in range(30):
    log_text = TUNNEL_LOG.read_text(errors="ignore") if TUNNEL_LOG.exists() else ""
    match = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", log_text)
    if match:
        public_url = match.group(0)
        break
    time.sleep(1)
assert public_url, f"No se detectó el túnel. Revisá {TUNNEL_LOG}"

mark("TUNEL: READY")
print("\n=== QWEN LISTO ===", flush=True)
print("BASE URL PARA AGENMOTOR:", public_url + "/v1", flush=True)
print("No guardar la URL temporal ni la clave en GitHub.", flush=True)
