import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocalWorkerPool } from "../orchestration/local-worker.js";
import { assignTask, createGoal, decomposeGoal, getReadyTasks } from "../orchestration/task-graph.js";
import type { TaskNode } from "../orchestration/task-graph.js";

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

  it("executes a task after the orchestrator persists the matching worker assignment", async () => {
    const { MIGRATION_V9 } = await import("../state/schema.js");
    db = new Database(":memory:");
    db.exec(MIGRATION_V9);
    const goal = createGoal(db, "Worker integration", "Verify an assigned worker can complete a task");
    decomposeGoal(db, goal.id, [{
      parentId: null,
      goalId: goal.id,
      title: "Complete assigned work",
      description: "Return a final response without external actions",
      status: "pending",
      assignedTo: null,
      agentRole: "generalist",
      priority: 50,
      dependencies: [],
      result: null,
    }]);
    const task = getReadyTasks(db)[0];
    const chat = vi.fn(async () => ({ content: "Worker completed the assigned task", toolCalls: [] }));
    const pool = new LocalWorkerPool({ db, inference: { chat } as any });
    const worker = pool.spawn(task);
    assignTask(db, task.id, worker.address);

    const deadline = Date.now() + 2_000;
    let status = "pending";
    while (Date.now() < deadline) {
      const row = db.prepare("SELECT status FROM task_graph WHERE id = ?").get(task.id) as { status: string };
      status = row.status;
      if (status === "completed" || status === "failed") break;
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }

    await pool.shutdown();
    expect(chat).toHaveBeenCalledOnce();
    expect(status).toBe("completed");
    expect(db.prepare("SELECT status FROM goals WHERE id = ?").get(goal.id)).toEqual({ status: "completed" });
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
