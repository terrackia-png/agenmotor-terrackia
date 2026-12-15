import { describe, it, expect, beforeEach, vi } from "vitest";
import { ProviderRegistry } from "../../inference/provider-registry.js";
import { deepCloneProvider } from "../../inference/provider-registry.js";

// Mock environment variables
const originalEnv = process.env;

beforeEach(() => {
  // Reset environment variables before each test
  process.env = { ...originalEnv };
});

// Test 1: Verificar que la configuración local de Qwen se selecciona como proveedor OpenAI-compatible
describe("ProviderRegistry - Qwen Local Configuration", () => {
  it("should select Qwen as OpenAI-compatible provider when QWEN_BASE_URL is set", () => {
    // Set environment variables
    process.env.QWEN_BASE_URL = "http://qwen.example.com/v1";
    process.env.QWEN_API_KEY = "test-key";
    process.env.QWEN_MODEL = "qwen3-30b-a3b";

    // Create registry with mock config
    const registry = ProviderRegistry.fromConfig("mock-config-path");

    // Check if Qwen provider is present and active
    const qwenProvider = registry.getProviders().find(p => p.id === "qwen");
    expect(qwenProvider).toBeDefined();
    expect(qwenProvider?.enabled).toBe(true);

    // Check if it's selected as preferred provider for all tiers
    const tierDefaults = registry["tierDefaults"];
    expect(tierDefaults.reasoning.preferredProvider).toBe("qwen");
    expect(tierDefaults.fast.preferredProvider).toBe("qwen");
    expect(tierDefaults.cheap.preferredProvider).toBe("qwen");
  });

  it("should not activate Conway in silent mode when local mode is strict", () => {
    // Set environment variables
    process.env.QWEN_BASE_URL = "http://qwen.example.com/v1";
    process.env.QWEN_API_KEY = "test-key";
    process.env.QWEN_MODEL = "qwen3-30b-a3b";
    process.env.CONWAY_API_URL = "http://conway.example.com/v1";
    process.env.CONWAY_API_KEY = "conway-key";

    // Create registry with mock config
    const registry = ProviderRegistry.fromConfig("mock-config-path");

    // Check if Conway is not selected as preferred provider
    const tierDefaults = registry["tierDefaults"];
    expect(tierDefaults.reasoning.preferredProvider).not.toBe("conway");
    expect(tierDefaults.fast.preferredProvider).not.toBe("conway");
    expect(tierDefaults.cheap.preferredProvider).not.toBe("conway");

    // Check if Conway is not in fallback order
    expect(tierDefaults.reasoning.fallbackOrder).not.includes("conway");
    expect(tierDefaults.fast.fallbackOrder).not.includes("conway");
    expect(tierDefaults.cheap.fallbackOrder).not.includes("conway");
  });
});
