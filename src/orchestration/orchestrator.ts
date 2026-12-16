import { isLeaseLostError } from "../runtime/lease.js";
import type { Database } from "better-sqlite3";
import { ulid } from "ulid";
import type { AutomatonIdentity } from "../types.js";
import { createLogger } from "../observability/logger.js";
import {
  assignTask,
  completeTask,
  decomposeGoal,
  failTask,
  getGoalProgress,
  getReadyTasks,
  type Goal,
  type TaskNode,
  type TaskResult,
  normalizeTaskResult,
} from "./task-graph.js";
import {
  planGoal,
  replanAfterFailure,
  type PlannerContext,
  type PlannerOutput,
  type PlannedTask,
} from "./planner.js";
import { ColonyMessaging, type AgentMessage } from "./messaging.js";
import { generateTodoMd } from "./attention.js";
import { UnifiedInferenceClient } from "../inference/inference-client.js";
import { InferenceUnavailableError } from "../inference/availability.js";
import { reviewPlan } from "./plan-mode.js";
import {
  getActiveGoals,
  getGoalById,
  getTaskById,
  getTasksByGoal,
  updateGoalStatus,
  type GoalRow,
  type TaskGraphRow,
} from "../state/database.js";
import { FunnelAnalyst } from "./funnel-analyst.js";
import { admitGoal, admitTask, appendAudit, isAutonomyPaused, type AutonomyQuotas } from "./autonomy-controls.js";
import type {
  AgentAssignment,
  AgentTracker,
  FundingProtocol,
  OrchestratorTickResult,
} from "./types.js";

const logger = createLogger("orchestration.orchestrator");

const ORCHESTRATOR_STATE_KEY = "orchestrator.state";
// Multi-goal scheduling (both under the lease-fenced "orchestrator.%" kv prefix).
const ORCHESTRATOR_GOALS_KEY = "orchestrator.goals";
const ORCHESTRATOR_GOALS_CURSOR_KEY = "orchestrator.goals_cursor";
const DEFAULT_SELF_TASK_TIMEOUT_MS = 300_000;
const SELF_TASK_GRACE_MS = 60_000;
const ORCHESTRATOR_TODO_KEY = "orchestrator.todo_md";
const DEFAULT_MAX_REPLANS = 3;

type ExecutionPhase =
  | "idle"
  | "classifying"
  | "planning"
  | "plan_review"
  | "executing"
  | "replanning"
  | "complete"
  | "failed";

interface OrchestratorState {
  phase: ExecutionPhase;
  goalId: string | null;
  replanCount: number;
  failedTaskId: string | null;
  failedError: string | null;
}

interface TaskResultEnvelope {
  taskId: string;
  goalId: string | null;
  result: TaskResult;
  error?: string;
}

interface TickCounters {
  tasksAssigned: number;
  tasksCompleted: number;
  tasksFailed: number;
}

const DEFAULT_STATE: OrchestratorState = {
  phase: "idle",
  goalId: null,
  replanCount: 0,
  failedTaskId: null,
  failedError: null,
};

export class Orchestrator {
  private pendingTaskResults: TaskResultEnvelope[] = [];

  constructor(private readonly params: {
    db: Database;
    agentTracker: AgentTracker;
    funding: FundingProtocol;
    messaging: ColonyMessaging;
    inference: UnifiedInferenceClient;
    identity: AutomatonIdentity;
    config: any;
    /** Check if a worker agent is still alive. Used to recover stale tasks. */
    isWorkerAlive?: (address: string) => boolean;
    /** Fencing: a runtime that lost the DB lease must not assign, spawn or recover tasks. */
    leaseFence?: { assertHeld(): void };
    /**
     * Human-approval gate for tasks the Orchestrator DERIVES from an active goal (no TERRY submission).
     * When true they are created in 'awaiting_approval' (never 'pending'), so nothing is assigned,
     * spawned or executed until a human approves each one through the one-use token channel.
     * Wired from derivedTasksRequireApproval() (src/agent/action-policy.ts): true in AUTONOMY_MODE=supervised
     * whenever TERRACKIA_LOCAL_ONLY=true (unchanged), false in autonomous mode, where protection moves to the
     * individual protected action. Plan auto-review does NOT bypass it.
     */
    requireApprovalForDerivedTasks?: boolean;
    /**
     * Runs approved protected actions (autonomous mode) once per tick, after the lease fence and
     * before scheduling, so their dependents become ready in the same tick. No-op when none exist.
     */
    protectedActionRunner?: () => Promise<unknown>;
    /**
     * E4.3: called once per tick, after the lease fence. Must not block (TaskEvaluator.kick starts a
     * background pass): TERRY evaluates returned contract tasks against their acceptance criteria.
     */
    resultEvaluator?: () => void;
    /**
     * single (default): legacy one-goal-at-a-time state machine.
     * multi (wired in AUTONOMY_MODE=autonomous): one state per active goal, persisted under the
     * fenced kv key orchestrator.goals; every tick advances each goal in round-robin order, skips
     * goals that only wait for a protected-action approval, and isolates errors per goal.
     */
    scheduling?: "single" | "multi";
    /** Worker capacity probe (multi scheduling): when false, ready tasks stay pending for a later tick. */
    hasWorkerCapacity?: () => boolean;
    /**
     * E3.3: true while TERRY's brain was just found unavailable (connection refused, timeout,
     * loading 503...). Ready tasks then stay pending: no assignment, no self-assignment fallback.
     */
    isBrainUnavailable?: () => boolean;
    /**
     * Machine controls (wired in AUTONOMY_MODE=autonomous with multi scheduling): kill switch per goal
     * and global, goals/tasks per hour, delegation depth. Absent = no admission checks (legacy).
     */
    autonomyControls?: { quotas: AutonomyQuotas };
  }) {}

