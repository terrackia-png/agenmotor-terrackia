import type { Database } from "better-sqlite3";
import { ulid } from "ulid";
import {
  getGoalById,
  getReadyTasks as getReadyTaskRows,
  getTaskById,
  insertGoal,
  insertTask,
  updateGoalStatus,
  updateTaskStatus,
  withTransaction,
} from "../state/database.js";
import type { GoalRow, TaskGraphRow } from "../state/database.js";

export type TaskStatus =
  | "pending"
  | "awaiting_approval"
  | "assigned"
  | "running"
  | "completed"
  | "failed"
  | "blocked"
  | "cancelled";

export type GoalStatus = "active" | "completed" | "failed" | "paused";

export interface TaskResult {
  success: boolean;
  output: string;
  artifacts: string[];
  costCents: number;
  duration: number;
}

export interface TaskNode {
  id: string;
  parentId: string | null;
  goalId: string;
  title: string;
  description: string;
  status: TaskStatus;
  assignedTo: string | null;
  agentRole: string | null;
  priority: number;
  dependencies: string[];
  result: TaskResult | null;
  metadata: {
    estimatedCostCents: number;
    actualCostCents: number;
    maxRetries: number;
    retryCount: number;
    timeoutMs: number;
    createdAt: string;
    startedAt: string | null;
    completedAt: string | null;
  };
}

export interface Goal {
  id: string;
  title: string;
  description: string;
  status: GoalStatus;
  strategy: string | null;
  rootTasks: string[];
  expectedRevenueCents: number;
  actualRevenueCents: number;
  createdAt: string;
  deadline: string | null;
}

type DecomposeTaskInput = Omit<TaskNode, "id" | "metadata">;

type CycleTask = {
  id?: string;
  title?: string;
  parentId?: string | null;
  dependencies: string[];
};