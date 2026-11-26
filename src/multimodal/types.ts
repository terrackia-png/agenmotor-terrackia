/** Multimodal contracts for Terry. These interfaces are provider-neutral. */
export type TerryImageMimeType = "image/png" | "image/jpeg" | "image/webp";
export type TerryAudioMimeType =
  | "audio/wav"
  | "audio/mpeg"
  | "audio/mp4"
  | "audio/webm"
  | "audio/ogg"
  | "audio/flac";

export interface TerryMediaInput<TMime extends string> {
  mimeType: TMime;
  data: Uint8Array;
  fileName?: string;
}

export type TerryImageInput = TerryMediaInput<TerryImageMimeType>;
export type TerryVoiceInput = TerryMediaInput<TerryAudioMimeType>;

export interface TerryImageAnalysis {
  description: string;
  model?: string;
  provider?: string;
}

export interface TerryTranscript {
  text: string;
  language?: string;
  durationMs?: number;
}

export interface TerryAudioOutput {
  mimeType: TerryAudioMimeType;
  data: Uint8Array;
  sampleRateHz?: number;
}

export interface TerryImageUnderstandingAdapter {
  readonly id: string;
  analyzeImage(input: TerryImageInput, prompt?: string): Promise<TerryImageAnalysis>;
}

export interface TerrySpeechRecognitionAdapter {
  readonly id: string;
  transcribe(input: TerryVoiceInput, language?: string): Promise<TerryTranscript>;
}

export interface TerrySpeechSynthesisAdapter {
  readonly id: string;
  synthesize(text: string, language?: string, voice?: string): Promise<TerryAudioOutput>;
}

export interface TerryMultimodalAdapters {
  image?: TerryImageUnderstandingAdapter;
  speechRecognition?: TerrySpeechRecognitionAdapter;
  speechSynthesis?: TerrySpeechSynthesisAdapter;
}

export interface TerryMultimodalCapabilities {
  imageInput: boolean;
  voiceInput: boolean;
  voiceOutput: boolean;
}
