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
