# Terrackia local assistant gateway

This gateway is the local, zero-inference-spend interface for the Terrackia assistant. It reuses the same `UnifiedInferenceClient` as the main Agenmotor loop.

## Local-first security

- Default bind: `127.0.0.1:8090`; it is not exposed to the LAN or Internet.
- Inference is supplied by the Qwen-only provider registry. There is no cloud fallback.
- Speech recognition, speech synthesis, and vision are optional local services. The gateway rejects non-loopback service URLs to prevent accidental cloud routing.
- To bind beyond loopback, configure `ASSISTANT_API_TOKEN`; do not expose the port publicly without an authenticated reverse proxy and TLS.
- Chat is conversation-only. It does not execute tools, approve tasks, publish content, or move funds.

## Environment

| Variable | Default / purpose |
|---|---|
| `ASSISTANT_API_HOST` | `127.0.0.1` |
| `ASSISTANT_API_PORT` | `8090` |
| `ASSISTANT_API_TOKEN` | Optional on loopback; required for non-loopback bind |
| `WHISPER_BASE_URL` | Local Whisper-compatible server, e.g. `http://127.0.0.1:8081` |
| `WHISPER_TRANSCRIBE_PATH` | `/inference` |
| `TTS_BASE_URL` | Local OpenAI-compatible speech server |
| `TTS_MODEL` | `local-tts` |
| `TTS_VOICE` | `default` |
| `VISION_BASE_URL` | Local OpenAI-compatible vision server |
| `VISION_MODEL` | Local vision model identifier |
| `VISION_API_KEY` | Optional local server key |

The Qwen3-Coder model used for text reasoning is not a vision model. Image analysis therefore requires a separate local vision-language model and endpoint. The gateway never silently substitutes a paid cloud model.

### Windows: optional local image vision with llama.cpp

The existing Qwen3-Coder server remains the text model on port 8080. Run the vision model as a **separate** local server on port 8091; do not replace the text model.

A supported starting point is the 3B Qwen2.5-VL GGUF published in the llama.cpp multimodal model list. In a second PowerShell window:

```powershell
& "C:\llama.cpp\build\bin\llama-server.exe" `
  -hf "ggml-org/Qwen2.5-VL-3B-Instruct-GGUF" `
  --host 127.0.0.1 --port 8091 -c 8192 -ngl 0
```

The first launch downloads the model files and can take time. Confirm the server is ready:

```powershell
Invoke-RestMethod http://127.0.0.1:8091/health
$visionModels = Invoke-RestMethod http://127.0.0.1:8091/v1/models
$visionModels.data | Select-Object id
```

In the PowerShell window used to start Agenmotor, set the vision endpoint and use the **exact** model ID returned above:

```powershell
$env:VISION_BASE_URL = "http://127.0.0.1:8091/v1"
$env:VISION_MODEL = "<exact id returned by /v1/models>"
```

Restart Agenmotor after setting these variables. Check `GET http://127.0.0.1:8090/health`; `capabilities.visionConfigured` should be `true`. Then send a small JPEG/PNG/WebP image to `POST /v1/vision` with the bearer token if configured.

Keep both servers bound to `127.0.0.1`. If the installed llama.cpp binary does not recognize `-hf` or does not support the selected multimodal model, update/rebuild llama.cpp before proceeding. The Qwen3-Coder model and its port 8080 service are not changed by these steps.

## Endpoints

- `GET /health`: reports whether optional local speech and vision services are configured.
- `POST /v1/chat`: JSON `{ "sessionId": "desktop-main", "messages": [{ "role": "user", "content": "..." }] }`. Replies in the user's latest language and reuses the existing Agenmotor memory retrieval/ingestion pipeline for that session.
- `POST /v1/transcribe`: JSON with `audioBase64`, optional `filename`, `mimeType`, and `language`. Proxies audio to local Whisper.
- `POST /v1/speech`: JSON `{ "text": "...", "voice": "..." }`. Returns WAV/audio bytes from the local OpenAI-compatible TTS server.
- `POST /v1/vision`: JSON with `imageBase64`, optional `mimeType` and `prompt`. Uses the configured local vision model.
- `POST /v1/research`: JSON `{ "query": "...", "maxResults": 6 }`. Uses local SearXNG, then Qwen summarizes the returned sources.

When `ASSISTANT_API_TOKEN` is set, send `Authorization: Bearer <token>` on POST requests.

## Current scope

