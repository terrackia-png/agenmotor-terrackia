import { describe, expect, it } from "vitest";
import { assertTaskCanRunInLocalWorker, filterTasksOwnedByQwen } from "../../orchestration/task-ownership.js";

describe("Qwen builder task ownership", () => {
  const tasks = [
    { id: "write", metadata: { executionScope: "local_write" } },
    { id: "read", metadata: { executionScope: "local_read" } },
    { id: "analysis", metadata: { executionScope: "local_analysis" } },
    { id: "external", metadata: { executionScope: "external" } },
    { id: "legacy", metadata: {} },
  ];

  it("reserves local_write tasks for Qwen while the builder is enabled", () => {
    expect(filterTasksOwnedByQwen(tasks, true).map((task) => task.id))
      .toEqual(["read", "analysis", "external", "legacy"]);
  });

  it("rejects direct worker dispatch of a Qwen-owned write task", () => {
    expect(() => assertTaskCanRunInLocalWorker(tasks[0], true))
      .toThrow("owned by the Qwen constructor");
    expect(() => assertTaskCanRunInLocalWorker(tasks[1], true)).not.toThrow();
  });

  it("preserves existing worker behavior when Qwen is disabled", () => {
    expect(filterTasksOwnedByQwen(tasks, false)).toBe(tasks);
  });
});
