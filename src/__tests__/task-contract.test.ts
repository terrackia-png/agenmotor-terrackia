/**
 * E4.1 — Contract C1+ on POST /v1/tasks: optional fields with conservative defaults, shared schema,
 * idempotencyKey without duplicates, 'external' refused (DECISIONES 8), legacy tasks unchanged.
 */
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssistantGateway } from "../assistant/gateway.js";
import { TerryBridge } from "../orchestration/terry-bridge.js";
import {
  DEFAULT_TASK_CONTRACT,
  findTaskByIdempotencyKey,
  getTaskContract,
  parseTaskContract,
} from "../orchestration/task-contract.js";
import { MIGRATION_V9 } from "../state/schema.js";
import type { AgenmotorDatabase } from "../types.js";
import type { UnifiedInferenceClient } from "../inference/inference-client.js";

const TOKEN = "contract-test-secure-token";

function freshDb(): any {
  const db = new Database(":memory:");
  db.exec(MIGRATION_V9);
  db.exec("CREATE TABLE IF NOT EXISTS wake_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT DEFAULT '{}', consumed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))");
  db.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES ('goal-c', 'g', 'd', 'active', datetime('now'))").run();
  return db;
}

describe("parseTaskContract (shared C1+ schema)", () => {
  it("returns null for a legacy request with no C1+ field", () => {
    expect(parseTaskContract({ goalId: "g", title: "t", metadata: {} })).toBeNull();
  });

  it("fills every missing field with the conservative defaults", () => {
    const contract = parseTaskContract({ acceptanceCriteria: ["La salida contiene 391"] })!;
    expect(contract).toEqual({
      executionScope: "local_analysis",
      riskClass: 3,
      acceptanceCriteria: ["La salida contiene 391"],
      budget: { maxTokens: 50_000, maxMinutes: 5 },
      idempotencyKey: null,
    });
    expect(DEFAULT_TASK_CONTRACT.budget.maxMinutes).toBe(5);
  });

  it("accepts a full valid contract", () => {
    const contract = parseTaskContract({
      executionScope: "local_write", riskClass: 1, acceptanceCriteria: [" a ", "b"],
      budget: { maxTokens: 1000, maxMinutes: 0.5 }, idempotencyKey: "e4:task-1",
    })!;
    expect(contract.executionScope).toBe("local_write");
    expect(contract.riskClass).toBe(1);
    expect(contract.acceptanceCriteria).toEqual(["a", "b"]);
    expect(contract.budget).toEqual({ maxTokens: 1000, maxMinutes: 0.5 });
    expect(contract.idempotencyKey).toBe("e4:task-1");
  });

  it.each([
    [{ executionScope: "internet" }, "executionScope"],
    [{ riskClass: 4 }, "riskClass"],
    [{ riskClass: "2" }, "riskClass"],
    [{ acceptanceCriteria: "x" }, "acceptanceCriteria"],
    [{ acceptanceCriteria: [""] }, "acceptanceCriteria[0]"],
    [{ acceptanceCriteria: Array.from({ length: 11 }, () => "c") }, "acceptanceCriteria"],
    [{ budget: { maxTokens: 0 } }, "budget.maxTokens"],
    [{ budget: { maxTokens: 1.5 } }, "budget.maxTokens"],
    [{ budget: { maxMinutes: 0 } }, "budget.maxMinutes"],
    [{ budget: { maxMinutes: 500 } }, "budget.maxMinutes"],
    [{ budget: [] }, "budget"],
    [{ idempotencyKey: "has spaces" }, "idempotencyKey"],
    [{ idempotencyKey: "k".repeat(129) }, "idempotencyKey"],
  ])("rejects %j (%s)", (body, field) => {
    expect(() => parseTaskContract(body as Record<string, unknown>)).toThrow(`INVALID_TASK_CONTRACT: ${field}`);
  });
});

