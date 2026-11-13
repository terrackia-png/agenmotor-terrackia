import { afterEach, describe, expect, it, vi } from "vitest";
import { createInferenceClient } from "../conway/inference.js";
import { tmpdir } from "node:os";
import path from "node:path";
import { ProviderRegistry } from "../inference/provider-registry.js";
import { UnifiedInferenceClient } from "../inference/inference-client.js";

const previousCredits = process.env.AUTOMATON_CREDITS_BALANCE;
const previousQwenBaseUrl = process.env.QWEN_BASE_URL;
const previousQwenModel = process.env.QWEN_MODEL;

afterEach(() => {
  vi.unstubAllGlobals();
  if (previousCredits === undefined) {
    delete process.env.AUTOMATON_CREDITS_BALANCE;
  } else {
    process.env.AUTOMATON_CREDITS_BALANCE = previousCredits;
  }
  if (previousQwenBaseUrl === undefined) delete process.env.QWEN_BASE_URL;
  else process.env.QWEN_BASE_URL = previousQwenBaseUrl;
  if (previousQwenModel === undefined) delete process.env.QWEN_MODEL;
  else process.env.QWEN_MODEL = previousQwenModel;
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



  it("rejects a non-loopback Qwen endpoint in local-only mode", () => {
    process.env.QWEN_BASE_URL = "https://inference.example.com/v1";
    expect(() => createLocalRegistry()).toThrow("QWEN_BASE_URL must use loopback HTTP");
  });

  it("routes the main agent inference client to the local Qwen OpenAI-compatible endpoint", async () => {
    const qwenModel = "C:\\llama.cpp\\models\\Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "chatcmpl-local-qwen",
      model: qwenModel,
      choices: [{
        index: 0,
        message: { role: "assistant", content: "QWEN_LOCAL_OK" },
        finish_reason: "stop",
      }],
      usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const client = createInferenceClient({
      apiUrl: "https://api.conway.tech",
      apiKey: "",
      defaultModel: qwenModel,
      lowComputeModel: qwenModel,
      maxTokens: 64,
      ollamaBaseUrl: "http://127.0.0.1:8080",
      getModelProvider: () => "ollama",
    });

    const result = await client.chat([{ role: "user", content: "Respond with QWEN_LOCAL_OK" }]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [requestUrl, requestOptions] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(requestUrl).toBe("http://127.0.0.1:8080/v1/chat/completions");
    expect(JSON.parse(String(requestOptions.body)).model).toBe(qwenModel);
    expect(result.message.content).toBe("QWEN_LOCAL_OK");
  });

  it("routes the shared main-agent, orchestrator and worker inference client to local Qwen", async () => {
    const qwenModel = "C:\\llama.cpp\\models\\Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf";
    process.env.QWEN_BASE_URL = "http://127.0.0.1:8080/v1";
    process.env.QWEN_MODEL = qwenModel;

    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "chatcmpl-local-qwen",
      object: "chat.completion",
      created: 1,
      model: qwenModel,
      choices: [{
        index: 0,
        message: { role: "assistant", content: "QWEN_LOCAL_OK" },
        finish_reason: "stop",
      }],
      usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const registry = createLocalRegistry();
    const client = new UnifiedInferenceClient(registry);
    const result = await client.chat({
      tier: "reasoning",
      messages: [{ role: "user", content: "Respond with QWEN_LOCAL_OK" }],
      maxTokens: 32,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = fetchMock.mock.calls[0]?.[0];
    const requestUrl = request instanceof Request ? request.url : String(request);
    expect(requestUrl).toBe("http://127.0.0.1:8080/v1/chat/completions");
    expect(result.metadata.providerId).toBe("local");
    expect(result.metadata.modelId).toBe(qwenModel);
    expect(result.content).toBe("QWEN_LOCAL_OK");
  });

  it("keeps local Qwen available when Conway credits are exhausted", () => {
    process.env.AUTOMATON_CREDITS_BALANCE = "0";

    const resolved = createLocalRegistry().resolveModel("reasoning");

    expect(resolved.provider.id).toBe("local");
    expect(resolved.provider.baseUrl).toMatch(/127\.0\.0\.1:8080\/v1$/);
  });
});
