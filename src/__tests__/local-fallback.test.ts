/**
 * Stage 6 — inference port: ordered fallback across LOCAL (loopback, cost 0) OpenAI-compatible servers
 * plus an active health probe. Reuses ProviderRegistry / UnifiedInferenceClient; no cloud provider
 * can ever be added through this path.
 */
import { createServer, type Server } from "node:http";
import { createServer as createNetServer } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ProviderRegistry } from "../inference/provider-registry.js";
import { UnifiedInferenceClient } from "../inference/inference-client.js";
import { checkLocalProviderHealth, parseLocalFallbacks, registerLocalFallbacks } from "../inference/local-fallback.js";

const servers: Server[] = [];
async function modelServer(model: string, opts: { failChat?: boolean } = {}): Promise<{ url: string; calls: () => number }> {
  let calls = 0;
  const server = createServer((req, res) => {
    let raw = ""; req.on("data", (c) => { raw += c; }); req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/v1/models") { res.end(JSON.stringify({ object: "list", data: [{ id: model, object: "model" }] })); return; }
      calls += 1;
      if (opts.failChat) { res.statusCode = 500; res.end(JSON.stringify({ error: { message: "boom" } })); return; }
      res.end(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: `answer from ${model}` } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  servers.push(server);
  return { url: `http://127.0.0.1:${(server.address() as any).port}/v1`, calls: () => calls };
}
async function closedPort(): Promise<number> {
  const s = createNetServer(); await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const p = (s.address() as any).port; await new Promise((r) => s.close(r)); return p;
}
function localRegistry(primaryUrl: string, model = "primary") {
  vi.stubEnv("QWEN_BASE_URL", primaryUrl);
  vi.stubEnv("QWEN_MODEL", model);
  vi.stubEnv("QWEN_REQUEST_TIMEOUT_MS", "2000");
  const registry = ProviderRegistry.fromConfig(join(tmpdir(), "no-such-provider-config.json"));
  registry.configureQwenLocalOnly();
  return registry;
}

afterEach(() => { vi.unstubAllEnvs(); });
afterAll(async () => { await Promise.all(servers.map((s) => new Promise((r) => s.close(r)))); });

describe("parseLocalFallbacks", () => {
  it("unset/empty => none (behaviour unchanged)", () => {
    expect(parseLocalFallbacks({})).toEqual([]);
    expect(parseLocalFallbacks({ LOCAL_LLM_FALLBACKS: "  " })).toEqual([]);
  });
  it("accepts loopback /v1 servers with a model id, in order", () => {
    expect(parseLocalFallbacks({ LOCAL_LLM_FALLBACKS: "http://127.0.0.1:8081/v1|model-b, http://localhost:8082|model-c" })).toEqual([
      { baseUrl: "http://127.0.0.1:8081/v1", model: "model-b" },
      { baseUrl: "http://localhost:8082/v1", model: "model-c" },
    ]);
  });
  it.each([
    "https://api.openai.com/v1|gpt", "http://10.0.0.5:8080/v1|m", "http://user:pw@127.0.0.1:8081/v1|m",
    "http://127.0.0.1:8081/v1", "http://127.0.0.1:8081/custom|m", "ftp://127.0.0.1/v1|m",
  ])("refuses %s (only loopback, no credentials, model required)", (raw) => {
    expect(() => parseLocalFallbacks({ LOCAL_LLM_FALLBACKS: raw })).toThrow(/LOCAL_LLM_FALLBACKS/);
  });
  it("caps the list at 3 entries", () => {
    const raw = [1, 2, 3, 4].map((i) => `http://127.0.0.1:${8080 + i}/v1|m${i}`).join(",");
    expect(() => parseLocalFallbacks({ LOCAL_LLM_FALLBACKS: raw })).toThrow(/at most 3/);
  });
});

describe("fallback through UnifiedInferenceClient", () => {
  it("primary down (connection refused) => the next local server answers; cost stays 0", async () => {
    const backup = await modelServer("backup");
    const registry = localRegistry(`http://127.0.0.1:${await closedPort()}/v1`);
    registerLocalFallbacks(registry, [{ baseUrl: backup.url, model: "backup" }]);
    const result = await new UnifiedInferenceClient(registry).chat({ tier: "fast", messages: [{ role: "user", content: "hi" }] } as any);
    expect(result.content).toBe("answer from backup");
    expect(registry.resolveCandidates("fast").map((c) => [c.provider.id, c.model.costPerInputToken, c.model.costPerOutputToken])).toEqual([["local", 0, 0], ["local-fallback-1", 0, 0]]);
  });

  it("no fallbacks configured => exactly the previous single-provider behaviour", async () => {
    const registry = localRegistry(`http://127.0.0.1:${await closedPort()}/v1`);
    registerLocalFallbacks(registry, []);
    expect(registry.resolveCandidates("fast").map((c) => c.provider.id)).toEqual(["local"]);
    await expect(new UnifiedInferenceClient(registry).chat({ tier: "fast", messages: [{ role: "user", content: "hi" }] } as any)).rejects.toThrow(/Connection error/);
  });

  it("refuses to register before configureQwenLocalOnly() (never next to cloud providers)", () => {
    const registry = ProviderRegistry.fromConfig(join(tmpdir(), "no-such-provider-config.json"));
    expect(() => registerLocalFallbacks(registry, [{ baseUrl: "http://127.0.0.1:8081/v1", model: "m" }])).toThrow(/local-only/);
    expect(() => registry.addLocalFallbackProvider("local-fallback-1", "http://127.0.0.1:8081/v1", "m")).toThrow(/local-only/);
  });
});

describe("health probe", () => {
  it("disables an unreachable local server and re-enables it once it answers again", async () => {
    const primary = await modelServer("primary");
    const registry = localRegistry(`http://127.0.0.1:${await closedPort()}/v1`);
    registerLocalFallbacks(registry, [{ baseUrl: primary.url, model: "primary" }]);
    const report = await checkLocalProviderHealth(registry, { timeoutMs: 1000 });
    expect(report.map((r) => [r.id, r.ok])).toEqual([["local", false], ["local-fallback-1", true]]);
    expect(registry.resolveCandidates("fast").map((c) => c.provider.id)).toEqual(["local-fallback-1"]);

    registry.overrideBaseUrl("local", primary.url); // the primary comes back
    const again = await checkLocalProviderHealth(registry, { timeoutMs: 1000 });
    expect(again.every((r) => r.ok)).toBe(true);
    expect(registry.resolveCandidates("fast").map((c) => c.provider.id)).toEqual(["local", "local-fallback-1"]);
  });

  it("a server that is up but does not serve the configured model is unhealthy", async () => {
    const other = await modelServer("some-other-model");
    const registry = localRegistry(other.url, "primary");
    const [r] = await checkLocalProviderHealth(registry, { timeoutMs: 1000 });
    expect(r).toMatchObject({ id: "local", ok: false });
    expect(r.error).toMatch(/model/);
  });

  it("never probes a non-loopback provider", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: [] })));
    const registry = ProviderRegistry.fromConfig(join(tmpdir(), "no-such-provider-config.json"));
    await checkLocalProviderHealth(registry, { timeoutMs: 1000, fetchImpl: fetchImpl as any });
    for (const call of fetchImpl.mock.calls as any[]) expect(new URL(String(call[0])).hostname).toMatch(/^(127\.0\.0\.1|localhost|\[::1\])$/);
    const local = localRegistry("http://127.0.0.1:8080/v1");
    local.overrideBaseUrl("local", "https://inference.example.com/v1"); // a non-loopback endpoint must never be contacted
    fetchImpl.mockClear();
    expect(await checkLocalProviderHealth(local, { timeoutMs: 1000, fetchImpl: fetchImpl as any })).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
