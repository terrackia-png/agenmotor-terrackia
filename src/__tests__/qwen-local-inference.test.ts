import { afterEach, describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import path from "node:path";
import { ProviderRegistry } from "../inference/provider-registry.js";

const previousCredits = process.env.AUTOMATON_CREDITS_BALANCE;

afterEach(() => {
  if (previousCredits === undefined) {
    delete process.env.AUTOMATON_CREDITS_BALANCE;
  } else {
    process.env.AUTOMATON_CREDITS_BALANCE = previousCredits;
  }
});

function createLocalRegistry(): ProviderRegistry {
  const configPath = path.join(tmpdir(), "agenmotor-qwen-provider-config-does-not-exist.json");
  const registry = ProviderRegistry.fromConfig(configPath);
  registry.configureQwenLocalOnly();
  return registry;
}

describe("Qwen local inference provider", () => {
  it("forces every inference tier to the zero-cost local provider", () => {
    const registry = createLocalRegistry();

    for (const tier of ["reasoning", "fast", "cheap"] as const) {
      const candidates = registry.resolveCandidates(tier);
      expect(candidates.map((candidate) => candidate.provider.id)).toEqual(["local"]);
      expect(candidates[0].model.costPerInputToken).toBe(0);
      expect(candidates[0].model.costPerOutputToken).toBe(0);
    }

    expect(registry.getProviders().filter((provider) => provider.enabled).map((provider) => provider.id))
      .toEqual(["local"]);
  });

  it("keeps local Qwen available when Conway credits are exhausted", () => {
    process.env.AUTOMATON_CREDITS_BALANCE = "0";

    const resolved = createLocalRegistry().resolveModel("reasoning");

    expect(resolved.provider.id).toBe("local");
    expect(resolved.provider.baseUrl).toMatch(/127\\.0\\.0\\.1:8080\\/v1$/);
  });
});