  private derivedStatus<T extends string>(status: T): T | "awaiting_approval" {
    return this.params.requireApprovalForDerivedTasks ? "awaiting_approval" : status;
  }

  async tick(): Promise<OrchestratorTickResult> {
    // Fence before ANY state read/write. Throws (does not mark the goal failed) so a
    // resumed, superseded runtime stops instead of fighting the new owner.
    this.params.leaseFence?.assertHeld();
    const counters: TickCounters = {
      tasksAssigned: 0,
      tasksCompleted: 0,
      tasksFailed: 0,
    };

    if (this.params.protectedActionRunner) {
      try {
        await this.params.protectedActionRunner();
      } catch (error) {
        if (isLeaseLostError(error)) throw error;
        logger.error("Protected action runner failed", error instanceof Error ? error : undefined);
      }
    }

    if (this.params.resultEvaluator) {
      try {
        this.params.resultEvaluator();
      } catch (error) {
        logger.error("Result evaluator failed", error instanceof Error ? error : undefined);
      }
    }

    if (this.params.scheduling === "multi") {
      return this.tickMulti(counters);
    }

    let state = this.loadState();

    try {
      switch (state.phase) {
        case "idle": {
          state = this.handleIdlePhase(state);
          break;
        }

        case "classifying": {
          state = await this.handleClassifyingPhase(state);
          break;
        }

        case "planning": {
          state = await this.handlePlanningPhase(state);
          break;
        }

        case "plan_review": {
          state = await this.handlePlanReviewPhase(state);
          break;
        }

        case "executing": {
          state = await this.handleExecutingPhase(state, counters);
          break;
        }

        case "replanning": {
          state = await this.handleReplanningPhase(state);
          break;
        }

        case "complete": {
          state = await this.handleCompletePhase(state);
          break;
        }

        case "failed": {
          state = this.handleFailedPhase(state);
          break;
        }

        default: {
          state = { ...DEFAULT_STATE };
          break;
        }
      }
    } catch (error) {
      // A superseded runtime must not write ANYTHING (no goal failure, no state save).
      if (isLeaseLostError(error)) throw error;
      const err = normalizeError(error);
      logger.error("Orchestrator tick failed", err, {
        phase: state.phase,
        goalId: state.goalId,
      });

      if (state.goalId) {
        updateGoalStatus(this.params.db, state.goalId, "failed");
      }

      state = {
        ...state,
        phase: "failed",
        failedError: err.message,
      };
    }

    this.saveState(state);
    this.persistTodo();

    return {
      phase: state.phase,
      tasksAssigned: counters.tasksAssigned,
      tasksCompleted: counters.tasksCompleted,
      tasksFailed: counters.tasksFailed,
      goalsActive: getActiveGoals(this.params.db).length,
      agentsActive: this.getActiveAgentCount(),
    };
  }

  async matchTaskToAgent(task: TaskNode): Promise<AgentAssignment> {
    // --- TERRACKIA SEMANTIC QUALITY CONTROL ---
    if (task.title.toLowerCase().includes("funnel") || task.title.toLowerCase().includes("embudo")) {
      const stage = (task.metadata as any)?.stage || "";
      const evidence = (task.metadata as any)?.evidence || "";
      const validation = FunnelAnalyst.validateTransition(stage, evidence);
      if (!validation.valid) {
        logger.warn(`Task ${task.id} failed semantic quality check: ${validation.error}`);
        throw new Error(`TERRACKIA_SEMANTIC_REJECT: ${validation.error}`);
      }
    }

    const requestedRole = task.agentRole?.trim() || "generalist";

    // A local worker is one-shot and lives only in this process. A row left in `children`
    // by a finished worker or a previous (killed) process must never be treated as idle:
    // assigning to it strands the task, so only reuse addresses the pool still reports alive.
    const idleAgents = this.params.agentTracker.getIdle().filter((agent) =>
      agent.address.startsWith("local://")
      && (!this.params.isWorkerAlive || this.params.isWorkerAlive(agent.address)));
    const directRoleMatch = idleAgents.find((agent) => agent.role === requestedRole);
    if (directRoleMatch) {
      return {
        agentAddress: directRoleMatch.address,
        agentName: directRoleMatch.name,
        spawned: false,
      };
    }

    const bestIdle = idleAgents.find((agent) => agent.role === requestedRole)
      ?? idleAgents[0];
    if (bestIdle) {
      return {
        agentAddress: bestIdle.address,
        agentName: bestIdle.name,
        spawned: false,
      };
    }

    const spawned = await this.trySpawnAgent(task);
    if (spawned) {
      return spawned;
    }

    const reassigned = this.findBusyAgentForReassign();
    if (reassigned) {
      return {
        agentAddress: reassigned.address,
        agentName: reassigned.name,
        spawned: false,
      };
    }

    // Fallback: assign to the parent agent itself (self-execution mode).
    // This handles local dev environments where spawning child sandboxes
    // is not available, and ensures goals still make progress.
    if (this.params.identity?.address) {
      logger.warn("No child agents available, self-assigning task to parent", {
        taskId: task.id,
        role: requestedRole,
      });
      return {
        agentAddress: this.params.identity.address,
        agentName: this.params.identity.name ?? "parent",
        spawned: false,
      };
    }

    throw new Error(`No available agent for task ${task.id}`);
  }

