/**
 * E3.1: TERRY's brain is configured by role, with no default model, loopback only,
 * and never a Qwen3-Coder model.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BrainConfigError,
  brainFamilyWarning,
  checkBrainModel,
  DEFAULT_BRAIN_BASE_URL,
  describeBrainEndpoint,
  isAllowedRemoteBrainHost,
  normalizeRemoteBrainBaseUrl,
  REMOTE_BRAIN_ALLOWED_HOSTS,
  resolveBrainConfig,
  resolveBrainProfile,
} from "../inference/brain-config.js";
import { ProviderRegistry } from "../inference/provider-registry.js";
import { deprecatedNamesUsed, resetDeprecationWarningsForTests } from "../runtime/legacy-names.js";

const MODEL = "C:/llama.cpp/models/Qwen3-30B-A3B-Instruct-2507-Q4_K_M.gguf";

beforeEach(() => resetDeprecationWarningsForTests());
afterEach(() => resetDeprecationWarningsForTests());

describe("resolveBrainConfig", () => {
  it("refuses to resolve without TERRY_BRAIN_MODEL and explains why (no default model)", () => {
    expect(() => resolveBrainConfig({})).toThrow(BrainConfigError);
    expect(() => resolveBrainConfig({})).toThrow(/TERRY_BRAIN_MODEL is not set.*no default brain model/);
  });

  it("defaults to the brain-local loopback URL when only the model is set", () => {
    expect(resolveBrainConfig({ TERRY_BRAIN_MODEL: MODEL })).toEqual({
      profile: "local",
      baseUrl: DEFAULT_BRAIN_BASE_URL,
      model: MODEL,
      apiKeyEnvVar: "QWEN_API_KEY",
    });
    expect(DEFAULT_BRAIN_BASE_URL).toBe("http://127.0.0.1:8080/v1");
  });

  it("normalises loopback URLs to /v1", () => {
    for (const url of ["http://127.0.0.1:8080", "http://localhost:8080/", "http://[::1]:8080/v1"]) {
      expect(resolveBrainConfig({ TERRY_BRAIN_BASE_URL: url, TERRY_BRAIN_MODEL: MODEL }).baseUrl).toMatch(/\/v1$/);
    }
  });

  it.each([
    "https://example.trycloudflare.com/v1",
    "http://10.0.0.5:8080/v1",
    "http://user:pass@127.0.0.1:8080/v1",
    "http://127.0.0.1:8080/custom",
    "not a url",
  ])("rejects a non-loopback or unsafe base URL: %s", (url) => {
    expect(() => resolveBrainConfig({ TERRY_BRAIN_BASE_URL: url, TERRY_BRAIN_MODEL: MODEL })).toThrow(BrainConfigError);
  });

  it.each([
    "Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf",
    "C:/llama.cpp/models/Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf",
    "qwen3-coder",
  ])("never accepts Qwen3-Coder as the brain: %s", (model) => {
    expect(() => resolveBrainConfig({ TERRY_BRAIN_MODEL: model })).toThrow(/not TERRY's brain/);
  });

  it("reads the deprecated QWEN_* names with a deprecation warning", () => {
    const config = resolveBrainConfig({ QWEN_BASE_URL: "http://127.0.0.1:9000", QWEN_MODEL: MODEL });
    expect(config).toMatchObject({ baseUrl: "http://127.0.0.1:9000/v1", model: MODEL });
    expect(deprecatedNamesUsed().sort()).toEqual(["QWEN_BASE_URL", "QWEN_MODEL"]);
  });

  it("prefers TERRY_BRAIN_* over the deprecated names, without warnings", () => {
    const config = resolveBrainConfig({ TERRY_BRAIN_MODEL: MODEL, QWEN_MODEL: "other" });
    expect(config.model).toBe(MODEL);
    expect(deprecatedNamesUsed()).toEqual([]);
  });
});

describe("checkBrainModel", () => {
  const config = { baseUrl: DEFAULT_BRAIN_BASE_URL, model: MODEL, apiKeyEnvVar: "QWEN_API_KEY" };
  const respond = (body: unknown, status = 200) =>
    (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("ok when /v1/models lists the configured id", async () => {
    const result = await checkBrainModel(config, { fetchImpl: respond({ data: [{ id: MODEL }] }) });
    expect(result).toEqual({ status: "ok", available: [MODEL] });
  });

  it("mismatch when the server serves another id", async () => {
    const result = await checkBrainModel(config, { fetchImpl: respond({ data: [{ id: "other.gguf" }] }) });
    expect(result).toEqual({ status: "mismatch", available: ["other.gguf"] });
  });

  it("unreachable (not an error) when the server is down or answers non-2xx", async () => {
    const down = (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch;
    expect((await checkBrainModel(config, { fetchImpl: down })).status).toBe("unreachable");
    expect((await checkBrainModel(config, { fetchImpl: respond({}, 503) })).status).toBe("unreachable");
  });

  it("calls only the configured loopback server and sends the key only when set", async () => {
    const calls: Array<{ url: string; auth?: string }> = [];
    const spy = (async (url: string, init?: RequestInit) => {
      calls.push({ url, auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
      return new Response(JSON.stringify({ data: [{ id: MODEL }] }));
    }) as unknown as typeof fetch;
    await checkBrainModel(config, { fetchImpl: spy, env: {} });
    await checkBrainModel(config, { fetchImpl: spy, env: { QWEN_API_KEY: "k" } });
    expect(calls).toEqual([
      { url: "http://127.0.0.1:8080/v1/models", auth: undefined },
      { url: "http://127.0.0.1:8080/props", auth: undefined },
      { url: "http://127.0.0.1:8080/v1/models", auth: "Bearer k" },
      { url: "http://127.0.0.1:8080/props", auth: "Bearer k" },
    ]);
  });

  it("reports the GGUF path behind an --alias id (llama-server /props)", async () => {
    const aliased = { ...config, model: "terry-brain" };
    const spy = (async (url: string) => new Response(JSON.stringify(
      url.endsWith("/props") ? { model_alias: "terry-brain", model_path: MODEL } : { data: [{ id: "terry-brain" }] },
    ))) as unknown as typeof fetch;
    expect(await checkBrainModel(aliased, { fetchImpl: spy })).toEqual({ status: "ok", available: ["terry-brain"], modelPath: MODEL });
  });
});

describe("brainFamilyWarning", () => {
  it.each([
    MODEL,
    "C:/llama.cpp/models/Qwen3-30B-A3B-Q4_K_M.gguf",
    "qwen3-30b-a3b",
  ])("no warning for the Qwen3-30B-A3B family: %s", (model) => {
    expect(brainFamilyWarning(model)).toBeNull();
  });

  it.each([
    "C:/llama.cpp/models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    "terry-brain",
  ])("warns (does not throw) for other models: %s", (model) => {
    expect(brainFamilyWarning(model)).toMatch(/does not look like a Qwen3-30B-A3B model.*test bench/);
  });
});

describe("ProviderRegistry with the brain-local profile", () => {
  it("routes every tier to the configured loopback brain and nothing else", () => {
    const registry = ProviderRegistry.fromConfig("does-not-exist.json");
    registry.configureQwenLocalOnly({ TERRY_BRAIN_MODEL: MODEL });
    const configured = registry.listConfiguredProviders();
    expect(configured).toEqual([{ id: "local", baseUrl: "http://127.0.0.1:8080/v1", modelId: MODEL }]);
    for (const tier of ["reasoning", "fast", "cheap"] as const) {
      expect(registry.resolveModel(tier).provider.id).toBe("local");
      expect(registry.resolveModel(tier).model.id).toBe(MODEL);
    }
  });

  it("refuses the local-only profile without a model", () => {
    const registry = ProviderRegistry.fromConfig("does-not-exist.json");
    expect(() => registry.configureQwenLocalOnly({})).toThrow(/TERRY_BRAIN_MODEL is not set/);
  });

  it("no longer routes to a remote endpoint just because QWEN_BASE_URL and QWEN_API_KEY are set", () => {
    const saved = { url: process.env.QWEN_BASE_URL, key: process.env.QWEN_API_KEY };
    process.env.QWEN_BASE_URL = "https://example.trycloudflare.com/v1";
    process.env.QWEN_API_KEY = "test-key";
    try {
      const registry = ProviderRegistry.fromConfig("does-not-exist.json");
      expect(registry.listConfiguredProviders().map((p) => p.id)).not.toContain("qwen");
      expect(registry.listConfiguredProviders().every((p) => !p.baseUrl.includes("trycloudflare"))).toBe(true);
    } finally {
      if (saved.url === undefined) delete process.env.QWEN_BASE_URL; else process.env.QWEN_BASE_URL = saved.url;
      if (saved.key === undefined) delete process.env.QWEN_API_KEY; else process.env.QWEN_API_KEY = saved.key;
    }
  });
});

/* E3.4: brain-kaggle profile (tests and evaluation only), off by default. */
const REMOTE = "https://qwen-test.example.org";
const KEY = "test-remote-key-not-real";
/** The real closed list is empty (task 6): these tests inject the test host. */
const ALLOW = { allowedRemoteHosts: ["qwen-test.example.org"] };

