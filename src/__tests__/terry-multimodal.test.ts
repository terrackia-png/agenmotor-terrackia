import { describe, expect, it, vi } from "vitest";
import {
  TerryCapabilityUnavailableError,
  TerryMultimodal,
} from "../multimodal/index.js";
import type { TerryImageInput, TerryVoiceInput } from "../multimodal/types.js";

const image: TerryImageInput = { mimeType: "image/png", data: new Uint8Array([1, 2, 3]) };
const voice: TerryVoiceInput = { mimeType: "audio/wav", data: new Uint8Array([1, 2, 3]) };

describe("Terry multimodal foundation", () => {
  it("reports unavailable adapters without pretending the text model can see or hear", async () => {
    const multimodal = new TerryMultimodal();
    expect(multimodal.getCapabilities()).toEqual({
      imageInput: false, voiceInput: false, voiceOutput: false,
    });
    await expect(multimodal.understandImage(image)).rejects.toBeInstanceOf(TerryCapabilityUnavailableError);
    await expect(multimodal.transcribeVoice(voice)).rejects.toBeInstanceOf(TerryCapabilityUnavailableError);
    await expect(multimodal.speak("Hola")).rejects.toBeInstanceOf(TerryCapabilityUnavailableError);
  });

  it("passes image input to the injected vision adapter", async () => {
    const analyzeImage = vi.fn().mockResolvedValue({ description: "Un gato" });
    const multimodal = new TerryMultimodal({ image: { id: "test-vision", analyzeImage } });
    await expect(multimodal.understandImage(image, "Describe la imagen")).resolves.toEqual({ description: "Un gato" });
    expect(analyzeImage).toHaveBeenCalledWith(image, "Describe la imagen");
  });

  it("transcribes Spanish voice commands and dispatches the recognized text", async () => {
    const transcribe = vi.fn().mockResolvedValue({ text: "Revisá las tareas", language: "es" });
    const dispatch = vi.fn().mockResolvedValue("ok");
    const multimodal = new TerryMultimodal({
      speechRecognition: { id: "test-stt", transcribe },
    });
    const result = await multimodal.handleVoiceCommand(voice, dispatch);
    expect(transcribe).toHaveBeenCalledWith(voice, "es");
    expect(dispatch).toHaveBeenCalledWith("Revisá las tareas");
    expect(result.result).toBe("ok");
  });

  it("rejects unsupported and oversized media before calling adapters", async () => {
    const analyzeImage = vi.fn();
    const multimodal = new TerryMultimodal({ image: { id: "test-vision", analyzeImage } });
    await expect(multimodal.understandImage({
      mimeType: "image/gif" as "image/png", data: new Uint8Array([1]),
    })).rejects.toThrow("TERRY_UNSUPPORTED_MEDIA");
    await expect(multimodal.understandImage({
      mimeType: "image/png", data: new Uint8Array(15 * 1024 * 1024 + 1),
    })).rejects.toThrow("TERRY_MEDIA_TOO_LARGE");
    expect(analyzeImage).not.toHaveBeenCalled();
  });

  it("returns synthesized Spanish audio from the injected TTS adapter", async () => {
    const synthesize = vi.fn().mockResolvedValue({
      mimeType: "audio/wav", data: new Uint8Array([4, 5, 6]),
    });
    const multimodal = new TerryMultimodal({
      speechSynthesis: { id: "test-tts", synthesize },
    });
    const output = await multimodal.speak("Hola, soy Terry", "es", "terry");
    expect(synthesize).toHaveBeenCalledWith("Hola, soy Terry", "es", "terry");
    expect(output.data.byteLength).toBe(3);
  });
});