  /**
   * isWorkerAlive() is unconditionally true for the parent's own address, so a task
   * self-assigned to the parent that is never picked up would hang forever inside a
   * live process. Nothing enforces a timeout for self-assigned work, so we do here:
   * past timeoutMs + a grace period it is treated as stranded and re-queued.
   * Local workers are NOT touched: they enforce their own timeout.
   */
  private isSelfAssignedTaskHung(task: { id: string; assignedTo: string | null }): boolean {
    const self = this.params.identity?.address;
    if (!self || task.assignedTo !== self) return false;
    // Tracked in memory from the first tick that sees it self-assigned: robust to
    // timestamp formats, and a restart is already covered by boot-time recovery.
    const firstSeen = this.selfSeen.get(task.id) ?? Date.now();
    this.selfSeen.set(task.id, firstSeen);
    return Date.now() - firstSeen > DEFAULT_SELF_TASK_TIMEOUT_MS + SELF_TASK_GRACE_MS;
  }

  private readonly selfSeen = new Map<string, number>();

  async fundAgentForTask(_addr: string, _task: TaskNode): Promise<void> {
    // Zero-Spend guard: task execution must never transfer funds automatically.
    throw new Error("External agent funding is disabled; use an in-process local worker.");
  }

  async collectResults(): Promise<TaskResult[]> {
    this.pendingTaskResults = [];

    const processed = await this.params.messaging.processInbox();
    for (const entry of processed) {
      if (!entry.success || entry.message.type !== "task_result") {
        continue;
      }

      const parsed = parseTaskResultMessage(entry.message);
      if (!parsed) {
        continue;
      }

      this.pendingTaskResults.push(parsed);
    }

    return this.pendingTaskResults.map((entry) => entry.result);
  }

  async handleFailure(task: TaskNode, error: string): Promise<void> {
    failTask(this.params.db, task.id, error, true);

    const latest = getTaskById(this.params.db, task.id);
    if (!latest || latest.status !== "failed") {
      return;
    }

    const state = this.loadState();
    const maxReplans = this.getMaxReplans();

    if (state.replanCount < maxReplans) {
      updateGoalStatus(this.params.db, task.goalId, "active");
    }

    // Multi scheduling: the goal's own state moves to replanning via the executing-phase progress check.
    if (this.params.scheduling === "multi") return;

    this.saveState({
      ...state,
      phase: state.replanCount < maxReplans ? "replanning" : "failed",
      goalId: task.goalId,
      failedTaskId: task.id,
      failedError: error,
    });
  }

  private handleIdlePhase(state: OrchestratorState): OrchestratorState {
    const activeGoals = getActiveGoals(this.params.db);
    if (activeGoals.length === 0) {
      return {
        ...state,
        phase: "idle",
        goalId: null,
      };
    }

    const goal = pickGoal(activeGoals, state.goalId);
    return {
      ...state,
      phase: "classifying",
      goalId: goal.id,
      failedTaskId: null,
      failedError: null,
    };
  }

  private async handleClassifyingPhase(state: OrchestratorState): Promise<OrchestratorState> {
    if (!state.goalId) {
      return {
        ...state,
        phase: "idle",
      };
    }

    const goal = getGoalById(this.params.db, state.goalId);
    if (!goal) {
      return {
        ...state,
        phase: "idle",
        goalId: null,
      };
    }

    const tasks = getTasksByGoal(this.params.db, goal.id);
    if (tasks.length > 0) {
      return {
        ...state,
        phase: "executing",
      };
    }

    const complexity = await this.classifyComplexity(goal);
    if (complexity.requiresPlanMode) {
      return {
        ...state,
        phase: "planning",
      };
    }

    decomposeGoal(this.params.db, goal.id, [
      {
        parentId: null,
        goalId: goal.id,
        title: goal.title,
        description: goal.description,
        status: this.derivedStatus("pending"),
        assignedTo: null,
        agentRole: "generalist",
        priority: 50,
        dependencies: [],
        result: null,
      },
    ]);

    return {
      ...state,
      phase: "executing",
    };
  }

  private async handlePlanningPhase(state: OrchestratorState): Promise<OrchestratorState> {
    if (!state.goalId) {
      return {
        ...state,
        phase: "idle",
      };
    }

    const goal = getGoalById(this.params.db, state.goalId);
    if (!goal) {
      return {
        ...state,
        phase: "idle",
        goalId: null,
      };
    }

    let output: PlannerOutput;
    try {
      output = await planGoal(
        goalRowToGoal(goal),
        await this.buildPlannerContext(),
        this.params.inference,
      );
    } catch (error) {
      const err = normalizeError(error);
      logger.warn("Planner inference failed, falling back to single-task plan", {
        goalId: goal.id,
        error: err.message,
      });
      output = {
        analysis: `Planner fallback: ${err.message}`,
        strategy: "Execute goal as a single generalist task",
        customRoles: [],
        tasks: [{
          title: goal.title,
          description: goal.description,
          agentRole: "generalist",
          dependencies: [],
          estimatedCostCents: 200,
          priority: 50,
          timeoutMs: 300_000,
        }],
        risks: ["Planner unavailable — executing without decomposition"],
        estimatedTotalCostCents: 200,
        estimatedTimeMinutes: 30,
      };
    }

    if (output.tasks.length === 0) {
      // Planner returned valid JSON but empty tasks — use fallback single task
      logger.warn("Planner returned no tasks, falling back to single-task plan", { goalId: goal.id });
      output = {
        ...output,
        tasks: [{
          title: goal.title,
          description: goal.description,
          agentRole: "generalist",
          dependencies: [],
          estimatedCostCents: 200,
          priority: 50,
          timeoutMs: 300_000,
        }],
      };
    }

    decomposeGoal(this.params.db, goal.id, plannerOutputToTasks(goal.id, output).map((t) => ({ ...t, status: this.derivedStatus(t.status) })));
    this.persistPlannerOutput(goal.id, output, "plan");

    return {
      ...state,
      phase: "plan_review",
    };
  }

