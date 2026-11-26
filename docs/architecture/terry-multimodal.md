# Terry multimodal architecture

Terry now has a provider-neutral multimodal boundary in `src/multimodal`.

## Contracts

- `TerryImageUnderstandingAdapter`: receives validated PNG/JPEG/WebP bytes and returns a grounded image description.
- `TerrySpeechRecognitionAdapter`: transcribes WAV/MP3/MP4/WebM/OGG/FLAC input; Spanish (`es`) is the default.
- `TerrySpeechSynthesisAdapter`: returns generated audio bytes for a text response.
- `TerryMultimodal`: validates media, reports configured capabilities, invokes adapters, and can dispatch a transcribed voice command into Terry's existing command handler.

Adapters are injected by the host. The module does not select a paid provider, make network calls, or silently route media to a text-only model.

## HTTP boundary

The authenticated loopback API exposes `POST /v1/multimodal/images/analyze`, `POST /v1/multimodal/voice/transcribe`, and `POST /v1/multimodal/voice/synthesize`. Media is sent as base64 with a MIME type. `/health` reports which adapters are actually injected. Voice transcription returns text only and does not execute the command; callers must submit any action through the existing approval path.

## Current runtime truth

The local Qwen3-Coder profile remains text-only (`supportsVision: false`). Without injected adapters, image, voice-input, and voice-output capabilities report unavailable and fail explicitly. This foundation does not claim that a camera, speech model, or audio device is already connected.

## Limits

- Images: PNG/JPEG/WebP, maximum 15 MiB.
- Audio: WAV/MP3/MP4/WebM/OGG/FLAC, maximum 25 MiB.
- Voice command dispatch receives only the recognized text; the caller remains responsible for authorization and approval of any resulting action.
