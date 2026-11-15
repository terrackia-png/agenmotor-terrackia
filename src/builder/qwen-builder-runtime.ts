import type Database from "better-sqlite3";
import type { InferenceClient, ChatMessage } from "../types.js";
import { QwenBuilderService } from "./qwen-builder-service.js";
import { SqliteBuilderQueue } from "./sqlite-builder-queue.js";
import { QwenBuilderExecutor, type BuilderInferenceLike } from "./qwen-builder-executor.js";

export function createQwenBuilderRuntime(db: Database.Database, inference: InferenceClient, workspace: string) {
  const queue = new SqliteBuilderQueue(db);
  const adapter: BuilderInferenceLike = {
    chat: async (input) => {
      const response = await inference.chat(input.messages as ChatMessage[], {
        tools: input.tools,
        maxTokens: input.maxTokens,
        temperature: input.temperature,
      });
      return {
        content: response.message.content || "",
        toolCalls: response.toolCalls,
      };
    },
  };
  const executor = new QwenBuilderExecutor({ db, inference: adapter });
  const service = new QwenBuilderService(queue, executor, {
    workspace,
    instructionFile: "INSTRUCCION_QWEN_BUILDER.md",
    localOnly: true,
    maxIterationsPerTask: 8,
  });
  return {
    initialize: () => service.initialize(),
    runOnce: () => service.runOnce(),
    stop: () => service.stop(),
  };
}
