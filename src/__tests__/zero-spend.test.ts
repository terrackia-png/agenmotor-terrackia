/**
 * E3.5: the provider registry refuses paid providers at startup (zero spend, AGENTS.md rule 1).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderRegistry } from "../inference/provider-registry.js";
import {
  assertNoPaidProvidersConfigured,
  assertZeroSpendRegistry,
  paidApiKeysInEnv,
  PaidProviderError,
  paidProviderReason,
} from "../inference/zero-spend.js";

const MODEL = "terry-brain";
const freeModel = { id: MODEL, tier: "fast" as const, contextWindow: 8192, maxOutputTokens: 4096, costPerInputToken: 0, costPerOutputToken: 0, supportsTools: true, supportsVision: false, supportsStreaming: true };

function registryFromFile(providers: unknown[]): ProviderRegistry {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zero-spend-"));
  const file = path.join(dir, "inference-providers.json");
  fs.writeFileSync(file, JSON.stringify({ providers }));
  try {
    return ProviderRegistry.fromConfig(file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("paidProviderReason", () => {
  it.each([
    ["openai", "https://api.openai.com/v1"],
    ["anthropic", "https://api.anthropic.com/v1"],
    ["openrouter", "https://openrouter.ai/api/v1"],
    ["groq", "https://api.groq.com/openai/v1"],
    ["together", "https://api.together.xyz/v1"],
  ])("flags the paid API '%s'", (id, baseUrl) => {
    expect(paidProviderReason({ id, baseUrl, models: [freeModel] })).toMatch(/paid API/);
  });

  it("flags a renamed provider that points at a paid host", () => {
    expect(paidProviderReason({ id: "my-proxy", baseUrl: "https://eu.api.openai.com/v1", models: [freeModel] })).toMatch(/api\.openai\.com/);
    expect(paidProviderReason({ id: "x", baseUrl: "https://openrouter.ai/api/v1", models: [freeModel] })).toMatch(/paid API/);
  });

  it("flags any provider with a non-zero token cost", () => {
    expect(paidProviderReason({ id: "custom", baseUrl: "http://127.0.0.1:9000/v1", models: [{ ...freeModel, costPerOutputToken: 0.1 }] })).toMatch(/non-zero token cost/);
  });

  it("does not flag TERRY's brain (local or brain-kaggle) at cost 0", () => {
    expect(paidProviderReason({ id: "local", baseUrl: "http://127.0.0.1:8080/v1", models: [freeModel] })).toBeNull();
    expect(paidProviderReason({ id: "kaggle", baseUrl: "https://qwen-test.example.org/v1", models: [freeModel] })).toBeNull();
  });
});

describe("assertNoPaidProvidersConfigured (startup)", () => {
  it("passes with the default registry: the built-in paid entries are disabled", () => {
    expect(() => assertNoPaidProvidersConfigured(ProviderRegistry.fromConfig("does-not-exist.json").getProviders(), null)).not.toThrow();
  });

  it("refuses an enabled paid provider in inference-providers.json", () => {
    const registry = registryFromFile([{ id: "openai", enabled: true, models: [{ id: "gpt-4.1-mini", tier: "fast" }] }]);
    expect(() => assertNoPaidProvidersConfigured(registry.getProviders(), null)).toThrow(PaidProviderError);
    expect(() => assertNoPaidProvidersConfigured(registry.getProviders(), null)).toThrow(/'openai' is a paid API and is enabled/);
  });

  it("refuses a disguised paid provider (other id, paid host)", () => {
    const registry = registryFromFile([{ id: "free-llm", enabled: true, baseUrl: "https://api.anthropic.com/v1", apiKeyEnvVar: "X", models: [{ id: "claude", tier: "fast", costPerInputToken: 0, costPerOutputToken: 0 }] }]);
    expect(() => assertNoPaidProvidersConfigured(registry.getProviders(), null)).toThrow(/api\.anthropic\.com/);
  });

  it("ignores a paid provider that is present but disabled", () => {
    const registry = registryFromFile([{ id: "openai", enabled: false, models: [{ id: "gpt-4.1-mini", tier: "fast" }] }]);
    expect(() => assertNoPaidProvidersConfigured(registry.getProviders(), null)).not.toThrow();
  });

  it("refuses paid API keys stored in the runtime config (agenmotor.json), without printing their values", () => {
    const secret = "sk-test-not-real-123456";
    let message = "";
    try {
      assertNoPaidProvidersConfigured([], { openaiApiKey: secret, anthropicApiKey: "sk-ant-not-real" });
    } catch (error) {
      expect(error).toBeInstanceOf(PaidProviderError);
      message = (error as Error).message;
    }
    expect(message).toMatch(/'openaiApiKey' is set/);
    expect(message).toMatch(/'anthropicApiKey' is set/);
    expect(message).not.toContain(secret);
    expect(message).not.toContain("sk-ant-not-real");
  });
});

describe("assertZeroSpendRegistry (after the brain profile)", () => {
  it("passes for brain-local and brain-kaggle", () => {
    const local = ProviderRegistry.fromConfig("does-not-exist.json");
    local.configureBrain({ TERRY_BRAIN_MODEL: MODEL });
    expect(() => assertZeroSpendRegistry(local.getProviders())).not.toThrow();
    const kaggle = ProviderRegistry.fromConfig("does-not-exist.json");
    kaggle.configureBrain({ TERRY_BRAIN_PROFILE: "kaggle", TERRY_BRAIN_MODEL: MODEL, TERRY_BRAIN_REMOTE_URL: "https://qwen-test.example.org", TERRY_BRAIN_REMOTE_API_KEY: "k" }, { allowedRemoteHosts: ["qwen-test.example.org"] });
    expect(() => assertZeroSpendRegistry(kaggle.getProviders())).not.toThrow();
  });

  it("configureBrain disables a paid provider even if the file enabled it", () => {
    const registry = registryFromFile([
      { id: "openai", enabled: true, models: [{ id: "gpt-4.1-mini", tier: "fast" }] },
      { id: "local", enabled: true, baseUrl: "http://127.0.0.1:8080/v1", apiKeyEnvVar: "QWEN_API_KEY", models: [{ id: MODEL, tier: "fast" }] },
    ]);
    registry.configureBrain({ TERRY_BRAIN_MODEL: MODEL });
    expect(registry.listConfiguredProviders().map((p) => p.id)).toEqual(["local"]);
    expect(() => assertZeroSpendRegistry(registry.getProviders())).not.toThrow();
  });

  it("refuses anything enabled that is not TERRY's brain", () => {
    expect(() => assertZeroSpendRegistry([{ id: "openai", baseUrl: "https://api.openai.com/v1", models: [freeModel], enabled: true }])).toThrow(/found: openai/);
    expect(() => assertZeroSpendRegistry([{ id: "local", baseUrl: "http://127.0.0.1:8080/v1", models: [{ ...freeModel, costPerInputToken: 1 }], enabled: true }])).toThrow(/found: local/);
  });
});

describe("paidApiKeysInEnv", () => {
  it("lists names only, never values", () => {
    const found = paidApiKeysInEnv({ OPENAI_API_KEY: "sk-x", ANTHROPIC_API_KEY: " ", GROQ_API_KEY: "g" });
    expect(found).toEqual(["OPENAI_API_KEY", "GROQ_API_KEY"]);
  });
});