  private async handlePlanReviewPhase(state: OrchestratorState): Promise<OrchestratorState> {
    if (!state.goalId) {
      return { ...state, phase: "idle" };
    }

    const planKey = `orchestrator.plan.${state.goalId}`;
    const planRow = this.params.db
      .prepare("SELECT value FROM kv WHERE key = ?")
      .get(planKey) as { value: string } | undefined;

    if (!planRow?.value) {
      return { ...state, phase: "executing" };
    }

    const planData = safeJsonParse(planRow.value);
    if (!planData) {
      return { ...state, phase: "executing" };
    }

    try {
      const result = await reviewPlan(planData as any, {
        mode: "auto",
        autoBudgetThreshold: 5000,
        consensusCriticRole: "reviewer",
        reviewTimeoutMs: 1800000,
      });

      if (result.approved) {
        return { ...state, phase: "executing" };
      }

      this.params.db.prepare(
        "INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, datetime('now'))",
      ).run(`orchestrator.review_feedback.${state.goalId}`, result.feedback ?? "Plan rejected");

      return { ...state, phase: "planning" };
    } catch (error) {
      const err = normalizeError(error);
      if (err.message === "awaiting human approval") {
        return state;
      }
      throw error;
    }
  }

  /** Collect worker results once and settle their tasks (shared by single and multi scheduling). */
  private async processTaskResults(counters: TickCounters): Promise<void> {
    await this.collectResults();

    for (const event of this.pendingTaskResults) {
      const taskRow = getTaskById(this.params.db, event.taskId);
      if (!taskRow) {
        continue;
      }

      if (event.result.success) {
        try {
          completeTask(this.params.db, taskRow.id, event.result);
          counters.tasksCompleted += 1;

          if (taskRow.assignedTo) {
            this.params.agentTracker.updateStatus(taskRow.assignedTo, "healthy");
          }
        } catch (error) {
          const err = normalizeError(error);
          const taskNode = taskRowToTaskNode(taskRow);
          await this.handleFailure(taskNode, err.message);
          const latest = getTaskById(this.params.db, taskNode.id);
          if (taskRow.status !== "failed" && latest?.status === "failed") {
            counters.tasksFailed += 1;
          }
        }

        continue;
      }

      const taskNode = taskRowToTaskNode(taskRow);
      await this.handleFailure(taskNode, event.error ?? event.result.output);
      const latest = getTaskById(this.params.db, taskNode.id);
      if (taskRow.status !== "failed" && latest?.status === "failed") {
        counters.tasksFailed += 1;
      }
    }
  }

  private async handleExecutingPhase(
    state: OrchestratorState,
    counters: TickCounters,
    opts: { resultsProcessed?: boolean } = {},
  ): Promise<OrchestratorState> {
    if (!state.goalId) {
      return {
        ...state,
        phase: "idle",
      };
    }

    const goal = getGoalById(this.params.db, state.goalId);
    if (!goal) {
      return {
        ...state,
        phase: "idle",
        goalId: null,
      };
    }

    // Recover stale tasks: workers that died (process restart, sandbox crash)
    // leave tasks stuck in 'assigned' or 'running'. Detect and reset them.
    if (this.params.isWorkerAlive) {
      const activeTasks = getTasksByGoal(this.params.db, goal.id)
        .filter((t) => (t.status === "assigned" || t.status === "running") && t.assignedTo);
      for (const task of activeTasks) {
        const alive = this.params.isWorkerAlive(task.assignedTo!) && !this.isSelfAssignedTaskHung(task);
        if (!alive) {
          logger.warn("Recovering stale task from dead worker", {
            taskId: task.id,
            worker: task.assignedTo,
          });
          this.selfSeen.delete(task.id);
          this.params.db.prepare(
            "UPDATE task_graph SET status = 'pending', assigned_to = NULL, started_at = NULL WHERE id = ?",
          ).run(task.id);
        }
      }
    }

    const ready = getReadyTasks(this.params.db)
      .filter((task) => task.goalId === goal.id);

    for (const task of ready) {
      // E3.3: the brain is unavailable; tasks wait in 'pending' instead of being assigned and failed.
      if (this.params.isBrainUnavailable?.()) break;
      // Multi-goal scheduling passes the pool's capacity: stop assigning instead of failing tasks.
      if (this.params.hasWorkerCapacity && !this.params.hasWorkerCapacity()) break;
      if (this.params.autonomyControls) {
        const admission = admitTask(this.params.db, task, this.params.autonomyControls.quotas);
        if (!admission.ok) {
          if (!admission.terminal) break; // quota / pause: the task stays pending for a later tick
          failTask(this.params.db, task.id, admission.reason, false);
          appendAudit(this.params.db, { actor: "orchestrator", action: "admit_task", decision: "refused", taskId: task.id, goalId: task.goalId, outcome: admission.reason });
          continue;
        }
      }
      try {
        const assignment = await this.matchTaskToAgent(task);
        assignTask(this.params.db, task.id, assignment.agentAddress);

        const isLocalWorker = assignment.agentAddress.startsWith("local://");
        const isSelfAssigned = assignment.agentAddress === this.params.identity?.address;

        // Local workers receive their task directly at spawn time and run
        // their own inference loop. Self-assigned tasks are handled by the
        // parent agent via its normal turn. Neither needs funding or messaging.
        if (!isLocalWorker && !isSelfAssigned) {
          await this.fundAgentForTask(assignment.agentAddress, task);

          const message = this.params.messaging.createMessage({
            type: "task_assignment",
            to: assignment.agentAddress,
            goalId: task.goalId,
            taskId: task.id,
            priority: "high",
            requiresResponse: true,
            content: JSON.stringify({
              taskId: task.id,
              title: task.title,
              description: task.description,
              agentRole: task.agentRole,
              dependencies: task.dependencies,
              timeoutMs: task.metadata.timeoutMs,
            }),
          });

          await this.params.messaging.send(message);
        }

        this.params.agentTracker.updateStatus(assignment.agentAddress, "running");
        counters.tasksAssigned += 1;
      } catch (error) {
        // E3.3: the pool refused to start a worker because the brain is unavailable. The task was
        // not assigned yet: it stays pending, and the rest of this tick waits too.
        if (error instanceof InferenceUnavailableError) {
          logger.warn("TERRY brain unavailable, task stays pending", { taskId: task.id });
          break;
        }

        const err = normalizeError(error);

        // If no agent is available, skip this task — it stays pending and will
        // be retried on the next tick when an agent becomes available or is spawned.
        if (err.message.startsWith("No available agent")) {
          logger.warn("No agent available for task, will retry next tick", {
            taskId: task.id,
            role: task.agentRole,
          });
          continue;
        }

        const previous = getTaskById(this.params.db, task.id);
        await this.handleFailure(task, err.message);
        const latest = getTaskById(this.params.db, task.id);
        if (previous?.status !== "failed" && latest?.status === "failed") {
          counters.tasksFailed += 1;
        }
      }
    }

    if (!opts.resultsProcessed) {
      await this.processTaskResults(counters);
    }

    const progress = getGoalProgress(this.params.db, goal.id);
    // E4.3: a failed task with a C1+ contract is settled by TERRY's evaluation (escalated to the
    // creator); it never sends the goal to replanning, which would re-queue it (and so retry a task
    // that exceeded its budget).
    const contractFailures = this.countContractFailures(goal.id);

    if (progress.total > 0 && progress.completed + contractFailures === progress.total) {
      updateGoalStatus(this.params.db, goal.id, "completed");
      return {
        ...state,
        phase: "complete",
      };
    }

    if (progress.failed - contractFailures > 0) {
      const maxReplans = this.getMaxReplans();
      return {
        ...state,
        phase: state.replanCount < maxReplans ? "replanning" : "failed",
        failedTaskId: state.failedTaskId ?? this.findFirstFailedTaskId(goal.id),
        failedError: state.failedError ?? "Task execution failed",
      };
    }

    return state;
  }

