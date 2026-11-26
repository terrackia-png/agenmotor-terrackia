import type {
  TerryAudioOutput,
  TerryImageAnalysis,
  TerryImageInput,
  TerryMultimodalAdapters,
  TerryMultimodalCapabilities,
  TerryVoiceInput,
  TerryTranscript,
} from "./types.js";

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const AUDIO_MIME_TYPES = new Set([
  "audio/wav", "audio/mpeg", "audio/mp4", "audio/webm", "audio/ogg", "audio/flac",
]);

export class TerryCapabilityUnavailableError extends Error {
  constructor(capability: "image_input" | "voice_input" | "voice_output") {
    super(`TERRY_CAPABILITY_UNAVAILABLE: ${capability} adapter is not configured.`);
    this.name = "TerryCapabilityUnavailableError";
  }
}

function validateMedia(
  data: Uint8Array,
  mimeType: string,
  allowedTypes: Set<string>,
  maxBytes: number,
  label: string,
): void {
  if (!(data instanceof Uint8Array) || data.byteLength === 0) {
    throw new TypeError(`TERRY_INVALID_MEDIA: ${label} data must be a non-empty Uint8Array.`);
  }
  if (!allowedTypes.has(mimeType)) {
    throw new TypeError(`TERRY_UNSUPPORTED_MEDIA: unsupported ${label} MIME type '${mimeType}'.`);
  }
  if (data.byteLength > maxBytes) {
    throw new RangeError(`TERRY_MEDIA_TOO_LARGE: ${label} exceeds ${maxBytes} bytes.`);
  }
}

/**
 * Provider-neutral multimodal entry point for Terry.
 * No cloud service or model is selected implicitly; adapters must be injected.
 */
export class TerryMultimodal {
  constructor(private readonly adapters: TerryMultimodalAdapters = {}) {}

  getCapabilities(): TerryMultimodalCapabilities {
    return {
      imageInput: !!this.adapters.image,
      voiceInput: !!this.adapters.speechRecognition,
      voiceOutput: !!this.adapters.speechSynthesis,
    };
  }

  async understandImage(input: TerryImageInput, prompt?: string): Promise<TerryImageAnalysis> {
    validateMedia(input.data, input.mimeType, IMAGE_MIME_TYPES, MAX_IMAGE_BYTES, "image");
    if (!this.adapters.image) throw new TerryCapabilityUnavailableError("image_input");
    return this.adapters.image.analyzeImage(input, prompt);
  }

  async transcribeVoice(input: TerryVoiceInput, language = "es"): Promise<TerryTranscript> {
    validateMedia(input.data, input.mimeType, AUDIO_MIME_TYPES, MAX_AUDIO_BYTES, "audio");
    if (!this.adapters.speechRecognition) throw new TerryCapabilityUnavailableError("voice_input");
    const transcript = await this.adapters.speechRecognition.transcribe(input, language);
    if (!transcript.text.trim()) throw new Error("TERRY_EMPTY_TRANSCRIPT: no speech was recognized.");
    return transcript;
  }

  async handleVoiceCommand<T>(
    input: TerryVoiceInput,
    dispatch: (command: string) => Promise<T>,
    language = "es",
  ): Promise<{ transcript: TerryTranscript; result: T }> {
    const transcript = await this.transcribeVoice(input, language);
    const result = await dispatch(transcript.text);
    return { transcript, result };
  }

  async speak(text: string, language = "es", voice?: string): Promise<TerryAudioOutput> {
    if (!text.trim()) throw new TypeError("TERRY_EMPTY_SPEECH: text must not be empty.");
    if (!this.adapters.speechSynthesis) throw new TerryCapabilityUnavailableError("voice_output");
    const audio = await this.adapters.speechSynthesis.synthesize(text, language, voice);
    if (!(audio.data instanceof Uint8Array) || audio.data.byteLength === 0) {
      throw new Error("TERRY_INVALID_AUDIO_OUTPUT: speech adapter returned empty audio.");
    }
    if (!AUDIO_MIME_TYPES.has(audio.mimeType)) {
      throw new Error(`TERRY_UNSUPPORTED_AUDIO_OUTPUT: unsupported MIME type '${audio.mimeType}'.`);
    }
    return audio;
  }
}
