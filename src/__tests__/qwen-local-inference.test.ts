import { afterEach, describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import path from "node:path";
import { ProviderRegistry } from "../inference/provider-registry.js";

const previousCredits = process.env.AUTOMATON_CREDITS_BALANCE;
const previousTimeout = process.env.QWEN_REQUEST_TIMEOUT_MS;

afterEach(() => {
  if (previousCredits === undefined) {
    delete process.env.AUTOMATON_CREDITS_BALANCE;
  } else {
    process.env.AUTOMATON_CREDITS_BALANCE = previousCredits;
  }
  if (previousTimeout === undefined) {
    delete process.env.QWEN_REQUEST_TIMEOUT_MS;
  } else {
    process.env.QWEN_REQUEST_TIMEOUT_MS = previousTimeout;
  }
});

function createLocalRegistry(): ProviderRegistry {
  const configPath = path.join(tmpdir(), "agenmotor-qwen-provider-config-does-not-exist.json");
  const registry = ProviderRegistry.fromConfig(configPath);
  // E3.1: no default brain model; the test names one explicitly.
  registry.configureQwenLocalOnly({ TERRY_BRAIN_MODEL: "qwen3-30b-a3b-test" });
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
    expect(resolved.provider.baseUrl).toMatch(/127\.0\.0\.1:8080\/v1$/);
  });

  it("uses bounded local request timeouts and disables automatic retries", () => {
    delete process.env.QWEN_REQUEST_TIMEOUT_MS;
    const defaultClient = createLocalRegistry().resolveModel("reasoning").client;
    expect(defaultClient.timeout).toBe(120_000);
    expect(defaultClient.maxRetries).toBe(0);

    process.env.QWEN_REQUEST_TIMEOUT_MS = "999999";
    const cappedClient = createLocalRegistry().resolveModel("reasoning").client;
    expect(cappedClient.timeout).toBe(600_000);
    expect(cappedClient.maxRetries).toBe(0);
  });

  it("falls back to a safe timeout for invalid local timeout configuration", () => {
    process.env.QWEN_REQUEST_TIMEOUT_MS = "not-a-number";
    const client = createLocalRegistry().resolveModel("reasoning").client;
    expect(client.timeout).toBe(120_000);
  });
});