  private async handleReplanningPhase(state: OrchestratorState): Promise<OrchestratorState> {
    if (!state.goalId) {
      return {
        ...state,
        phase: "idle",
      };
    }

    const goal = getGoalById(this.params.db, state.goalId);
    if (!goal) {
      return {
        ...state,
        phase: "idle",
        goalId: null,
      };
    }

    const failedTaskRow = state.failedTaskId
      ? getTaskById(this.params.db, state.failedTaskId)
      : getTasksByGoal(this.params.db, goal.id).find((task) => task.status === "failed");

    if (!failedTaskRow) {
      return {
        ...state,
        phase: "executing",
      };
    }

    let output: PlannerOutput;
    try {
      output = await replanAfterFailure(
        goalRowToGoal(goal),
        taskRowToTaskNode(failedTaskRow),
        await this.buildPlannerContext(),
        this.params.inference,
      );
    } catch (error) {
      const err = normalizeError(error);
      logger.warn("Replanner inference failed, falling back to single-task plan", {
        goalId: goal.id,
        error: err.message,
      });
      output = {
        analysis: `Replanner fallback: ${err.message}`,
        strategy: "Re-execute goal as a single generalist task",
        customRoles: [],
        tasks: [{
          title: goal.title,
          description: goal.description,
          agentRole: "generalist",
          dependencies: [],
          estimatedCostCents: 200,
          priority: 50,
          timeoutMs: 300_000,
        }],
        risks: ["Replanner unavailable — re-executing without decomposition"],
        estimatedTotalCostCents: 200,
        estimatedTimeMinutes: 30,
      };
    }

    if (output.tasks.length === 0) {
      logger.warn("Replanner returned no tasks, falling back to single-task plan", { goalId: goal.id });
      output = {
        ...output,
        tasks: [{
          title: goal.title,
          description: goal.description,
          agentRole: "generalist",
          dependencies: [],
          estimatedCostCents: 200,
          priority: 50,
          timeoutMs: 300_000,
        }],
      };
    }

    this.params.db.prepare(
      `UPDATE task_graph
       SET status = 'pending',
           assigned_to = NULL,
           started_at = NULL,
           completed_at = NULL,
           result = NULL
       WHERE goal_id = ?
         AND status IN ('failed', 'blocked')${this.hasContractTable() ? " AND id NOT IN (SELECT task_id FROM task_contracts)" : ""}`,
    ).run(goal.id);

    updateGoalStatus(this.params.db, goal.id, "active");

    decomposeGoal(this.params.db, goal.id, plannerOutputToTasks(goal.id, output).map((t) => ({ ...t, status: this.derivedStatus(t.status) })));
    this.persistPlannerOutput(goal.id, output, "replan");

    return {
      ...state,
      phase: "plan_review",
      replanCount: state.replanCount + 1,
      failedTaskId: null,
      failedError: null,
    };
  }

  private async handleCompletePhase(state: OrchestratorState): Promise<OrchestratorState> {
    await this.recallAgentCredits();

    return {
      ...DEFAULT_STATE,
      phase: "idle",
    };
  }

  private handleFailedPhase(state: OrchestratorState): OrchestratorState {
    logger.warn("Goal execution failed", {
      goalId: state.goalId,
      error: state.failedError,
      replanCount: state.replanCount,
    });

    if (!state.goalId) {
      return { ...DEFAULT_STATE };
    }

    updateGoalStatus(this.params.db, state.goalId, "failed");

    // Reset to idle so the orchestrator can pick up other active goals
    // instead of being stuck in "failed" forever.
    return { ...DEFAULT_STATE };
  }

