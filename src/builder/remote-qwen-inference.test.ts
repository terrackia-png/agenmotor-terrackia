import { afterEach, describe, expect, it, vi } from "vitest";
import { createRemoteQwenInference } from "./remote-qwen-inference.js";

afterEach(() => vi.unstubAllEnvs());

describe("remote Kaggle Qwen inference configuration", () => {
  it("fails closed when the remote endpoint is missing", () => {
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "");
    vi.stubEnv("QWEN_REMOTE_API_KEY", "test-secret");
    expect(() => createRemoteQwenInference()).toThrow(/QWEN_REMOTE_BASE_URL is required/);
  });

  it("fails closed when the bearer key is missing", () => {
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "https://qwen.example.trycloudflare.com");
    vi.stubEnv("QWEN_REMOTE_API_KEY", "");
    expect(() => createRemoteQwenInference()).toThrow(/QWEN_REMOTE_API_KEY is required/);
  });

  it("rejects HTTP and loopback endpoints", () => {
    vi.stubEnv("QWEN_REMOTE_API_KEY", "test-secret");
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "http://qwen.example.com");
    expect(() => createRemoteQwenInference()).toThrow(/public HTTPS hostname/);
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "https://192.168.1.20:8000");
    expect(() => createRemoteQwenInference()).toThrow(/public HTTPS hostname/);
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "https://127.0.0.1:8000");
    expect(() => createRemoteQwenInference()).toThrow(/public HTTPS hostname/);
  });

  it("accepts an authenticated public HTTPS endpoint without making a request", () => {
    vi.stubEnv("QWEN_REMOTE_API_KEY", "test-secret");
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "https://qwen.example.trycloudflare.com");
    expect(createRemoteQwenInference()).toBeDefined();
  });
});
