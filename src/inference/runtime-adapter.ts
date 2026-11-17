import { ulid } from "ulid";
import type { InferenceClient, InferenceResponse, ChatMessage, InferenceOptions, InferenceToolCall } from "../types.js";
import type { InferenceBudgetTracker } from "./budget.js";
import type { UnifiedInferenceClient } from "./inference-client.js";

export function createRuntimeInferenceAdapter(
  pool: UnifiedInferenceClient,
  budget: InferenceBudgetTracker,
): InferenceClient {
  let lowComputeMode = false;
  let lastModel = "free-tier-pool";

  return {
    async chat(messages: ChatMessage[], options: InferenceOptions = {}): Promise<InferenceResponse> {
      const tier = lowComputeMode ? "fast" : (options.tier ?? "reasoning");
      const startedAt = Date.now();
      const result = await pool.chat({
        messages,
        tier,
        maxTokens: options.maxTokens,
        temperature: options.temperature,
        tools: options.tools,
      });
      const latencyMs = Date.now() - startedAt;
      lastModel = result.metadata.modelId;

      budget.recordCost({
        sessionId: process.env.AGENMOTOR_SESSION_ID || "shared-runtime",
        turnId: ulid(),
        model: result.metadata.modelId,
        provider: result.metadata.providerId,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        costCents: Math.max(0, Math.ceil(result.cost.totalCostCredits)),
        latencyMs,
        tier,
        taskType: "agent_turn",
        cacheHit: false,
      });

      const toolCalls = result.toolCalls as InferenceToolCall[] | undefined;
      return {
        id: ulid(),
        model: result.metadata.modelId,
        message: {
          role: "assistant",
          content: result.content,
          tool_calls: toolCalls,
        },
        toolCalls,
        usage: {
          promptTokens: result.usage.inputTokens,
          completionTokens: result.usage.outputTokens,
          totalTokens: result.usage.totalTokens,
        },
        finishReason: toolCalls?.length ? "tool_calls" : "stop",
      };
    },

    setLowComputeMode(enabled: boolean): void {
      lowComputeMode = enabled;
    },

    getDefaultModel(): string {
      return lastModel;
    },
  };
}