describe("TerryBridge with a C1+ contract", () => {
  let db: any;
  let bridge: TerryBridge;
  beforeEach(() => {
    db = freshDb();
    vi.stubEnv("TERRY_SECURE_TOKEN", TOKEN);
    bridge = new TerryBridge({ db, autonomyMode: "autonomous" });
  });
  afterEach(() => { db.close(); vi.unstubAllEnvs(); });

  it("stores the contract with the task in the same transaction", async () => {
    const contract = parseTaskContract({ acceptanceCriteria: ["c1"], riskClass: 2, idempotencyKey: "k-1" })!;
    const created = await bridge.submitTask({ token: TOKEN, goalId: "goal-c", title: "T1", contract });
    expect(created.status).toBe("queued");
    const stored = getTaskContract(db, created.taskId)!;
    expect(stored).toMatchObject({ riskClass: 2, acceptanceCriteria: ["c1"], idempotencyKey: "k-1", reworkOf: null, reworkDepth: 0 });
  });

  it("a repeated idempotencyKey returns the existing task and creates nothing, even with another title", async () => {
    const contract = parseTaskContract({ idempotencyKey: "same-key" })!;
    const first = await bridge.submitTask({ token: TOKEN, goalId: "goal-c", title: "Original", contract });
    const again = await bridge.submitTask({ token: TOKEN, goalId: "goal-c", title: "Other title", contract });
    expect(again).toMatchObject({ taskId: first.taskId, duplicate: true, taskStatus: "pending" });
    expect(again.approvalToken).toBeUndefined();
    expect(db.prepare("SELECT COUNT(*) AS n FROM task_graph").get().n).toBe(1);
    expect(findTaskByIdempotencyKey(db, "same-key")).toEqual({ taskId: first.taskId, status: "pending" });
  });

  it("refuses executionScope 'external' (no network work before the policy is approved)", async () => {
    const contract = parseTaskContract({ executionScope: "external" })!;
    await expect(bridge.submitTask({ token: TOKEN, goalId: "goal-c", title: "Web", contract }))
      .rejects.toThrow("TERRACKIA_SCOPE_NOT_ALLOWED");
    expect(db.prepare("SELECT COUNT(*) AS n FROM task_graph").get().n).toBe(0);
  });

  it("a legacy task stores no contract", async () => {
    const created = await bridge.submitTask({ token: TOKEN, goalId: "goal-c", title: "Legacy" });
    expect(getTaskContract(db, created.taskId)).toBeNull();
  });

  it("supervised mode: the contract is stored and the task still waits for approval", async () => {
    const supervised = new TerryBridge({ db, autonomyMode: "supervised" });
    const created = await supervised.submitTask({ token: TOKEN, goalId: "goal-c", title: "S", contract: parseTaskContract({ riskClass: 1 }) });
    expect(created.status).toBe("awaiting_approval");
    expect(created.approvalToken).toMatch(/^[a-f0-9]{64}$/);
    expect(getTaskContract(db, created.taskId)?.riskClass).toBe(1);
  });
});

describe("POST /v1/tasks with C1+ fields (gateway)", () => {
  let db: any;
  let gateway: AssistantGateway | undefined;
  afterEach(async () => { await gateway?.stop(); db?.close(); vi.unstubAllEnvs(); gateway = undefined; });

  async function start(): Promise<{ base: string; headers: Record<string, string> }> {
    db = freshDb();
    vi.stubEnv("TERRY_SECURE_TOKEN", TOKEN);
    gateway = new AssistantGateway({
      inference: { chat: vi.fn() } as unknown as UnifiedInferenceClient,
      db: { raw: db, getAgentState: () => "idle" } as unknown as AgenmotorDatabase,
      host: "127.0.0.1", port: 0, token: "api-token",
      terryBridge: new TerryBridge({ db, autonomyMode: "autonomous" }),
    });
    const status = await gateway.start();
    return { base: `http://127.0.0.1:${status.port}`, headers: { "content-type": "application/json", authorization: "Bearer api-token" } };
  }

  it("validates, stores, replays idempotently with 200 and shows the contract in GET /v1/tasks/:id", async () => {
    const { base, headers } = await start();
    const body = { goalId: "goal-c", title: "Contract task", acceptanceCriteria: ["contiene 391"], riskClass: 1, budget: { maxTokens: 2000 }, idempotencyKey: "gw-1" };
    const first = await fetch(`${base}/v1/tasks`, { method: "POST", headers, body: JSON.stringify(body) });
    expect(first.status).toBe(202);
    const created = await first.json() as { taskId: string };
    const replay = await fetch(`${base}/v1/tasks`, { method: "POST", headers, body: JSON.stringify(body) });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ taskId: created.taskId, duplicate: true });
    expect(db.prepare("SELECT COUNT(*) AS n FROM task_graph").get().n).toBe(1);

    const detail = await (await fetch(`${base}/v1/tasks/${created.taskId}`, { headers })).json() as any;
    expect(detail.task.contract).toMatchObject({
      executionScope: "local_analysis", riskClass: 1, acceptanceCriteria: ["contiene 391"],
      budget: { maxTokens: 2000, maxMinutes: 5 }, idempotencyKey: "gw-1",
    });
    expect(detail.task.evaluation).toBeNull();
  });

  it("answers 400 for an invalid contract and creates nothing", async () => {
    const { base, headers } = await start();
    const response = await fetch(`${base}/v1/tasks`, { method: "POST", headers, body: JSON.stringify({ goalId: "goal-c", title: "Bad", riskClass: 9 }) });
    expect(response.status).toBe(400);
    expect((await response.json() as any).error).toMatch(/^INVALID_TASK_CONTRACT: riskClass/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM task_graph").get().n).toBe(0);
  });

  it("answers 400 for executionScope 'external'", async () => {
    const { base, headers } = await start();
    const response = await fetch(`${base}/v1/tasks`, { method: "POST", headers, body: JSON.stringify({ goalId: "goal-c", title: "Web", executionScope: "external" }) });
    expect(response.status).toBe(400);
    expect((await response.json() as any).error).toMatch(/^TERRACKIA_SCOPE_NOT_ALLOWED/);
  });

  it("a legacy request is unchanged: 202, no contract", async () => {
    const { base, headers } = await start();
    const response = await fetch(`${base}/v1/tasks`, { method: "POST", headers, body: JSON.stringify({ goalId: "goal-c", title: "Legacy" }) });
    expect(response.status).toBe(202);
    const { taskId } = await response.json() as { taskId: string };
    const detail = await (await fetch(`${base}/v1/tasks/${taskId}`, { headers })).json() as any;
    expect(detail.task.contract).toBeNull();
  });
});
