/**
 * E3.2: the <think> block of Qwen3-30B-A3B is removed before anything interprets the answer
 * (tool calls, planner JSON, turn storage, logs). Responses with and without <think>.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { splitThinking } from "../../inference/think.js";
import { ProviderRegistry } from "../../inference/provider-registry.js";
import { UnifiedInferenceClient } from "../../inference/inference-client.js";

const mockState = vi.hoisted(() => {
  const queue: Array<() => unknown> = [];
  const create = vi.fn(async () => {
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

const SECRET_REASONING = "the user is testing me; internal plan: call write_file then reply";

describe("splitThinking", () => {
  it("passes content without <think> through unchanged (Instruct-2507 output)", () => {
    expect(splitThinking("Hola, ¿en qué te ayudo?")).toEqual({ content: "Hola, ¿en qué te ayudo?", thinkingChars: 0 });
    expect(splitThinking("")).toEqual({ content: "", thinkingChars: 0 });
  });

  it("removes a leading closed block", () => {
    const raw = `<think>\n${SECRET_REASONING}\n</think>\n\nRespuesta final.`;
    const out = splitThinking(raw);
    expect(out.content).toBe("Respuesta final.");
    expect(out.thinkingChars).toBeGreaterThan(SECRET_REASONING.length);
  });

  it("removes an empty block (thinking disabled with /no_think)", () => {
    expect(splitThinking("<think>\n\n</think>\n\nListo.").content).toBe("Listo.");
  });

  it("removes several blocks and is case-insensitive", () => {
    expect(splitThinking("<THINK>a</THINK>uno <think>b</think>dos").content).toBe("uno dos");
  });

  it("handles a template that opened <think> in the prompt (only the closing tag is generated)", () => {
    expect(splitThinking(`${SECRET_REASONING}\n</think>\n\nRespuesta.`).content).toBe("Respuesta.");
  });

  it("drops an unclosed block that was cut off at the token limit", () => {
    const out = splitThinking(`<think>${SECRET_REASONING} and then`);
    expect(out.content).toBe("");
    expect(out.thinkingChars).toBeGreaterThan(0);
  });

  it("keeps JSON after the block intact so planners can parse it", () => {
    const json = '{"tasks":[{"title":"a"}]}';
    expect(JSON.parse(splitThinking(`<think>plan</think>${json}`).content)).toEqual({ tasks: [{ title: "a" }] });
  });
});

describe("UnifiedInferenceClient strips <think> before returning", () => {
  function client(): UnifiedInferenceClient {
    const registry = ProviderRegistry.fromConfig("does-not-exist.json");
    registry.configureQwenLocalOnly({ TERRY_BRAIN_MODEL: "qwen3-30b-a3b-test" });
    return new UnifiedInferenceClient(registry);
  }
  const toolCall = { id: "call_1", type: "function", function: { name: "list_tasks", arguments: "{}" } };

  beforeEach(() => {
    mockState.queue.length = 0;
    mockState.create.mockClear();
  });

  it("non-streamed answer with <think> and a tool call: no reasoning text, tool call intact", async () => {
    mockState.queue.push(() => ({
      choices: [{ message: { content: `<think>${SECRET_REASONING}</think>\nVoy a listar las tareas.`, tool_calls: [toolCall] } }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }));
    const result = await client().chat({ tier: "fast", messages: [{ role: "user", content: "hola" }], stream: false });
    expect(result.content).toBe("Voy a listar las tareas.");
    expect(result.toolCalls).toEqual([toolCall]);
    expect(result.metadata.thinkingChars).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toContain(SECRET_REASONING);
    expect(JSON.stringify(result)).not.toMatch(/<\/?think>/i);
  });

  it("non-streamed answer without <think>: unchanged, no thinkingChars", async () => {
    mockState.queue.push(() => ({
      choices: [{ message: { content: "Sin pensamiento.", tool_calls: [toolCall] } }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }));
    const result = await client().chat({ tier: "fast", messages: [{ role: "user", content: "hola" }], stream: false });
    expect(result.content).toBe("Sin pensamiento.");
    expect(result.toolCalls).toEqual([toolCall]);
    expect(result.metadata).not.toHaveProperty("thinkingChars");
  });

  it("streamed answer whose <think> block is split across chunks", async () => {
    async function* chunks() {
      for (const piece of ["<thi", `nk>${SECRET_REASONING.slice(0, 20)}`, `${SECRET_REASONING.slice(20)}</th`, "ink>Hecho."]) {
        yield { choices: [{ delta: { content: piece } }] };
      }
      yield { choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 } };
    }
    mockState.queue.push(() => chunks());
    const result = await client().chat({ tier: "fast", messages: [{ role: "user", content: "hola" }], stream: true } as any);
    expect(result.content).toBe("Hecho.");
    expect(JSON.stringify(result)).not.toContain(SECRET_REASONING);
  });
});
