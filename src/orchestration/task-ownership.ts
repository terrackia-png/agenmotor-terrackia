export interface TaskExecutionScopeMetadata {
  metadata?: {
    executionScope?: string;
  };
}

/**
 * Qwen is the sole constructor for local_write tasks when enabled.
 * The orchestrator must not assign those rows to a local worker or parent
 * agent while the independent Qwen queue is polling the same task graph.
 */
export function filterTasksOwnedByQwen<T extends TaskExecutionScopeMetadata>(
  tasks: T[],
  qwenBuilderEnabled: boolean,
): T[] {
  if (!qwenBuilderEnabled) return tasks;
  return tasks.filter((task) => task.metadata?.executionScope !== "local_write");
}

/** Reject direct worker dispatch of a task reserved for the Qwen constructor. */
export function assertTaskCanRunInLocalWorker<T extends { id?: string } & TaskExecutionScopeMetadata>(
  task: T,
  qwenBuilderEnabled: boolean,
): void {
  if (qwenBuilderEnabled && task.metadata?.executionScope === "local_write") {
    throw new Error(
      `Task ${task.id ?? "(unknown)"} is owned by the Qwen constructor and cannot be dispatched to a local worker.`,
    );
  }
}
