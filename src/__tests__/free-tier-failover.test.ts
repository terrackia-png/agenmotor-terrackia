import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderRegistry, type ProviderConfig } from "../inference/provider-registry.js";
import { UnifiedInferenceClient } from "../inference/inference-client.js";

const local: ProviderConfig = {
  id: "local", name: "Local", baseUrl: "http://127.0.0.1:8080/v1",
  apiKeyEnvVar: "QWEN_API_KEY",
  models: [{ id: "qwen", tier: "fast", contextWindow: 8192, maxOutputTokens: 1024,
    costPerInputToken: 0, costPerOutputToken: 0, supportsTools: true, supportsVision: false, supportsStreaming: true }],
  maxRequestsPerMinute: 100, maxTokensPerMinute: 100000, priority: 1, enabled: true,
};
const freeCloud: ProviderConfig = {
  id: "gemini", name: "Gemini free", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
  apiKeyEnvVar: "GEMINI_API_KEY",
  models: [{ id: "gemini-3.1-flash-lite", tier: "fast", contextWindow: 1000000, maxOutputTokens: 8192,
    costPerInputToken: 0, costPerOutputToken: 0, supportsTools: true, supportsVision: true, supportsStreaming: true }],
  maxRequestsPerMinute: 10, maxTokensPerMinute: 100000, priority: 2, enabled: true, freeTierOnly: true,
};
const paidCloud: ProviderConfig = {
  ...freeCloud, id: "paid-cloud", apiKeyEnvVar: "PAID_CLOUD_KEY", freeTierOnly: true,
  models: [{ ...freeCloud.models[0], id: "paid-model", costPerInputToken: 0.1 }],
};

afterEach(() => vi.unstubAllEnvs());

describe("zero-cost provider failover policy", () => {
  it("keeps cloud providers disabled unless cloud failover is explicitly enabled", () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const registry = new ProviderRegistry([local, freeCloud]);
    registry.configureFreeTierFailover();
    expect(registry.getProviders().find((provider) => provider.id === "gemini")?.enabled).toBe(false);
  });

  it("enables only configured, credentialed, zero-cost free-tier providers after explicit opt-in", () => {
    vi.stubEnv("AGENMOTOR_CLOUD_PROVIDERS_ENABLED", "1");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("PAID_CLOUD_KEY", "test-key");
    const registry = new ProviderRegistry([local, freeCloud, paidCloud]);
    registry.configureFreeTierFailover();
    expect(registry.getProviders().map((provider) => [provider.id, provider.enabled])).toEqual([
      ["local", true], ["gemini", true], ["paid-cloud", false],
    ]);
    expect(registry.resolveCandidates("fast").map((candidate) => candidate.provider.id)).toEqual(["local", "gemini"]);
  });

  it("does not enable a free-tier provider without its API key", () => {
    vi.stubEnv("AGENMOTOR_CLOUD_PROVIDERS_ENABLED", "1");
    const registry = new ProviderRegistry([local, freeCloud]);
    registry.configureFreeTierFailover();
    expect(registry.getProviders().find((provider) => provider.id === "gemini")?.enabled).toBe(false);
  });

  it("keeps Qwen as primary while retaining eligible cloud fallbacks in cloud mode", () => {
    vi.stubEnv("AGENMOTOR_CLOUD_PROVIDERS_ENABLED", "1");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const registry = new ProviderRegistry([local, freeCloud]);
    registry.configureQwenLocalOnly(true);
    registry.configureFreeTierFailover();
    expect(registry.resolveCandidates("fast").map((candidate) => candidate.provider.id)).toEqual(["local", "gemini"]);
    expect(registry.getProviders().find((provider) => provider.id === "local")?.models[0].id)
      .toBe("Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf");
  });
});

describe("provider failover", () => {
  it("moves to the next provider when the first provider rejects its API key", async () => {
    const firstCreate = vi.fn().mockRejectedValue({ status: 401, message: "invalid API key" });
    const secondCreate = vi.fn().mockResolvedValue({
      choices: [{ message: { content: "fallback response" } }],
      usage: { prompt_tokens: 4, completion_tokens: 3, total_tokens: 7 },
    });
    const model = { id: "test-model", tier: "fast", contextWindow: 8192, maxOutputTokens: 1024,
      costPerInputToken: 0, costPerOutputToken: 0, supportsTools: true, supportsVision: false, supportsStreaming: true };
    const registry = {
      resolveCandidates: () => [
        { provider: { id: "primary" }, model, client: { chat: { completions: { create: firstCreate } } } },
        { provider: { id: "secondary" }, model, client: { chat: { completions: { create: secondCreate } } } },
      ],
      disableProvider: vi.fn(),
      enableProvider: vi.fn(),
    } as unknown as ProviderRegistry;
    const client = new UnifiedInferenceClient(registry);
    const result = await client.chat({ tier: "fast", messages: [{ role: "user", content: "hello" }] });
    expect(firstCreate).toHaveBeenCalledOnce();
    expect(secondCreate).toHaveBeenCalledOnce();
    expect(result.content).toBe("fallback response");
    expect(result.metadata.failedProviders).toEqual(["primary"]);
    expect(result.metadata.providerId).toBe("secondary");
  });
});
