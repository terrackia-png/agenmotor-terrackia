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
