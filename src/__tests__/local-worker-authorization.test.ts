import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalWorkerPool } from "../orchestration/local-worker.js";
import type { TaskNode } from "../orchestration/task-graph.js";
import type { ConwayClient } from "../types.js";

describe("local worker task authorization", () => {
  let db: Database.Database | undefined;

  afterEach(() => {
    db?.close();
    db = undefined;
  });

  function createPool() {
    db = new Database(":memory:");
    db.exec("CREATE TABLE task_graph (id TEXT PRIMARY KEY, status TEXT NOT NULL, assigned_to TEXT, started_at TEXT)");
    const chat = vi.fn(async () => ({ content: "unexpected execution" }));
    const pool = new LocalWorkerPool({
      db,
      inference: { chat } as any,
      conway: {} as ConwayClient,
      workerId: "authorization-test",
    });
    const task = {
      id: "task-auth-check",
      parentId: null,
      goalId: "goal-auth-check",
      title: "Authorization check",
      description: "This task must not run without an assigned row",
      status: "pending",
      assignedTo: null,
      agentRole: "generalist",
      priority: 1,
      dependencies: [],
      result: null,
      metadata: {
        estimatedCostCents: 0,
        actualCostCents: 0,
        maxRetries: 0,
        retryCount: 0,
        timeoutMs: 30_000,
        createdAt: new Date().toISOString(),
        startedAt: null,
        completedAt: null,
      },
    } as TaskNode;
    return { pool, task, chat };
  }

  it("refuses a task that has not been assigned in the database", async () => {
    const { pool, task, chat } = createPool();
    db!.prepare("INSERT INTO task_graph (id, status, assigned_to) VALUES (?, 'pending', NULL)").run(task.id);

    pool.spawn(task);
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(chat).not.toHaveBeenCalled();
    expect(db!.prepare("SELECT status FROM task_graph WHERE id = ?").get(task.id)).toEqual({ status: "pending" });
  });

  it("refuses an assignment owned by a different worker", async () => {
    const { pool, task, chat } = createPool();
    db!.prepare("INSERT INTO task_graph (id, status, assigned_to) VALUES (?, 'assigned', 'local://another-worker')").run(task.id);

    pool.spawn(task);
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(chat).not.toHaveBeenCalled();
    expect(db!.prepare("SELECT status, assigned_to AS assignedTo FROM task_graph WHERE id = ?").get(task.id))
      .toEqual({ status: "assigned", assignedTo: "local://another-worker" });
  });
});