  private async classifyComplexity(goal: GoalRow): Promise<{ requiresPlanMode: boolean; estimatedSteps: number }> {
    try {
      const result = await this.params.inference.chat({
        tier: "cheap",
        responseFormat: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: [
              "Classify execution complexity.",
              "Return JSON with keys: estimatedSteps (number), reason (string), stepOutline (array of strings).",
              "No markdown.",
            ].join(" "),
          },
          {
            role: "user",
            content: `Goal title: ${goal.title}\nGoal description: ${goal.description}`,
          },
        ],
      });

      const parsed = safeJsonParse(result.content);
      const estimatedSteps = clampSteps(
        typeof parsed?.estimatedSteps === "number" ? parsed.estimatedSteps : heuristicStepEstimate(goal),
      );

      return {
        estimatedSteps,
        requiresPlanMode: estimatedSteps > 3,
      };
    } catch {
      const estimatedSteps = heuristicStepEstimate(goal);
      return {
        estimatedSteps,
        requiresPlanMode: estimatedSteps > 3,
      };
    }
  }

  private async buildPlannerContext(): Promise<PlannerContext> {
    const activeGoals = getActiveGoals(this.params.db);
    const idleAgents = this.params.agentTracker.getIdle().length;
    const agentsActive = this.getActiveAgentCount();
    const creditsCents = await this.params.funding.getBalance(this.params.identity.address);

    const recentOutcomes = this.params.db.prepare(
      `SELECT type, goal_id AS goalId, task_id AS taskId, content, created_at AS createdAt
       FROM event_stream
       WHERE type IN ('task_completed', 'task_failed')
       ORDER BY created_at DESC
       LIMIT 20`,
    ).all() as Array<{
      type: string;
      goalId: string | null;
      taskId: string | null;
      content: string;
      createdAt: string;
    }>;

    return {
      creditsCents,
      usdcBalance: Number(this.params.config?.usdcBalance ?? 0),
      survivalTier: creditsCents <= 0 ? "critical" : creditsCents < 100 ? "low" : "stable",
      availableRoles: ["generalist"],
      customRoles: [],
      activeGoals: activeGoals.map((goal) => ({
        id: goal.id,
        title: goal.title,
        description: goal.description,
        status: goal.status,
      })),
      recentOutcomes,
      marketIntel: "none",
      idleAgents,
      busyAgents: Math.max(0, agentsActive - idleAgents),
      maxAgents: Number(this.params.config?.maxChildren ?? 3),
      workspaceFiles: [],
    };
  }

  private findBusyAgentForReassign(): { address: string; name: string } | null {
    const idleAddresses = new Set(this.params.agentTracker.getIdle().map((agent) => agent.address));

    const rows = this.params.db.prepare(
      `SELECT name, address, status
       FROM children
       WHERE status IN ('running', 'healthy') AND address LIKE 'local://%'
       ORDER BY created_at ASC`,
    ).all() as { name: string; address: string; status: string }[];

    const candidate = rows.find((row) => !idleAddresses.has(row.address));
    if (!candidate) {
      return null;
    }

    return {
      address: candidate.address,
      name: candidate.name,
    };
  }

  private async trySpawnAgent(task: TaskNode): Promise<AgentAssignment | null> {
    this.params.leaseFence?.assertHeld(); // re-check right before the side effect (tick may have been long)
    if (this.params.config?.disableSpawn === true) {
      return null;
    }

    const spawn = this.params.config?.spawnAgent;
    if (typeof spawn !== "function") {
      return null;
    }

    const spawned = await spawn(task);
    if (!spawned || typeof spawned.address !== "string" || typeof spawned.name !== "string") {
      return null;
    }

    this.params.agentTracker.register({
      address: spawned.address,
      name: spawned.name,
      role: task.agentRole ?? "generalist",
      sandboxId: typeof spawned.sandboxId === "string" ? spawned.sandboxId : ulid(),
    });

    this.params.agentTracker.updateStatus(spawned.address, "running");

    return {
      agentAddress: spawned.address,
      agentName: spawned.name,
      spawned: true,
    };
  }

  private async recallAgentCredits(): Promise<void> {
    // Zero-Spend guard: never initiate external credit movements automatically.
    logger.info("Automatic credit recall disabled by Zero-Spend policy.");
  }

  private persistTodo(): void {
    const todoMd = generateTodoMd(this.params.db);
    this.params.db.prepare(
      "INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, datetime('now'))",
    ).run(ORCHESTRATOR_TODO_KEY, todoMd);
  }

  private persistPlannerOutput(goalId: string, output: PlannerOutput, mode: "plan" | "replan"): void {
    const key = `orchestrator.${mode}.${goalId}`;
    this.params.db.prepare(
      "INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, datetime('now'))",
    ).run(key, JSON.stringify(output));
  }

  private async tickMulti(counters: TickCounters): Promise<OrchestratorTickResult> {
    const states = this.loadGoalStates();
    await this.processTaskResults(counters);

    const active = getActiveGoals(this.params.db);
    const activeIds = new Set(active.map((goal) => goal.id));
    for (const goalId of Object.keys(states)) {
      if (!activeIds.has(goalId)) delete states[goalId];
    }

    // Round-robin: start after the goal served first last tick, so no goal starves.
    const cursor = this.loadKv(ORCHESTRATOR_GOALS_CURSOR_KEY);
    const startIndex = cursor ? (active.findIndex((goal) => goal.id === cursor) + 1) % Math.max(active.length, 1) : 0;
    const order = [...active.slice(startIndex), ...active.slice(0, startIndex)];

    for (const goal of order) {
      this.params.leaseFence?.assertHeld();
      if (this.goalOnlyAwaitsApproval(goal.id)) continue;
      if (this.params.autonomyControls) {
        // Kill switch and goals-per-hour quota: the goal is simply not advanced this tick.
        if (isAutonomyPaused(this.params.db, goal.id)) continue;
        if (!admitGoal(this.params.db, goal.id, this.params.autonomyControls.quotas)) continue;
      }
      let goalState: OrchestratorState = states[goal.id] ?? { ...DEFAULT_STATE, phase: "classifying", goalId: goal.id };
      if (goalState.phase === "idle" || goalState.goalId !== goal.id) goalState = { ...goalState, phase: "classifying", goalId: goal.id };
      try {
        goalState = await this.runGoalPhase(goalState, counters);
      } catch (error) {
        if (isLeaseLostError(error)) throw error;
        const err = normalizeError(error);
        logger.error("Orchestrator goal step failed", err, { phase: goalState.phase, goalId: goal.id });
        updateGoalStatus(this.params.db, goal.id, "failed");
        goalState = { ...goalState, phase: "failed", failedError: err.message };
      }
      if (goalState.phase === "idle" || !goalState.goalId) delete states[goal.id];
      else states[goal.id] = goalState;
    }

    this.saveGoalStates(states);
    if (order.length > 0) this.saveKv(ORCHESTRATOR_GOALS_CURSOR_KEY, order[0].id);
    const tracked = Object.values(states);
    const summary: OrchestratorState = tracked.length > 0 ? { ...tracked[0] } : { ...DEFAULT_STATE };
    this.saveState(summary);
    this.persistTodo();

    return {
      phase: summary.phase,
      tasksAssigned: counters.tasksAssigned,
      tasksCompleted: counters.tasksCompleted,
      tasksFailed: counters.tasksFailed,
      goalsActive: active.length,
      agentsActive: this.getActiveAgentCount(),
    };
  }

  private async runGoalPhase(state: OrchestratorState, counters: TickCounters): Promise<OrchestratorState> {
    switch (state.phase) {
      case "classifying": return this.handleClassifyingPhase(state);
      case "planning": return this.handlePlanningPhase(state);
      case "plan_review": return this.handlePlanReviewPhase(state);
      case "executing": return this.handleExecutingPhase(state, counters, { resultsProcessed: true });
      case "replanning": return this.handleReplanningPhase(state);
      case "complete": return this.handleCompletePhase(state);
      case "failed": return this.handleFailedPhase(state);
      default: return { ...state, phase: "classifying" };
    }
  }

  /** True when every open task of the goal is waiting for a human approval (nothing to schedule). */
  private goalOnlyAwaitsApproval(goalId: string): boolean {
    const rows = this.params.db.prepare(
      "SELECT status, COUNT(*) AS n FROM task_graph WHERE goal_id = ? AND status NOT IN ('completed','failed','cancelled') GROUP BY status",
    ).all(goalId) as Array<{ status: string; n: number }>;
    return rows.length > 0 && rows.every((row) => row.status === "awaiting_approval");
  }

  private loadGoalStates(): Record<string, OrchestratorState> {
    const parsed = safeJsonParse(this.loadKv(ORCHESTRATOR_GOALS_KEY) ?? "");
    const states: Record<string, OrchestratorState> = {};
    if (!parsed || typeof parsed !== "object") return states;
    for (const [goalId, raw] of Object.entries(parsed as Record<string, any>)) {
      if (!raw || typeof raw !== "object") continue;
      states[goalId] = {
        phase: asPhase(raw.phase) ?? "classifying",
        goalId,
        replanCount: typeof raw.replanCount === "number" ? Math.max(0, Math.floor(raw.replanCount)) : 0,
        failedTaskId: typeof raw.failedTaskId === "string" ? raw.failedTaskId : null,
        failedError: typeof raw.failedError === "string" ? raw.failedError : null,
      };
    }
    return states;
  }

  private saveGoalStates(states: Record<string, OrchestratorState>): void {
    this.saveKv(ORCHESTRATOR_GOALS_KEY, JSON.stringify(states));
  }

  private loadKv(key: string): string | null {
    const row = this.params.db.prepare("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  private saveKv(key: string, value: string): void {
    this.params.db.prepare("INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, datetime('now'))").run(key, value);
  }

  private loadState(): OrchestratorState {
    const row = this.params.db
      .prepare("SELECT value FROM kv WHERE key = ?")
      .get(ORCHESTRATOR_STATE_KEY) as { value: string } | undefined;

    if (!row?.value) {
      return { ...DEFAULT_STATE };
    }

    const parsed = safeJsonParse(row.value);
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_STATE };
    }

    const phase = asPhase(parsed.phase);
    return {
      phase: phase ?? DEFAULT_STATE.phase,
      goalId: typeof parsed.goalId === "string" ? parsed.goalId : null,
      replanCount: typeof parsed.replanCount === "number" ? Math.max(0, Math.floor(parsed.replanCount)) : 0,
      failedTaskId: typeof parsed.failedTaskId === "string" ? parsed.failedTaskId : null,
      failedError: typeof parsed.failedError === "string" ? parsed.failedError : null,
    };
  }

  private saveState(state: OrchestratorState): void {
    this.params.db.prepare(
      "INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, datetime('now'))",
    ).run(ORCHESTRATOR_STATE_KEY, JSON.stringify(state));
  }

  private findFirstFailedTaskId(goalId: string): string | null {
    const row = this.params.db.prepare(
      `SELECT id FROM task_graph WHERE goal_id = ? AND status = 'failed'${this.hasContractTable() ? " AND id NOT IN (SELECT task_id FROM task_contracts)" : ""} ORDER BY created_at ASC LIMIT 1`,
    ).get(goalId) as { id: string } | undefined;

    return row?.id ?? null;
  }

  /** E4.1: true once the C1+ contract table exists (created by TerryBridge / TaskEvaluator). */
  private hasContractTable(): boolean {
    try {
      return Boolean(this.params.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'task_contracts'").get());
    } catch {
      return false;
    }
  }

  /** E4.3: failed tasks of the goal that carry a C1+ contract (their outcome belongs to the evaluation step). */
  private countContractFailures(goalId: string): number {
    if (!this.hasContractTable()) return 0;
    const row = this.params.db.prepare(
      "SELECT COUNT(*) AS n FROM task_graph WHERE goal_id = ? AND status = 'failed' AND id IN (SELECT task_id FROM task_contracts)",
    ).get(goalId) as { n: number } | undefined;
    return row?.n ?? 0;
  }

  private getActiveAgentCount(): number {
    const row = this.params.db.prepare(
      `SELECT COUNT(*) AS count FROM children WHERE status IN ('running', 'healthy')`,
    ).get() as { count: number } | undefined;

    return row?.count ?? 0;
  }

  private getMaxReplans(): number {
    const configured = Number(this.params.config?.maxReplans ?? DEFAULT_MAX_REPLANS);
    if (!Number.isFinite(configured)) {
      return DEFAULT_MAX_REPLANS;
    }

    return Math.max(0, Math.floor(configured));
  }
}

