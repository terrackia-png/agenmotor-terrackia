import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderRegistry } from "../../inference/provider-registry.js";

afterEach(() => vi.unstubAllEnvs());

describe("Qwen remote endpoint normalization", () => {
  it("normalizes a trailing /v1/ suffix without duplicating the API path", () => {
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "https://qwen.example.trycloudflare.com/v1/");
    vi.stubEnv("QWEN_REMOTE_API_KEY", "test-secret");
    vi.stubEnv("QWEN_MODEL", "qwen3-30b-a3b");
    const registry = ProviderRegistry.fromConfig("/tmp/terrackia-qwen-provider-normalized.json");
    registry.configureQwenRemote();
    expect(registry.getProviders().find((provider) => provider.id === "qwen-kaggle")?.baseUrl)
      .toBe("https://qwen.example.trycloudflare.com/v1");
  });

  it("preserves a nested tunnel path while normalizing the /v1 suffix", () => {
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "https://relay.example.com/qwen/bridge/v1/");
    vi.stubEnv("QWEN_REMOTE_API_KEY", "test-secret");
    const registry = ProviderRegistry.fromConfig("/tmp/terrackia-qwen-provider-nested-path.json");
    registry.configureQwenRemote();
    expect(registry.getProviders().find((provider) => provider.id === "qwen-kaggle")?.baseUrl)
      .toBe("https://relay.example.com/qwen/bridge/v1");
  });

  it("rejects query strings and fragments on the remote endpoint URL", () => {
    vi.stubEnv("QWEN_REMOTE_API_KEY", "test-secret");
    for (const url of [
      "https://qwen.example.com?token=embedded",
      "https://qwen.example.com#credential-fragment",
    ]) {
      vi.stubEnv("QWEN_REMOTE_BASE_URL", url);
      const registry = ProviderRegistry.fromConfig("/tmp/terrackia-qwen-provider-url-secrets.json");
      expect(() => registry.configureQwenRemote()).toThrow(/public HTTPS hostname/);
    }
  });
  it("uses the Kaggle Qwen model id only as a fallback when discovery is not supplied", () => {
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "https://qwen.example.trycloudflare.com");
    vi.stubEnv("QWEN_REMOTE_API_KEY", "test-secret");
    vi.stubEnv("QWEN_MODEL", "");
    const registry = ProviderRegistry.fromConfig("/tmp/terrackia-qwen-provider-default-model.json");
    registry.configureQwenRemote();
    expect(registry.getProviders().find((provider) => provider.id === "qwen-kaggle")?.models[0]?.id)
      .toBe("qwen3-30b-a3b");
  });

});
