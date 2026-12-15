import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderRegistry } from "../inference/provider-registry.js";

describe("Qwen local-only provider configuration", () => {
  // E3.1: there is no default brain model; every case sets one explicitly.
  beforeEach(() => {
    vi.stubEnv("TERRY_BRAIN_MODEL", "qwen-test-model");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("routes every inference tier to the local llama.cpp endpoint with no cloud fallback", () => {
    vi.stubEnv("QWEN_BASE_URL", "http://127.0.0.1:8080");
    vi.stubEnv("QWEN_MODEL", "qwen-test-model");

    const registry = new ProviderRegistry([]);
    registry.configureQwenLocalOnly();

    const providers = registry.getProviders();
    expect(providers).toHaveLength(1);
    expect(providers[0]).toMatchObject({
      id: "local",
      enabled: true,
      baseUrl: "http://127.0.0.1:8080/v1",
    });

    for (const tier of ["reasoning", "fast", "cheap"] as const) {
      const candidates = registry.resolveCandidates(tier);
      expect(candidates).toHaveLength(1);
      expect(candidates[0]?.provider.id).toBe("local");
      expect(candidates[0]?.model.id).toBe("qwen-test-model");
    }
  });

  it("disables every configured remote provider when local-only mode is applied", () => {
    const registry = new ProviderRegistry([
      {
        id: "cloud-test",
        name: "Cloud test",
        baseUrl: "https://example.invalid/v1",
        apiKeyEnvVar: "CLOUD_TEST_KEY",
        models: [{
          id: "cloud-model",
          tier: "reasoning",
          contextWindow: 8192,
          maxOutputTokens: 1024,
          costPerInputToken: 1,
          costPerOutputToken: 1,
          supportsTools: true,
          supportsVision: false,
          supportsStreaming: true,
        }],
        maxRequestsPerMinute: 10,
        maxTokensPerMinute: 1000,
        priority: 1,
        enabled: true,
      },
    ]);

    registry.configureQwenLocalOnly();

    expect(registry.getProviders().filter((provider) => provider.enabled).map((provider) => provider.id))
      .toEqual(["local"]);
    expect(registry.resolveCandidates("reasoning").map((candidate) => candidate.provider.id))
      .toEqual(["local"]);
  });

  it.each([
    "https://api.attacker.example/v1",
    "http://192.168.1.25:8080/v1",
    "ftp://127.0.0.1:8080/v1",
    "http://localhost.attacker.example/v1",
    "http://user:pass@127.0.0.1:8080/v1",
    "http://127.0.0.1:8080/custom",
  ])("rejects a non-loopback or unsafe Qwen endpoint: %s", (baseUrl) => {
    vi.stubEnv("QWEN_BASE_URL", baseUrl);
    const registry = new ProviderRegistry([]);
    expect(() => registry.configureQwenLocalOnly()).toThrow(/TERRY_BRAIN_BASE_URL (must|is not a valid URL)/);
  });

  it("accepts IPv6 loopback for the local Qwen server", () => {
    vi.stubEnv("QWEN_BASE_URL", "http://[::1]:8080/v1");
    const registry = new ProviderRegistry([]);
    registry.configureQwenLocalOnly();
    expect(registry.getProviders()[0]?.baseUrl).toBe("http://[::1]:8080/v1");
  });
});
