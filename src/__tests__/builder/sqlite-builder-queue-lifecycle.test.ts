import type BetterSqlite3 from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SqliteBuilderQueue } from "../../builder/sqlite-builder-queue.js";
import { createGoal } from "../../orchestration/task-graph.js";
import { getGoalById, getTaskById, insertTask } from "../../state/database.js";
import { createInMemoryDb } from "../orchestration/test-db.js";

describe("SqliteBuilderQueue task graph lifecycle", () => {
  let db: BetterSqlite3.Database;

  beforeEach(() => {
    db = createInMemoryDb();
  });

  afterEach(() => {
    db.close();
  });

  it("unblocks dependents and completes the goal through the canonical task graph", async () => {
    const goal = createGoal(db, "Qwen integration", "Verify queue lifecycle");
    const firstId = insertTask(db, {
      goalId: goal.id,
      title: "Build artifact",
      description: "Create and verify artifact",
      status: "pending",
      executionScope: "local_write",
    });
    const secondId = insertTask(db, {
      goalId: goal.id,
      title: "Review artifact",
      description: "Review verified artifact",
      status: "blocked",
      dependencies: [firstId],
      executionScope: "local_write",
    });
    const queue = new SqliteBuilderQueue(db);

    const first = await queue.nextTask();
    expect(first?.id).toBe(firstId);
    await queue.saveCheckpoint({
      missionId: goal.id,
      taskId: firstId,
      status: "running",
      iteration: 1,
      updatedAt: new Date().toISOString(),
    });
    await queue.completeTask(firstId, JSON.stringify({ verified: true }));

    expect(getTaskById(db, secondId)?.status).toBe("pending");
    expect(getGoalById(db, goal.id)?.status).toBe("active");

    const second = await queue.nextTask();
    expect(second?.id).toBe(secondId);
    await queue.saveCheckpoint({
      missionId: goal.id,
      taskId: secondId,
      status: "running",
      iteration: 1,
      updatedAt: new Date().toISOString(),
    });
    await queue.completeTask(secondId, JSON.stringify({ reviewed: true }));

    expect(getTaskById(db, firstId)?.status).toBe("completed");
    expect(getTaskById(db, secondId)?.status).toBe("completed");
    expect(getGoalById(db, goal.id)?.status).toBe("completed");
  });

  it("propagates constructor failure into the goal lifecycle", async () => {
    const goal = createGoal(db, "Qwen failure", "Failure should be visible");
    const taskId = insertTask(db, {
      goalId: goal.id,
      title: "Fail safely",
      description: "Simulate a constructor failure",
      status: "pending",
      executionScope: "local_write",
    });
    const queue = new SqliteBuilderQueue(db);
    const task = await queue.nextTask();
    expect(task?.id).toBe(taskId);
    await queue.saveCheckpoint({
      missionId: goal.id,
      taskId,
      status: "running",
      iteration: 1,
      updatedAt: new Date().toISOString(),
    });

    await queue.failTask(taskId, "expected test failure");

    expect(getTaskById(db, taskId)?.status).toBe("failed");
    expect(getGoalById(db, goal.id)?.status).toBe("failed");
  });
  it("keeps remote-disconnect tasks blocked until an operator resumes the saved checkpoint", async () => {
    const goal = createGoal(db, "Kaggle disconnect", "Preserve work across remote inference outages");
    const taskId = insertTask(db, {
      goalId: goal.id,
      title: "Build after reconnect",
      description: "Continue after Kaggle endpoint is restored",
      status: "pending",
      executionScope: "local_write",
    });
    const queue = new SqliteBuilderQueue(db);
    const task = await queue.nextTask();
    expect(task?.id).toBe(taskId);
    await queue.saveCheckpoint({
      missionId: goal.id,
      taskId,
      status: "running",
      iteration: 2,
      lastObservation: "Partial work completed before Kaggle disconnected",
      updatedAt: new Date().toISOString(),
    });

    await queue.interruptTask(taskId);
    expect(getTaskById(db, taskId)?.status).toBe("blocked");
    expect(queue.getCheckpoint(taskId)?.status).toBe("interrupted");

    queue.resumeInterruptedTask(taskId, "Kaggle health and tool-call probe passed");
    expect(getTaskById(db, taskId)?.status).toBe("pending");
    expect(queue.getCheckpoint(taskId)?.status).toBe("queued");
    expect(queue.getCheckpoint(taskId)?.iteration).toBe(2);
    expect(queue.getCheckpoint(taskId)?.lastObservation).toContain("Kaggle health and tool-call probe passed");
  });

});