function plannerOutputToTasks(goalId: string, output: PlannerOutput): Omit<TaskNode, "id" | "metadata">[] {
  return output.tasks.map((task, index) => ({
    parentId: null,
    goalId,
    title: task.title,
    description: task.description,
    status: "pending",
    assignedTo: null,
    agentRole: task.agentRole,
    priority: clampPriority(task.priority, index),
    dependencies: task.dependencies.map((dep) => String(dep)),
    result: null,
  }));
}

function goalRowToGoal(goal: GoalRow): Goal {
  return {
    id: goal.id,
    title: goal.title,
    description: goal.description,
    status: goal.status,
    strategy: goal.strategy,
    rootTasks: [],
    expectedRevenueCents: goal.expectedRevenueCents,
    actualRevenueCents: goal.actualRevenueCents,
    createdAt: goal.createdAt,
    deadline: goal.deadline,
  };
}

function taskRowToTaskNode(task: TaskGraphRow): TaskNode {
  return {
    id: task.id,
    parentId: task.parentId,
    goalId: task.goalId,
    title: task.title,
    description: task.description,
    status: task.status,
    assignedTo: task.assignedTo,
    agentRole: task.agentRole,
    priority: task.priority,
    dependencies: task.dependencies,
    result: normalizeTaskResult(task.result),
    metadata: {
      estimatedCostCents: task.estimatedCostCents,
      actualCostCents: task.actualCostCents,
      maxRetries: task.maxRetries,
      retryCount: task.retryCount,
      timeoutMs: task.timeoutMs,
      createdAt: task.createdAt,
      startedAt: task.startedAt,
      completedAt: task.completedAt,
    },
  };
}

