import { describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import path from "node:path";
import { ProviderRegistry } from "../inference/provider-registry.js";

describe("legacy local Qwen inference is disabled", () => {
  it("does not register a local Qwen provider or loopback endpoint", () => {
    const configPath = path.join(tmpdir(), "agenmotor-qwen-provider-config-does-not-exist.json");
    const registry = ProviderRegistry.fromConfig(configPath);
    const providers = registry.getProviders();

    expect(providers.some((provider) => provider.id === "local")).toBe(false);
    expect(providers.some((provider) => /127\\.0\\.0\\.1:8080|localhost:8080/.test(provider.baseUrl))).toBe(false);
  });

  it("does not silently fall back to a local model for any inference tier", () => {
    const configPath = path.join(tmpdir(), "agenmotor-qwen-provider-config-does-not-exist.json");
    const registry = ProviderRegistry.fromConfig(configPath);

    for (const tier of ["reasoning", "fast", "cheap"] as const) {
      expect(registry.resolveCandidates(tier)).toEqual([]);
    }
  });
});
