import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderRegistry } from "../../inference/provider-registry.js";

afterEach(() => vi.unstubAllEnvs());

describe("shared Kaggle Qwen provider", () => {
  it("routes all inference tiers exclusively to the authenticated remote Qwen endpoint", () => {
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "https://qwen.example.trycloudflare.com/v1");
    vi.stubEnv("QWEN_REMOTE_API_KEY", "test-secret");
    vi.stubEnv("QWEN_MODEL", "qwen3-30b-a3b");
    vi.stubEnv("AUTOMATON_CREDITS_BALANCE", "0");
    vi.stubEnv("TERRACKIA_LOCAL_ONLY", "true");

    const registry = ProviderRegistry.fromConfig("/tmp/terrackia-qwen-provider-does-not-exist.json");
    registry.configureQwenRemote();
    expect(process.env.TERRACKIA_LOCAL_ONLY).toBe("true");

    const enabled = registry.getProviders().filter((provider) => provider.enabled);
    expect(enabled).toHaveLength(1);
    expect(enabled[0].id).toBe("qwen-kaggle");
    expect(enabled[0].baseUrl).toBe("https://qwen.example.trycloudflare.com/v1");
    expect(enabled[0].apiKeyEnvVar).toBe("QWEN_REMOTE_API_KEY");

    for (const tier of ["reasoning", "fast", "cheap"] as const) {
      const resolved = registry.resolveModel(tier);
      expect(resolved.provider.id).toBe("qwen-kaggle");
      expect(resolved.model.id).toBe("qwen3-30b-a3b");
    }
  });

  it("fails closed when the remote URL or key is missing", () => {
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "");
    vi.stubEnv("QWEN_REMOTE_API_KEY", "test-secret");
    const missingUrl = ProviderRegistry.fromConfig("/tmp/terrackia-qwen-provider-no-url.json");
    expect(() => missingUrl.configureQwenRemote()).toThrow(/QWEN_REMOTE_BASE_URL is required/);

    vi.stubEnv("QWEN_REMOTE_BASE_URL", "https://qwen.example.trycloudflare.com");
    vi.stubEnv("QWEN_REMOTE_API_KEY", "");
    const missingKey = ProviderRegistry.fromConfig("/tmp/terrackia-qwen-provider-no-key.json");
    expect(() => missingKey.configureQwenRemote()).toThrow(/QWEN_REMOTE_API_KEY is required/);
  });

  it("rejects local, non-HTTPS and credential-bearing endpoints", () => {
    vi.stubEnv("QWEN_REMOTE_API_KEY", "test-secret");
    for (const url of [
      "http://qwen.example.com",
      "http://127.0.0.1:8080",
      "https://localhost",
      "https://user:pass@qwen.example.com",
      "https://qwen.example.com:8443",
      "https://qwen.example.com?token=embedded",
      "https://qwen.example.com#credential-fragment",
    ]) {
      vi.stubEnv("QWEN_REMOTE_BASE_URL", url);
      const registry = ProviderRegistry.fromConfig("/tmp/terrackia-qwen-provider-invalid.json");
      expect(() => registry.configureQwenRemote()).toThrow(/public HTTPS hostname/);
    }
  });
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

});