describe("TERRY_BRAIN_PROFILE", () => {
  it("defaults to local; accepts local and kaggle (case-insensitive); rejects anything else", () => {
    expect(resolveBrainProfile({})).toBe("local");
    expect(resolveBrainProfile({ TERRY_BRAIN_PROFILE: " " })).toBe("local");
    expect(resolveBrainProfile({ TERRY_BRAIN_PROFILE: "LOCAL" })).toBe("local");
    expect(resolveBrainProfile({ TERRY_BRAIN_PROFILE: "Kaggle" })).toBe("kaggle");
    expect(() => resolveBrainProfile({ TERRY_BRAIN_PROFILE: "openai" })).toThrow(BrainConfigError);
  });

  it("the remote variables do nothing while the profile is local (kaggle stays off)", () => {
    const config = resolveBrainConfig({ TERRY_BRAIN_MODEL: MODEL, TERRY_BRAIN_REMOTE_URL: REMOTE, TERRY_BRAIN_REMOTE_API_KEY: KEY }, ALLOW);
    expect(config).toEqual({ profile: "local", baseUrl: DEFAULT_BRAIN_BASE_URL, model: MODEL, apiKeyEnvVar: "QWEN_API_KEY" });
  });

  it("kaggle requires TERRY_BRAIN_REMOTE_URL and refuses to start without it", () => {
    expect(() => resolveBrainConfig({ TERRY_BRAIN_PROFILE: "kaggle", TERRY_BRAIN_MODEL: MODEL, TERRY_BRAIN_REMOTE_API_KEY: KEY }, ALLOW))
      .toThrow(/requires TERRY_BRAIN_REMOTE_URL/);
  });

  it("kaggle requires TERRY_BRAIN_REMOTE_API_KEY and refuses to start without it", () => {
    for (const key of [undefined, "", "   "]) {
      expect(() => resolveBrainConfig({ TERRY_BRAIN_PROFILE: "kaggle", TERRY_BRAIN_MODEL: MODEL, TERRY_BRAIN_REMOTE_URL: REMOTE, TERRY_BRAIN_REMOTE_API_KEY: key }, ALLOW))
        .toThrow(/requires TERRY_BRAIN_REMOTE_API_KEY/);
    }
  });

  it("kaggle never falls back to TERRY_BRAIN_BASE_URL (no local fallback)", () => {
    const config = resolveBrainConfig({
      TERRY_BRAIN_PROFILE: "kaggle", TERRY_BRAIN_MODEL: MODEL, TERRY_BRAIN_REMOTE_URL: REMOTE,
      TERRY_BRAIN_REMOTE_API_KEY: KEY, TERRY_BRAIN_BASE_URL: "http://127.0.0.1:8080/v1",
    }, ALLOW);
    expect(config).toEqual({ profile: "kaggle", baseUrl: `${REMOTE}/v1`, model: MODEL, apiKeyEnvVar: "TERRY_BRAIN_REMOTE_API_KEY" });
  });

  it("kaggle still has no default model and still rejects Qwen3-Coder", () => {
    const base = { TERRY_BRAIN_PROFILE: "kaggle", TERRY_BRAIN_REMOTE_URL: REMOTE, TERRY_BRAIN_REMOTE_API_KEY: KEY };
    expect(() => resolveBrainConfig(base, ALLOW)).toThrow(/TERRY_BRAIN_MODEL is not set/);
    expect(() => resolveBrainConfig({ ...base, TERRY_BRAIN_MODEL: "Qwen3-Coder-30B-A3B-Instruct" }, ALLOW)).toThrow(/not TERRY's brain/);
  });

  it("errors and the endpoint description never contain the remote URL or the key", () => {
    const messages: string[] = [];
    for (const env of [
      { TERRY_BRAIN_PROFILE: "kaggle", TERRY_BRAIN_MODEL: MODEL, TERRY_BRAIN_REMOTE_URL: "http://qwen-test.example.org", TERRY_BRAIN_REMOTE_API_KEY: KEY },
      { TERRY_BRAIN_PROFILE: "kaggle", TERRY_BRAIN_REMOTE_URL: REMOTE, TERRY_BRAIN_REMOTE_API_KEY: KEY },
      { TERRY_BRAIN_PROFILE: "kaggle", TERRY_BRAIN_MODEL: MODEL, TERRY_BRAIN_REMOTE_URL: REMOTE },
    ]) {
      try { resolveBrainConfig(env, ALLOW); } catch (error) { messages.push((error as Error).message); }
    }
    expect(messages).toHaveLength(3);
    messages.push(describeBrainEndpoint({ profile: "kaggle", baseUrl: `${REMOTE}/v1` }));
    for (const message of messages) {
      expect(message).not.toContain("qwen-test.example.org");
      expect(message).not.toContain(KEY);
    }
    expect(describeBrainEndpoint({ profile: "local", baseUrl: DEFAULT_BRAIN_BASE_URL })).toBe(DEFAULT_BRAIN_BASE_URL);
  });
});

describe("normalizeRemoteBrainBaseUrl (public HTTPS only)", () => {
  it.each([
    ["https://qwen-test.example.org", "https://qwen-test.example.org/v1"],
    ["https://qwen-test.example.org/", "https://qwen-test.example.org/v1"],
    ["https://qwen-test.example.org/v1", "https://qwen-test.example.org/v1"],
    ["https://qwen-test.example.org/v1/", "https://qwen-test.example.org/v1"],
    ["https://Qwen-Test.Example.org:443/proxy", "https://qwen-test.example.org/proxy/v1"],
  ])("accepts %s", (url, expected) => {
    expect(normalizeRemoteBrainBaseUrl(url)).toBe(expected);
  });

  it.each([
    ["plain HTTP", "http://qwen-test.example.org/v1"],
    ["IPv4 literal", "https://203.0.113.7/v1"],
    ["IPv6 literal", "https://[2001:db8::1]/v1"],
    ["loopback", "https://127.0.0.1/v1"],
    ["localhost", "https://localhost/v1"],
    ["*.localhost", "https://qwen.localhost/v1"],
    ["IPv6 loopback", "https://[::1]/v1"],
    ["single-label host", "https://kaggle/v1"],
    [".local host", "https://qwen.local/v1"],
    ["credentials", "https://user:pass@qwen-test.example.org/v1"],
    ["query", "https://qwen-test.example.org/v1?token=x"],
    ["fragment", "https://qwen-test.example.org/v1#x"],
    ["non-443 port", "https://qwen-test.example.org:8443/v1"],
    ["not a URL", "qwen-test.example.org"],
  ])("rejects %s", (_label, url) => {
    expect(() => normalizeRemoteBrainBaseUrl(url)).toThrow(BrainConfigError);
  });
});

describe("closed list of remote brain destinations (TERRACKIA_LOCAL_ONLY, task 6)", () => {
  const env = { TERRY_BRAIN_PROFILE: "kaggle", TERRY_BRAIN_MODEL: MODEL, TERRY_BRAIN_REMOTE_URL: REMOTE, TERRY_BRAIN_REMOTE_API_KEY: KEY };

  it("the real list is empty and frozen: brain-kaggle cannot start until the human approves a host", () => {
    expect(REMOTE_BRAIN_ALLOWED_HOSTS).toEqual([]);
    expect(Object.isFrozen(REMOTE_BRAIN_ALLOWED_HOSTS)).toBe(true);
    expect(() => resolveBrainConfig(env)).toThrow(/not in the closed list/);
  });

  it("no environment variable can extend the list", () => {
    expect(() => resolveBrainConfig({ ...env, REMOTE_BRAIN_ALLOWED_HOSTS: "qwen-test.example.org", TERRY_BRAIN_ALLOWED_HOSTS: "qwen-test.example.org" }))
      .toThrow(/not in the closed list/);
  });

  it("a listed host passes; an unlisted public HTTPS host is refused", () => {
    expect(resolveBrainConfig(env, ALLOW).baseUrl).toBe(`${REMOTE}/v1`);
    expect(() => resolveBrainConfig({ ...env, TERRY_BRAIN_REMOTE_URL: "https://other.example.org" }, ALLOW)).toThrow(/not in the closed list/);
  });

  it("exact hosts and one-level wildcards only", () => {
    const list = ["qwen.example.org", "*.tunnel.example.net"];
    expect(isAllowedRemoteBrainHost("qwen.example.org", list)).toBe(true);
    expect(isAllowedRemoteBrainHost("QWEN.example.org", list)).toBe(true);
    expect(isAllowedRemoteBrainHost("x.qwen.example.org", list)).toBe(false);
    expect(isAllowedRemoteBrainHost("abc.tunnel.example.net", list)).toBe(true);
    expect(isAllowedRemoteBrainHost("a.b.tunnel.example.net", list)).toBe(false);
    expect(isAllowedRemoteBrainHost("tunnel.example.net", list)).toBe(false);
    expect(isAllowedRemoteBrainHost("eviltunnel.example.net", list)).toBe(false);
  });

  it("the local profile is unaffected by the list", () => {
    expect(resolveBrainConfig({ TERRY_BRAIN_MODEL: MODEL }).profile).toBe("local");
  });
});
