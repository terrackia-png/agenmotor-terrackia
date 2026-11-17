import { describe, expect, it, vi } from "vitest";
import { createRuntimeInferenceAdapter } from "../../inference/runtime-adapter.js";
import { estimateMessageTokens } from "../../inference/inference-client.js";

describe("runtime inference adapter", () => {
  it("routes main-agent calls through the shared pool and records zero-cost usage", async () => {
    const pool = {
      chat: vi.fn(async (params: any) => ({
        content: "ready",
        toolCalls: [],
        usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 },
        cost: { totalCostCredits: 0 },
        metadata: {
          providerId: "groq",
          modelId: "openai/gpt-oss-120b",
          tier: params.tier,
        },
      })),
    };
    const budget = { recordCost: vi.fn() };
    const adapter = createRuntimeInferenceAdapter(pool as any, budget as any);

    const result = await adapter.chat([{ role: "user", content: "test" }]);

    expect(pool.chat).toHaveBeenCalledWith(expect.objectContaining({ tier: "reasoning" }));
    expect(result.message.content).toBe("ready");
    expect(result.model).toBe("openai/gpt-oss-120b");
    expect(budget.recordCost).toHaveBeenCalledWith(expect.objectContaining({
      provider: "groq",
      costCents: 0,
      taskType: "agent_turn",
    }));
  });

  it("honors an explicit fast tier for workers outside low-compute mode", async () => {
    const pool = {
      chat: vi.fn(async (params: any) => ({
        content: "worker-fast",
        toolCalls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        cost: { totalCostCredits: 0 },
        metadata: { providerId: "groq", modelId: "openai/gpt-oss-20b", tier: params.tier },
      })),
    };
    const adapter = createRuntimeInferenceAdapter(pool as any, { recordCost: vi.fn() } as any);
    await adapter.chat([{ role: "user", content: "worker task" }], { tier: "fast" });
    expect(pool.chat).toHaveBeenCalledWith(expect.objectContaining({ tier: "fast" }));
  });

  it("switches all runtime callers to the fast pool tier in low-compute mode", async () => {
    const pool = {
      chat: vi.fn(async (params: any) => ({
        content: "fast",
        toolCalls: [],
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        cost: { totalCostCredits: 0 },
        metadata: { providerId: "groq", modelId: "openai/gpt-oss-20b", tier: params.tier },
      })),
    };
    const adapter = createRuntimeInferenceAdapter(pool as any, { recordCost: vi.fn() } as any);
    adapter.setLowComputeMode(true);
    await adapter.chat([{ role: "user", content: "test" }]);
    expect(pool.chat).toHaveBeenCalledWith(expect.objectContaining({ tier: "fast" }));
  });
});


describe("context-aware provider selection helpers", () => {
  it("estimates oversized prompts conservatively before routing", () => {
    const estimate = estimateMessageTokens([{ role: "user", content: "x".repeat(30_000) }]);
    expect(estimate).toBeGreaterThan(8_192);
  });
});