The gateway supplies the backend contract and local adapters. A microphone/speaker UI, a selected licensed voice, and local Whisper/TTS/Vision model installation remain separate integration/deployment steps. The API reports these optional services as unconfigured until their local endpoints are provided.


## Terry task and approval API

Task endpoints are available only when the runtime wires a `TerryBridge` and
`TERRY_SECURE_TOKEN` is configured. Requests must also pass the gateway bearer
authentication. If `ASSISTANT_API_TOKEN` is not set, the gateway uses
`TERRY_SECURE_TOKEN` as its bearer token.

- `GET /v1/goals` — list up to 100 active goals (including the local default goal on a fresh local profile).
- `GET /v1/tasks` — list the latest 100 tasks and their states.
- `GET /v1/tasks/:taskId` — read one task.
- `POST /v1/tasks` — create a task. JSON: `{ "goalId": "...", "title": "...", "agentRole": "..." }`.
  The response is `202` with status `awaiting_approval` and a one-time
  `approvalToken`. Keep that token private; it is returned only once.
- `POST /v1/tasks/:taskId/approve` — JSON: `{ "approvalToken": "..." }`.
  A valid, unexpired token is consumed once and changes the task to `pending`,
  making it eligible for the orchestrator.
- `POST /v1/tasks/:taskId/reject` — consumes the same one-time token and changes
  the task to `cancelled`. Rejected tasks are not eligible for execution.

All task routes require the gateway bearer token. Task creation never executes a
worker. Only a separate human approval moves a task from `awaiting_approval` to
`pending`. The local runtime still requires the local Windows end-to-end check
before worker execution is considered verified.


## First-run local Terry setup

In `--run-local` mode, the runtime creates an active default goal
(`goal_local_default`) when the database has no active goals. It also creates
a random 256-bit Terry API token on first startup and stores it in
`~/.agenmotor/terry-secure-token` (or in the legacy `~/.automaton` data directory when that one holds `state.db`). The token is reused on later starts and is not logged or sent to a remote service. Use the file contents as the gateway Bearer token. `ASSISTANT_API_TOKEN` is the gateway bearer token when configured; otherwise the gateway uses `TERRY_SECURE_TOKEN` (or the legacy `JARVIS_SECURE_TOKEN` fallback). The bridge uses `TERRY_SECURE_TOKEN`. Existing `JARVIS_SECURE_TOKEN` values and `jarvis-secure-token` files are accepted as migration inputs and copied to the Terry token file without rotation.


## Cliente local Terry para Windows

El cliente de consola PowerShell se encuentra en `apps/terry-windows/terry.ps1`. Solo se conecta a HTTP loopback en 127.0.0.1, localhost o ::1. Lee el token desde TERRY_SECURE_TOKEN, ASSISTANT_API_TOKEN o el archivo local de Terry; existe lectura de compatibilidad temporal para el archivo/token anterior. La captura de micrófono usa FFmpeg (DirectShow), la pantalla usa Windows Forms/System.Drawing y la reproducción usa el WAV devuelto por /v1/speech.

La transcripción de audio se envía a /v1/perception/audio, que encola la observación para el ciclo del agente. Después, el cliente usa /v1/chat para generar una respuesta conversacional y /v1/speech para reproducirla; /v1/chat no ejecuta herramientas ni concede aprobaciones. Las capturas visuales se envían a /v1/perception/screenshot. El usuario inicia y detiene explícitamente el cliente; no se instala como servicio ni se inicia automáticamente con Windows.

La captura visual es opt-in. Las imágenes se reducen a un máximo de 1280 px, se codifican como JPEG y se envían al servicio de visión local. El cliente no archiva los archivos de audio o imagen y elimina los temporales tras cada operación. La instalación/configuración de Whisper, visión y TTS sigue siendo responsabilidad del despliegue local.


## SQLite identity migration

On startup, `TerryBridge` creates `terry_approval_tokens` and checks for the prior approval table. If the legacy table exists, its task IDs, token hashes, expiry times, and consumed timestamps are copied inside one SQLite transaction before the old table is dropped. If both tables contain the same task ID, the migration keeps the canonical row's hash, uses the earlier expiry, and preserves a consumed timestamp from either row. A failed migration rolls back rather than partially moving the approval state.

The perception queue similarly writes to `terry_perception_latest` and `terry_perception`. A pending context under the former key/source is still consumed and marked complete, preventing observations from being lost during an upgrade.
