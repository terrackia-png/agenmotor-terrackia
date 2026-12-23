/**
 * The local brain streams by default: Node's fetch aborts after 300 s without response headers
 * (UND_ERR_HEADERS_TIMEOUT), and llama-server without streaming only sends them once the whole
 * answer is generated. Also: the main loop yields brain-local to running workers.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderRegistry } from "../../inference/provider-registry.js";
import { UnifiedInferenceClient } from "../../inference/inference-client.js";
import { shouldYieldBrainToWorkers } from "../../agent/loop.js";

const mockState = vi.hoisted(() => {
  const queue: Array<() => unknown> = [];
  const create = vi.fn(async (..._args: unknown[]) => {
    const next = queue.shift();
    if (!next) throw new Error("No OpenAI mock response queued");
    return next();
  });
  const ctor = vi.fn().mockImplementation(function MockOpenAI(this: any) {
    this.chat = { completions: { create } };
  });
  return { queue, create, ctor };
});
vi.mock("openai", () => ({ default: mockState.ctor }));

function localClient(): UnifiedInferenceClient {
  const registry = ProviderRegistry.fromConfig("does-not-exist.json");
  registry.configureQwenLocalOnly({ TERRY_BRAIN_MODEL: "qwen3-30b-a3b-test" });
  return new UnifiedInferenceClient(registry);
}

describe("local brain streams by default", () => {
  beforeEach(() => {
    mockState.queue.length = 0;
    mockState.create.mockClear();
  });

  it("requests a stream with usage and assembles text, split tool-call arguments and tokens", async () => {
    async function* chunks() {
      yield { choices: [{ delta: { content: "Listo" } }] };
      yield { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "task_done", arguments: '{"summ' } }] } }] };
      yield { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ary":"391"}' } }] } }] };
      yield { choices: [{ delta: {}, finish_reason: "tool_calls" }] };
      yield { choices: [], usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 } };
    }
    mockState.queue.push(() => chunks());

    const result = await localClient().chat({ tier: "fast", messages: [{ role: "user", content: "17*23" }] });

    const payload = mockState.create.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.stream).toBe(true);
    expect(payload.stream_options).toEqual({ include_usage: true });
    expect(result.content).toBe("Listo");
    expect(result.toolCalls).toEqual([{ id: "call_1", type: "function", function: { name: "task_done", arguments: '{"summary":"391"}' } }]);
    expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 30, totalTokens: 150 });
  });

  it("stream: false keeps a single non-streamed request", async () => {
    mockState.queue.push(() => ({
      choices: [{ message: { content: "Sin stream." } }],
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
    }));
    const result = await localClient().chat({ tier: "fast", messages: [{ role: "user", content: "hola" }], stream: false });
    const payload = mockState.create.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.stream).toBe(false);
    expect(payload).not.toHaveProperty("stream_options");
    expect(result.content).toBe("Sin stream.");
  });
});

describe("main loop yields brain-local to running workers", () => {
  it("yields with brain-local (default profile)", () => {
    expect(shouldYieldBrainToWorkers({})).toBe(true);
    expect(shouldYieldBrainToWorkers({ TERRY_BRAIN_PROFILE: "local" })).toBe(true);
  });

  it("does not yield with brain-kaggle, when turned off, or with an invalid profile", () => {
    expect(shouldYieldBrainToWorkers({ TERRY_BRAIN_PROFILE: "kaggle" })).toBe(false);
    expect(shouldYieldBrainToWorkers({ TERRY_MAIN_LOOP_YIELD: "false" })).toBe(false);
    expect(shouldYieldBrainToWorkers({ TERRY_BRAIN_PROFILE: "otro" })).toBe(false);
  });
});