function parseTaskResultMessage(message: AgentMessage): TaskResultEnvelope | null {
  const payload = safeJsonParse(message.content);
  const fallbackTaskId = typeof message.taskId === "string" ? message.taskId : null;

  if (!payload || typeof payload !== "object") {
    if (!fallbackTaskId) {
      return null;
    }

    return {
      taskId: fallbackTaskId,
      goalId: message.goalId,
      result: {
        success: true,
        output: message.content,
        artifacts: [],
        costCents: 0,
        duration: 0,
      },
    };
  }

  const obj = payload as Record<string, unknown>;
  const nested = obj.result && typeof obj.result === "object"
    ? obj.result as Record<string, unknown>
    : obj;

  const taskId = firstString(obj.taskId, fallbackTaskId);
  if (!taskId) {
    return null;
  }

  const success = firstBoolean(nested.success, obj.success, true);
  const output = firstString(nested.output, obj.output, success ? "ok" : "task failed") ?? "";

  const result: TaskResult = {
    success,
    output,
    artifacts: normalizeArtifacts(nested.artifacts ?? obj.artifacts),
    costCents: firstNumber(nested.costCents, obj.costCents, 0),
    duration: firstNumber(nested.duration, obj.duration, 0),
  };

  return {
    taskId,
    goalId: message.goalId,
    result,
    error: success ? undefined : (firstString(obj.error, output) ?? undefined),
  };
}

function pickGoal(goals: GoalRow[], preferredId: string | null): GoalRow {
  if (preferredId) {
    const preferred = goals.find((goal) => goal.id === preferredId);
    if (preferred) {
      return preferred;
    }
  }

  return goals[0];
}

function clampPriority(priority: number, fallbackIndex: number): number {
  if (!Number.isFinite(priority)) {
    return Math.max(0, 50 - fallbackIndex);
  }

  return Math.max(0, Math.min(100, Math.floor(priority)));
}

function heuristicStepEstimate(goal: GoalRow): number {
  const words = `${goal.title} ${goal.description}`.trim().split(/\s+/).filter(Boolean).length;
  if (words >= 40) return 6;
  if (words >= 24) return 5;
  if (words >= 12) return 4;
  return 2;
}

function clampSteps(value: number): number {
  if (!Number.isFinite(value)) {
    return 4;
  }

  const rounded = Math.floor(value);
  return Math.max(1, Math.min(20, rounded));
}

function safeJsonParse(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function normalizeArtifacts(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is string => typeof item === "string");
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }

  return null;
}

function firstBoolean(...values: unknown[]): boolean {
  for (const value of values) {
    if (typeof value === "boolean") {
      return value;
    }
  }

  return false;
}

function firstNumber(...values: unknown[]): number {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }

  return 0;
}

function asPhase(value: unknown): ExecutionPhase | null {
  if (
    value === "idle"
    || value === "classifying"
    || value === "planning"
    || value === "plan_review"
    || value === "executing"
    || value === "replanning"
    || value === "complete"
    || value === "failed"
  ) {
    return value;
  }

  return null;
}

function normalizeError(error: unknown): Error {
  if (error instanceof Error) {
    return error;
  }

  return new Error(String(error));
}