import { describe, expect, it } from "vitest";
import { filterTasksOwnedByQwen } from "../../orchestration/task-ownership.js";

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

  it("preserves existing worker behavior when Qwen is disabled", () => {
    expect(filterTasksOwnedByQwen(tasks, false)).toBe(tasks);
  });
});
