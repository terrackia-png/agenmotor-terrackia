import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { QwenBuilderService } from "../../builder/qwen-builder-service.js";
import { SqliteBuilderQueue } from "../../builder/sqlite-builder-queue.js";

describe("Qwen builder approval lifecycle", () => {
  let db: Database.Database | undefined;
  afterEach(() => { db?.close(); db = undefined; });

  function setup() {
    db = new Database(":memory:");
    db.exec(`
      CREATE TABLE goals (
        id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL, strategy TEXT, expected_revenue_cents INTEGER DEFAULT 0,
        actual_revenue_cents INTEGER DEFAULT 0, created_at TEXT NOT NULL DEFAULT '2026-01-01',
        deadline TEXT, completed_at TEXT
      );
      CREATE TABLE task_graph (
        id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, title TEXT NOT NULL,
        description TEXT NOT NULL, status TEXT NOT NULL,
        assigned_to TEXT, agent_role TEXT, priority INTEGER DEFAULT 50,
        dependencies TEXT DEFAULT '[]', result TEXT,
        estimated_cost_cents INTEGER DEFAULT 0, actual_cost_cents INTEGER DEFAULT 0,
        max_retries INTEGER DEFAULT 3, retry_count INTEGER DEFAULT 0,
        timeout_ms INTEGER DEFAULT 300000, execution_scope TEXT NOT NULL,
        created_at TEXT NOT NULL, started_at TEXT, completed_at TEXT
      );
      INSERT INTO goals (id, status) VALUES ('goal-1', 'active');
      INSERT INTO task_graph
        (id, goal_id, title, description, status, execution_scope, dependencies, priority, created_at)
      VALUES ('task-1', 'goal-1', 'Approval task', 'Requires approval', 'pending', 'local_write', '[]', 100, '2026-01-01');
    `);
  }

  it("resumes only after explicit approval and preserves the checkpoint", async () => {
    setup();
    const queue = new SqliteBuilderQueue(db!);
    let calls = 0;
    let sawApproval = false;
    const service = new QwenBuilderService(queue, {
      async execute(input) {
        calls++;
        if (calls === 1) {
          return {
            observation: "Paused for human approval",
            verificationPassed: false,
            verificationDetails: "Human approval required",
            awaitingApproval: true,
          };
        }
        sawApproval = input.checkpoint?.lastObservation?.includes("Human approval granted") ?? false;
        return {
          observation: "Approved task completed and verified",
          verificationPassed: true,
          verificationDetails: "Test executor verification passed",
        };
      },
    }, { workspace: process.cwd(), instructionFile: "INSTRUCCION_QWEN_BUILDER.md", maxIterationsPerTask: 3 });

    await service.initialize();
    await service.runOnce();
    expect(db!.prepare("SELECT status FROM task_graph WHERE id='task-1'").get()).toEqual({ status: "blocked" });

    queue.approveTask("task-1", "Approved by operator");
    expect(db!.prepare("SELECT status FROM task_graph WHERE id='task-1'").get()).toEqual({ status: "pending" });
    await service.runOnce();

    expect(calls).toBe(2);
    expect(sawApproval).toBe(true);
    expect(db!.prepare("SELECT status FROM task_graph WHERE id='task-1'").get()).toEqual({ status: "completed" });
    expect(queue.getCheckpoint("task-1")?.status).toBe("completed");
  });

  it("rejects an approval and marks the task failed", async () => {
    setup();
    const queue = new SqliteBuilderQueue(db!);
    const service = new QwenBuilderService(queue, {
      async execute() {
        return {
          observation: "Paused for human approval",
          verificationPassed: false,
          verificationDetails: "Human approval required",
          awaitingApproval: true,
        };
      },
    }, { workspace: process.cwd(), instructionFile: "INSTRUCCION_QWEN_BUILDER.md", maxIterationsPerTask: 2 });

    await service.initialize();
    await service.runOnce();
    queue.rejectTask("task-1", "Operator rejected");
    expect(db!.prepare("SELECT status FROM task_graph WHERE id='task-1'").get()).toEqual({ status: "failed" });
    expect(queue.getCheckpoint("task-1")?.status).toBe("failed");
  });

  it("atomically blocks the task and persists an awaiting-approval checkpoint", async () => {
    setup();
    const queue = new SqliteBuilderQueue(db!);
    const service = new QwenBuilderService(queue, {
      async execute() {
        return {
          observation: "Awaiting human approval: external action",
          verificationPassed: false,
          verificationDetails: "Human approval required",
          awaitingApproval: true,
        };
      },
    }, { workspace: process.cwd(), instructionFile: "INSTRUCCION_QWEN_BUILDER.md", maxIterationsPerTask: 2 });

    await service.initialize();
    await service.runOnce();

    expect(db!.prepare("SELECT status FROM task_graph WHERE id='task-1'").get()).toEqual({ status: "blocked" });
    const checkpoint = db!.prepare("SELECT status, checkpoint_json FROM qwen_builder_checkpoints WHERE task_id='task-1'").get() as {status:string;checkpoint_json:string};
    expect(checkpoint.status).toBe("awaiting_approval");
    expect(JSON.parse(checkpoint.checkpoint_json).status).toBe("awaiting_approval");
    expect(await queue.nextTask()).toBeNull();
  });
  it("preserves an interrupted checkpoint when the Kaggle inference request fails", async () => {
    setup();
    const queue = new SqliteBuilderQueue(db!);
    const service = new QwenBuilderService(queue, {
      async execute() {
        throw new Error("Kaggle endpoint temporarily unavailable");
      },
    }, { workspace: process.cwd(), instructionFile: "INSTRUCCION_QWEN_BUILDER.md", maxIterationsPerTask: 3 });

    await service.initialize();
    await expect(service.runOnce()).rejects.toThrow("Kaggle endpoint temporarily unavailable");
    expect(db!.prepare("SELECT status FROM task_graph WHERE id='task-1'").get()).toEqual({ status: "blocked" });
    expect(queue.getCheckpoint("task-1")?.status).toBe("interrupted");
    expect(queue.getCheckpoint("task-1")?.lastObservation).toContain("Check Kaggle endpoint before resuming");
  });

});
