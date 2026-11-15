import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteBuilderQueue } from "../../builder/sqlite-builder-queue.js";
import { getReadyTasks } from "../../state/database.js";

describe("Qwen builder runtime queue integration", () => {
  let db: Database.Database | undefined;
  afterEach(() => { db?.close(); db = undefined; });

  function setup() {
    db = new Database(":memory:");
    db.exec(
      "CREATE TABLE goals (id TEXT PRIMARY KEY, status TEXT NOT NULL);" +
      "CREATE TABLE task_graph (" +
      "id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL, " +
      "status TEXT NOT NULL, retry_count INTEGER DEFAULT 0, execution_scope TEXT NOT NULL DEFAULT 'external', " +
      "dependencies TEXT DEFAULT '[]', priority INTEGER DEFAULT 50, created_at TEXT NOT NULL, " +
      "started_at TEXT, result TEXT, completed_at TEXT);" +
      "INSERT INTO goals (id, status) VALUES ('goal-1', 'active');" +
      "INSERT INTO task_graph (id, goal_id, title, description, status, execution_scope, dependencies, priority, created_at) VALUES " +
      "('analysis-1', 'goal-1', 'Analysis', 'Read-only task', 'pending', 'local_analysis', '[]', 90, '2026-01-01')," +
      "('write-1', 'goal-1', 'Approved build', 'Approved local code change', 'pending', 'local_write', '[]', 80, '2026-01-02');"
    );
  }

  it("reserves local_write tasks for Qwen and keeps analysis tasks in the ordinary queue", async () => {
    setup();
    const ordinaryTasks = getReadyTasks(db!);
    expect(ordinaryTasks.map((task) => task.id)).toEqual(["analysis-1"]);
    const queue = new SqliteBuilderQueue(db!);
    const task = await queue.nextTask();
    expect(task).toMatchObject({ id: "write-1", missionId: "goal-1", status: "running", executionScope: "local_write" });
    expect(db!.prepare("SELECT status FROM task_graph WHERE id = 'analysis-1'").get()).toEqual({ status: "pending" });
    expect(db!.prepare("SELECT status FROM task_graph WHERE id = 'write-1'").get()).toEqual({ status: "running" });
    await queue.saveCheckpoint({ missionId: "goal-1", taskId: "write-1", status: "running", iteration: 1, updatedAt: new Date().toISOString() });
    await queue.completeTask("write-1", JSON.stringify({ verification: { passed: true } }));
    expect(db!.prepare("SELECT status FROM task_graph WHERE id = 'write-1'").get()).toEqual({ status: "completed" });
    expect(db!.prepare("SELECT status FROM qwen_builder_checkpoints WHERE task_id = 'write-1'").get()).toEqual({ status: "completed" });
  });

  it("does not claim missions while the parent goal is inactive", async () => {
    setup();
    db!.prepare("UPDATE goals SET status = 'paused' WHERE id = 'goal-1'").run();
    const queue = new SqliteBuilderQueue(db!);
    expect(await queue.nextTask()).toBeNull();
    expect(db!.prepare("SELECT status FROM task_graph WHERE id = 'write-1'").get()).toEqual({ status: "pending" });
  });
});
