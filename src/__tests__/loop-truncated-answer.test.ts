/**
 * TERRY's own turn (main loop) with an answer cut by max_tokens (finish_reason "length"):
 *   - none of its tool calls run, not even complete_task;
 *   - each cut spends one retry of the task it named; once used up the task is 'failed' with a
 *     clear reason, never 'completed';
 *   - a model that keeps getting cut never loops: the turn errors pile up and the agent sleeps.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runAgentLoop as runAgentLoopCore } from "../agent/loop.js";
import {
  MockConwayClient,
  MockInferenceClient,
  createTestConfig,
  createTestDb,
  createTestIdentity,
  noToolResponse,
  toolCallResponse,
} from "./mocks.js";
import { insertGoal, insertTask, getTaskById } from "../state/database.js";
import type { AgenmotorDatabase } from "../types.js";

/**
 * Same adapter as loop.test.ts, plus the finish_reason of each of TERRY's turns (default "stop").
 * Only TERRY's own turns (main loop: its system prompt and tools) read the scripted answers; the
 * orchestrator's planner and any worker get an empty answer, so they never consume the script.
 * Returns how many TERRY turns ran.
 */
function runLoop(db: AgenmotorDatabase, inference: MockInferenceClient, finishes: string[]) {
  let turns = 0;
  const unifiedInference = {
    chat: async (params: any) => {
      const isTerryTurn = String(params.messages?.[0]?.content ?? "").startsWith("You are TERRY") && (params.tools ?? []).length > 0;
      const meta = { providerId: "local", modelId: "mock-model", tier: params.tier, latencyMs: 0, retries: 0, failedProviders: [] };
      const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
      const cost = { inputCostCredits: 0, outputCostCredits: 0, totalCostCredits: 0 };
      if (!isTerryTurn) return { content: "", toolCalls: [], usage, cost, metadata: { ...meta, finishReason: "stop" } };
      const finishReason = finishes[turns] ?? "stop";
      turns += 1;
      const response = await inference.chat(params.messages, { tools: params.tools, maxTokens: params.maxTokens });
      return { content: response.message?.content ?? "", toolCalls: response.toolCalls ?? [], usage, cost, metadata: { ...meta, finishReason } };
    },
  };
  return runAgentLoopCore({
    identity: createTestIdentity(),
    config: createTestConfig(),
    db,
    conway: new MockConwayClient(),
    unifiedInference,
  } as any).then(() => turns);
}

const toolCallCount = (db: AgenmotorDatabase, name: string) =>
  (db.raw.prepare("SELECT COUNT(*) AS n FROM tool_calls WHERE name = ?").get(name) as { n: number }).n;
const task = (db: AgenmotorDatabase, id: string) => {
  const t = getTaskById(db.raw, id) as any;
  return { status: t.status as string, retryCount: t.retryCount as number, result: typeof t.result === "string" ? JSON.parse(t.result) : t.result };
};

describe("main loop: an answer cut by max_tokens never runs its tools", () => {
  let db: AgenmotorDatabase;
  let goalId: string;
  beforeEach(() => {
    db = createTestDb();
    goalId = insertGoal(db.raw, { title: "g", description: "d" });
  });
  afterEach(() => db.close());

  it("complete_task in a cut answer does not complete the task and spends one retry", async () => {
    const id = insertTask(db.raw, { goalId, title: "Informe trimestral", description: "escribir el informe", status: "running", maxRetries: 3 });
    const inference = new MockInferenceClient([
      toolCallResponse([{ name: "complete_task", arguments: { task_id: id, output: "Informe: primera parte del texto y" } }]),
      noToolResponse("ok"),
    ]);
    await runLoop(db, inference, ["length"]);

    const t = task(db, id);
    expect(t.status).not.toBe("completed");
    expect(t.status).toBe("pending");
    expect(t.retryCount).toBe(1);
    expect(t.result.success).toBe(false);
    expect(t.result.output).toMatch(/^answer_cut_by_max_tokens: .*no tool ran/);
    expect(JSON.stringify(t.result)).not.toContain("primera parte del texto");
    expect(toolCallCount(db, "complete_task")).toBe(0);
    // The next turn is told what happened.
    const next = inference.calls[1]?.messages.map((m) => String(m.content ?? "")).join("\n") ?? "";
    expect(next).toContain("cut at the token limit (max_tokens)");
  });

  it("another tool in a cut answer does not run either", async () => {
    const id = insertTask(db.raw, { goalId, title: "Tarea con nota", description: "d", status: "running", maxRetries: 3 });
    const inference = new MockInferenceClient([
      toolCallResponse([
        { name: "create_goal", arguments: { title: "Objetivo nuevo", description: "no debe crearse" } },
        { name: "complete_task", arguments: { task_id: id, output: "listo" } },
      ]),
      noToolResponse("ok"),
    ]);
    const goalsBefore = (db.raw.prepare("SELECT COUNT(*) AS n FROM goals").get() as { n: number }).n;
    await runLoop(db, inference, ["length"]);

    expect((db.raw.prepare("SELECT COUNT(*) AS n FROM goals").get() as { n: number }).n).toBe(goalsBefore);
    expect(toolCallCount(db, "create_goal")).toBe(0);
    expect(toolCallCount(db, "complete_task")).toBe(0);
    expect(task(db, id).status).not.toBe("completed");
  });

  it("retries used up: the task ends 'failed' with the reason, never completed, and the loop stops", async () => {
    // Depends on an unfinished task: after each charged retry it goes to 'blocked', so no worker
    // picks it up and only TERRY's cut turns spend its retries.
    const dep = insertTask(db.raw, { goalId, title: "Dependencia sin terminar", description: "d", status: "blocked" });
    const id = insertTask(db.raw, { goalId, title: "Tarea que siempre se corta", description: "d", status: "running", maxRetries: 2, dependencies: [dep] });
    const cut = () => toolCallResponse([{ name: "complete_task", arguments: { task_id: id, output: "texto a medias" } }]);
    const inference = new MockInferenceClient(Array.from({ length: 20 }, cut));
    const turns = await runLoop(db, inference, Array.from({ length: 20 }, () => "length"));

    const t = task(db, id);
    expect(t.status).toBe("failed");
    expect(t.retryCount).toBe(2);
    expect(t.result.success).toBe(false);
    expect(t.result.failureReason).toBe("inference_error");
    expect(t.result.output).toMatch(/^answer_cut_by_max_tokens: .*\(attempt 3 of 3\)/);
    expect(toolCallCount(db, "complete_task")).toBe(0);
    // Never a loop: after MAX_CONSECUTIVE_ERRORS (5) cut turns the agent sleeps.
    expect(turns).toBe(5);
    expect(db.getAgentState()).toBe("sleeping");
  });

  it("an answer that is not cut still runs complete_task (no change for normal turns)", async () => {
    const id = insertTask(db.raw, { goalId, title: "Tarea normal", description: "d", status: "running" });
    const inference = new MockInferenceClient([
      toolCallResponse([{ name: "complete_task", arguments: { task_id: id, output: "hecho" } }]),
      noToolResponse("ok"),
    ]);
    await runLoop(db, inference, ["tool_calls"]);
    expect(task(db, id).status).toBe("completed");
  });
});
