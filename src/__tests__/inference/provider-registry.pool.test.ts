import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ProviderRegistry } from "../../inference/provider-registry.js";

const envKeys = [
  "GEMINI_API_KEY",
  "GROQ_API_KEY",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_AI_BASE_URL",
  "OPENAI_API_KEY",
  "TOGETHER_API_KEY",
] as const;

const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

afterEach(() => {
  for (const key of envKeys) {
    const value = originalEnv[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe("free AI provider pool defaults", () => {
  it("does not activate remote providers without credentials", () => {
    for (const key of envKeys) delete process.env[key];

    const registry = ProviderRegistry.fromConfig(path.join(os.tmpdir(), "missing-pool-config.json"));
    const providers = new Map(registry.getProviders().map((provider) => [provider.id, provider] as const));

    expect(providers.get("gemini")?.enabled).toBe(false);
    expect(providers.get("groq")?.enabled).toBe(false);
    expect(providers.get("cloudflare")?.enabled).toBe(false);
    expect(providers.get("openai")?.enabled).toBe(false);
    expect(providers.get("together")?.enabled).toBe(false);
    expect(registry.resolveCandidates("reasoning")).toHaveLength(0);
  });

  it("uses only configured free-tier credentials and keeps paid providers disabled", () => {
    for (const key of envKeys) delete process.env[key];
    process.env.GROQ_API_KEY = "test-groq-key";

    const registry = ProviderRegistry.fromConfig(path.join(os.tmpdir(), "missing-pool-config.json"));
    const candidates = registry.resolveCandidates("reasoning");

    expect(candidates.map((candidate) => candidate.provider.id)).toEqual(["groq"]);
    expect(candidates[0].model.id).toBe("openai/gpt-oss-120b");
    expect(registry.getProviders().find((provider) => provider.id === "openai")?.enabled).toBe(false);
  });

  it("hard-disables paid providers even when an overlay tries to enable them", () => {
    for (const key of envKeys) delete process.env[key];
    process.env.OPENAI_API_KEY = "test-paid-key";
    process.env.TOGETHER_API_KEY = "test-paid-key";

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agenmotor-paid-guard-"));
    const configPath = path.join(directory, "inference-providers.json");
    fs.writeFileSync(configPath, JSON.stringify({
      providers: [{ id: "openai", enabled: true }, { id: "together", enabled: true }],
    }), "utf8");

    try {
      const registry = ProviderRegistry.fromConfig(configPath);
      expect(registry.getProviders().find((provider) => provider.id === "openai")?.enabled).toBe(false);
      expect(registry.getProviders().find((provider) => provider.id === "together")?.enabled).toBe(false);
      expect(registry.resolveCandidates("reasoning")).toHaveLength(0);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("treats a provider config as an overlay so enabling Qwen preserves cloud fallbacks", () => {
    for (const key of envKeys) delete process.env[key];
    process.env.GROQ_API_KEY = "test-groq-key";

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "agenmotor-pool-"));
    const configPath = path.join(directory, "inference-providers.json");
    fs.writeFileSync(configPath, JSON.stringify({
      providers: [{ id: "local", enabled: true }],
    }), "utf8");

    try {
      const registry = ProviderRegistry.fromConfig(configPath);
      const providers = registry.getProviders();

      expect(providers.find((provider) => provider.id === "local")?.enabled).toBe(true);
      expect(providers.find((provider) => provider.id === "groq")?.enabled).toBe(true);
      expect(providers.find((provider) => provider.id === "gemini")?.enabled).toBe(false);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
