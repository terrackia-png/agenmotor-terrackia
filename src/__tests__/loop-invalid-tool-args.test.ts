/**
 * TERRY's own turn (main loop) with tool calls whose arguments are not a valid JSON object:
 *   - the tool does not run; the model gets INVALID_TOOL_ARGUMENTS as the tool result and can
 *     correct the call on the next turn;
 *   - tools without arguments ("" / no arguments) keep working;
 *   - each invalid call spends a retry of the task it named; used up, the task is 'failed' with a
 *     clear reason, never 'completed';
 *   - consecutive turns with invalid arguments never loop: the agent sleeps.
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
} from "./mocks.js";
import { insertGoal, insertTask, getTaskById } from "../state/database.js";
import type { AgenmotorDatabase, InferenceResponse } from "../types.js";

/** One answer with raw (unparsed) tool-call argument strings. */
function rawToolCalls(calls: { name: string; args: string }[]): InferenceResponse {
  const toolCalls = calls.map((c, i) => ({ id: `call_${i}_${Math.random().toString(36).slice(2)}`, type: "function" as const, function: { name: c.name, arguments: c.args } }));
  return {
    id: "resp", model: "mock-model",
    message: { role: "assistant", content: "", tool_calls: toolCalls },
    toolCalls,
    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    finishReason: "tool_calls",
  } as InferenceResponse;
}

/** Only TERRY's own turns read the scripted answers (planner and workers get an empty answer). */
function runLoop(db: AgenmotorDatabase, inference: MockInferenceClient) {
  let turns = 0;
  const unifiedInference = {
    chat: async (params: any) => {
      const isTerryTurn = String(params.messages?.[0]?.content ?? "").startsWith("You are TERRY") && (params.tools ?? []).length > 0;
      const meta = { providerId: "local", modelId: "mock-model", tier: params.tier, latencyMs: 0, retries: 0, failedProviders: [] };
      const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };
      const cost = { inputCostCredits: 0, outputCostCredits: 0, totalCostCredits: 0 };
      if (!isTerryTurn) return { content: "", toolCalls: [], usage, cost, metadata: { ...meta, finishReason: "stop" } };
      turns += 1;
      const response = await inference.chat(params.messages, { tools: params.tools });
      return { content: response.message?.content ?? "", toolCalls: response.toolCalls ?? [], usage, cost, metadata: { ...meta, finishReason: response.finishReason } };
    },
  };
  return runAgentLoopCore({ identity: createTestIdentity(), config: createTestConfig(), db, conway: new MockConwayClient(), unifiedInference } as any)
    .then(() => turns);
}

const calls = (db: AgenmotorDatabase, name: string) =>
  db.raw.prepare("SELECT result, error FROM tool_calls WHERE name = ? ORDER BY rowid").all(name) as { result: string; error: string | null }[];
const goals = (db: AgenmotorDatabase) => (db.raw.prepare("SELECT COUNT(*) AS n FROM goals").get() as { n: number }).n;
const task = (db: AgenmotorDatabase, id: string) => {
  const t = getTaskById(db.raw, id) as any;
  return { status: t.status as string, retryCount: t.retryCount as number, result: typeof t.result === "string" ? JSON.parse(t.result) : t.result };
};

describe("main loop: tool calls with invalid arguments never run", () => {
  let db: AgenmotorDatabase;
  beforeEach(() => { db = createTestDb(); });
  afterEach(() => db.close());

  it("invalid JSON is not executed, the model gets the error and its corrected call runs", async () => {
    const inference = new MockInferenceClient([
      rawToolCalls([{ name: "create_goal", args: '{"title": "Objetivo", "description": "sin cerrar' }]),
      rawToolCalls([{ name: "create_goal", args: JSON.stringify({ title: "Objetivo", description: "corregido" }) }]),
      noToolResponse("ok"),
    ]);
    const before = goals(db);
    await runLoop(db, inference);

    const rows = calls(db, "create_goal");
    expect(rows[0].error).toMatch(/^INVALID_TOOL_ARGUMENTS: .*'create_goal'.*NOT executed/);
    // The model saw the error as the tool result of its call...
    const seen = inference.calls[1]?.messages.map((m) => String(m.content ?? "")).join("\n") ?? "";
    expect(seen).toContain("INVALID_TOOL_ARGUMENTS");
    // ...and only the corrected call created the goal.
    expect(rows[1].error).toBeNull();
    expect(goals(db)).toBe(before + 1);
  });

  it("a tool without arguments still runs with empty or missing arguments", async () => {
    const inference = new MockInferenceClient([
      rawToolCalls([{ name: "list_goals", args: "" }, { name: "list_goals", args: "{}" }]),
      noToolResponse("ok"),
    ]);
    await runLoop(db, inference);
    const rows = calls(db, "list_goals");
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.error === null && r.result.length > 0)).toBe(true);
  });

  it("retries used up: the task named by the invalid calls ends 'failed' with the reason; the loop stops", async () => {
    const goalId = insertGoal(db.raw, { title: "g", description: "d" });
    // Depends on an unfinished task: after each charged retry it is 'blocked', so no worker takes it.
    const dep = insertTask(db.raw, { goalId, title: "Dependencia", description: "d", status: "blocked" });
    const id = insertTask(db.raw, { goalId, title: "Tarea con argumentos rotos", description: "d", status: "running", maxRetries: 2, dependencies: [dep] });
    const broken = () => rawToolCalls([{ name: "complete_task", args: `{"task_id": "${id}", "output": "texto sin cerrar` }]);
    const inference = new MockInferenceClient(Array.from({ length: 20 }, broken));
    const turns = await runLoop(db, inference);

    const t = task(db, id);
    expect(t.status).toBe("failed");
    expect(t.retryCount).toBe(2);
    expect(t.result.success).toBe(false);
    expect(t.result.output).toMatch(/^invalid_tool_arguments: .*complete_task.*did not run \(attempt 3 of 3\)/);
    expect(calls(db, "complete_task").every((r) => r.error?.startsWith("INVALID_TOOL_ARGUMENTS"))).toBe(true);
    // Never a loop: 5 consecutive turns with invalid arguments, then the agent sleeps.
    expect(turns).toBe(5);
    expect(db.getAgentState()).toBe("sleeping");
  });
});
