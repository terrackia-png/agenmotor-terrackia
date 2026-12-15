/**
 * Protected actions (AUTONOMY_MODE=autonomous): the human gate is placed on the single protected
 * action, not on the whole task.
 *
 *   worker proposes a protected tool call
 *     -> queueProtectedAction: own task_graph node (agent_role 'protected_action', awaiting_approval),
 *        one-use approval bound to hashToolAction(tool, EXACT args, node id), binding + provenance
 *     -> the origin task keeps running; only tasks that depend on the node wait
 *     -> human approves through the local approval channel (the relay can never approve)
 *     -> runApprovedProtectedActions: re-hashes the stored args, consumes the approval once and runs
 *        the deterministic executor with exactly those args. The model is never consulted again.
 *
 * Rejected / expired approvals never execute. An action interrupted by a restart is failed (a new
 * approval is required), never retried or handed to a worker. Every write is DB-fenced by the lease.
 */
import { createHash } from "node:crypto";
import type { Database } from "better-sqlite3";
import { ulid } from "ulid";
import {
  authorizeToolAction,
  consumeToolApproval,
  ensureToolApprovalSchema,
  hashToolAction,
  requestToolApproval,
} from "../agent/tool-authorization.js";
import { classifyTool, decideToolAction, type AutonomyMode } from "../agent/action-policy.js";
import { isLocalOnlyMode } from "../runtime/local-mode.js";
import { isLeaseLostError } from "../runtime/lease.js";
import { completeTask, failTask } from "./task-graph.js";
import { appendAudit, isAutonomyPaused } from "./autonomy-controls.js";

export const PROTECTED_ACTION_ROLE = "protected_action";

export type ProtectedActionStatus = "awaiting_approval" | "executing" | "executed" | "failed" | "rejected" | "expired";

export interface ProtectedActionBinding {
  amount?: number;
  recipient?: string;
  contentHash?: string;
}

export interface ProtectedActionRow {
  id: string;
  approvalId: string;
  nodeTaskId: string;
  originTaskId: string | null;
  goalId: string;
  toolName: string;
  actionClass: string;
  status: ProtectedActionStatus;
  binding: ProtectedActionBinding;
  provenance: Record<string, unknown>;
  result: string | null;
  createdAt: number;
  executedAt: number | null;
}

export interface QueuedProtectedAction {
  actionId: string;
  nodeTaskId: string;
  approvalId: string;
  binding: ProtectedActionBinding;
  reused: boolean;
}

export type DeterministicExecutor = (args: Record<string, unknown>) => Promise<string>;

const AMOUNT_KEYS = ["amount_cents", "amount", "value_cents", "value", "price_cents", "price"];
const RECIPIENT_KEYS = ["to_address", "recipient", "to", "address", "email", "child_id", "url", "domain"];
const CONTENT_KEYS = ["content", "body", "text", "message", "html", "markdown", "description"];

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Amount, recipient and a hash of the content to publish: shown to the approver, bound via args_hash. */
export function bindingFor(args: Record<string, unknown>): ProtectedActionBinding {
  const binding: ProtectedActionBinding = {};
  const amountKey = AMOUNT_KEYS.find((k) => typeof args[k] === "number" && Number.isFinite(args[k] as number));
  if (amountKey) binding.amount = args[amountKey] as number;
  const recipientKey = RECIPIENT_KEYS.find((k) => typeof args[k] === "string" && (args[k] as string).trim());
  if (recipientKey) binding.recipient = String(args[recipientKey]);
  const contentKey = CONTENT_KEYS.find((k) => typeof args[k] === "string");
  binding.contentHash = createHash("sha256").update(contentKey ? String(args[contentKey]) : stableJson(args)).digest("hex");
  return binding;
}

const SELECT_ACTION = `
  SELECT id, approval_id AS approvalId, node_task_id AS nodeTaskId, origin_task_id AS originTaskId,
    goal_id AS goalId, tool_name AS toolName, action_class AS actionClass, status,
    binding_json AS bindingJson, provenance_json AS provenanceJson, result,
    created_at AS createdAt, executed_at AS executedAt
  FROM protected_actions`;

type RawActionRow = Omit<ProtectedActionRow, "binding" | "provenance"> & { bindingJson: string; provenanceJson: string };
const toRow = ({ bindingJson, provenanceJson, ...row }: RawActionRow): ProtectedActionRow => ({
  ...row, binding: JSON.parse(bindingJson || "{}"), provenance: JSON.parse(provenanceJson || "{}"),
});

export function listProtectedActions(db: Database, status?: ProtectedActionStatus): ProtectedActionRow[] {
  ensureToolApprovalSchema(db as never);
  const rows = (status
    ? db.prepare(`${SELECT_ACTION} WHERE status = ? ORDER BY created_at ASC`).all(status)
    : db.prepare(`${SELECT_ACTION} ORDER BY created_at ASC`).all()) as RawActionRow[];
  return rows.map(toRow);
}

/**
 * Record a protected action as its own awaiting_approval node in the origin task's goal.
 * Idempotent per (origin task, tool, exact args) while the request is still awaiting approval.
 */
export function queueProtectedAction(
  db: Database,
  request: { toolName: string; args: Record<string, unknown>; originTaskId: string; actor: string; provenance?: Record<string, unknown> },
): QueuedProtectedAction {
  ensureToolApprovalSchema(db as never);
  const origin = db.prepare("SELECT id, goal_id AS goalId, title FROM task_graph WHERE id = ?").get(request.originTaskId) as
    { id: string; goalId: string; title: string } | undefined;
  if (!origin) throw new Error("PROTECTED_ACTION_ORIGIN_NOT_FOUND");
  const requestHash = hashToolAction(request.toolName, request.args, request.originTaskId);
  const now = Date.now();

  const existing = db.prepare(`
    SELECT pa.id, pa.node_task_id AS nodeTaskId, pa.approval_id AS approvalId, pa.binding_json AS bindingJson
    FROM protected_actions pa JOIN tool_action_approvals a ON a.id = pa.approval_id
    WHERE pa.request_hash = ? AND pa.status = 'awaiting_approval' AND a.status IN ('pending','approved') AND a.expires_at > ?
    ORDER BY pa.created_at DESC LIMIT 1
  `).get(requestHash, now) as { id: string; nodeTaskId: string; approvalId: string; bindingJson: string } | undefined;
  if (existing) {
    return { actionId: existing.id, nodeTaskId: existing.nodeTaskId, approvalId: existing.approvalId, binding: JSON.parse(existing.bindingJson), reused: true };
  }

  const actionId = ulid();
  const nodeTaskId = `act_${actionId}`;
  // A guarded internal tool that failed its guard (e.g. exec outside the safe list) is a system action.
  const toolClass = classifyTool(request.toolName).actionClass;
  const actionClass = toolClass === "interna_autonoma" ? "protegida_sistema" : toolClass;
  const binding = bindingFor(request.args);
  const provenance = {
    source: "model_tool_call",
    originTaskId: origin.id,
    originTaskTitle: origin.title,
    actor: request.actor,
    proposedAt: new Date(now).toISOString(),
    ...request.provenance,
  };
  let approvalId = "";
  db.transaction(() => {
    db.prepare(`
      INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, max_retries, created_at)
      VALUES (?, ?, ?, ?, 'awaiting_approval', ?, 0, datetime('now'))
    `).run(
      nodeTaskId, origin.goalId, `Protected action: ${request.toolName}`.slice(0, 300),
      `Awaiting human approval (${actionClass}): ${request.toolName} proposed by ${request.actor} in task ${origin.id}. Runs once, exactly as approved.`,
      PROTECTED_ACTION_ROLE,
    );
    const approval = requestToolApproval(db as never, request.toolName, request.args, request.actor, nodeTaskId);
    approvalId = approval.id;
    db.prepare(`
      INSERT INTO protected_actions (id, approval_id, node_task_id, origin_task_id, goal_id, tool_name, action_class,
        args_json, args_hash, request_hash, binding_json, provenance_json, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_approval', ?)
    `).run(actionId, approval.id, nodeTaskId, origin.id, origin.goalId, request.toolName, actionClass,
      JSON.stringify(request.args), approval.argsHash, requestHash, JSON.stringify(binding), JSON.stringify(provenance), now);
  })();
  return { actionId, nodeTaskId, approvalId, binding, reused: false };
}

function settleNode(db: Database, nodeTaskId: string, outcome: "completed" | "failed" | "cancelled", output: string): void {
  if (outcome === "completed") {
    completeTask(db, nodeTaskId, { success: true, output, artifacts: [], costCents: 0, duration: 0 });
  } else if (outcome === "failed") {
    failTask(db, nodeTaskId, output, false);
  } else {
    db.prepare("UPDATE task_graph SET status = 'cancelled', completed_at = ?, result = ? WHERE id = ? AND status IN ('awaiting_approval','pending','running')")
      .run(new Date().toISOString(), JSON.stringify({ success: false, output, artifacts: [], costCents: 0, duration: 0 }), nodeTaskId);
  }
}

export interface ProtectedActionRunResult {
  executed: string[];
  refused: string[];
  failed: string[];
  expired: string[];
}

/**
 * Execute every approved, unexpired protected action exactly once with its stored arguments.
 * DB errors (including LEASE_LOST from the fence) propagate: a superseded runtime stops here.
 */
export async function runApprovedProtectedActions(
  db: Database,
  executors: Record<string, DeterministicExecutor>,
  opts: { fence?: { assertHeld(): void } } = {},
): Promise<ProtectedActionRunResult> {
  ensureToolApprovalSchema(db as never);
  const result: ProtectedActionRunResult = { executed: [], refused: [], failed: [], expired: [] };
  const now = Date.now();

  const stale = db.prepare(`
    SELECT pa.id, pa.approval_id AS approvalId, pa.node_task_id AS nodeTaskId
    FROM protected_actions pa JOIN tool_action_approvals a ON a.id = pa.approval_id
    WHERE pa.status = 'awaiting_approval' AND (a.status = 'expired' OR a.expires_at <= ?)
  `).all(now) as Array<{ id: string; approvalId: string; nodeTaskId: string }>;
  for (const row of stale) {
    opts.fence?.assertHeld();
    db.transaction(() => {
      db.prepare("UPDATE tool_action_approvals SET status = 'expired' WHERE id = ? AND status IN ('pending','approved')").run(row.approvalId);
      db.prepare("UPDATE protected_actions SET status = 'expired' WHERE id = ? AND status = 'awaiting_approval'").run(row.id);
      settleNode(db, row.nodeTaskId, "cancelled", "Approval expired: the protected action was not executed.");
    })();
    result.expired.push(row.id);
  }

  const approved = db.prepare(`
    SELECT pa.id, pa.node_task_id AS nodeTaskId, pa.tool_name AS toolName, pa.args_json AS argsJson,
      pa.args_hash AS argsHash, pa.approval_id AS approvalId, a.args_hash AS approvalHash, t.goal_id AS goalId
    FROM protected_actions pa JOIN tool_action_approvals a ON a.id = pa.approval_id
    LEFT JOIN task_graph t ON t.id = pa.node_task_id
    WHERE pa.status = 'awaiting_approval' AND a.status = 'approved' AND a.expires_at > ?
    ORDER BY pa.created_at ASC
  `).all(now) as Array<{ id: string; nodeTaskId: string; toolName: string; argsJson: string; argsHash: string; approvalId: string; approvalHash: string; goalId: string | null }>;

  const audit = (row: { nodeTaskId: string; goalId: string | null; toolName: string; argsHash: string }, decision: string, outcome: string) =>
    appendAudit(db, { actor: "protected-action-executor", action: "execute_approved", decision, taskId: row.nodeTaskId, goalId: row.goalId, tool: row.toolName, argsHash: row.argsHash, outcome });

  for (const row of approved) {
    opts.fence?.assertHeld();
    // Kill switch: while autonomy is paused (globally or for this goal) approved actions wait.
    if (isAutonomyPaused(db, row.goalId)) continue;
    let args: Record<string, unknown>;
    try { args = JSON.parse(row.argsJson) as Record<string, unknown>; } catch { args = {}; }
    const computed = hashToolAction(row.toolName, args, row.nodeTaskId);
    if (computed !== row.approvalHash || computed !== row.argsHash) {
      db.transaction(() => {
        db.prepare("UPDATE tool_action_approvals SET status = 'consumed', consumed_at = ? WHERE id = ? AND status = 'approved'").run(Date.now(), row.approvalId);
        db.prepare("UPDATE protected_actions SET status = 'failed', result = 'ARGS_MISMATCH: stored arguments differ from the approved ones' WHERE id = ?").run(row.id);
        settleNode(db, row.nodeTaskId, "failed", "ARGS_MISMATCH: refused; the arguments no longer match the human approval.");
      })();
      result.refused.push(row.id);
      audit(row, "refused", "ARGS_MISMATCH");
      continue;
    }

    const claimed = db.transaction(() => {
      if (!consumeToolApproval(db as never, row.toolName, args, row.nodeTaskId)) return false;
      db.prepare("UPDATE protected_actions SET status = 'executing' WHERE id = ? AND status = 'awaiting_approval'").run(row.id);
      db.prepare("UPDATE task_graph SET status = 'running', started_at = COALESCE(started_at, ?) WHERE id = ?").run(new Date().toISOString(), row.nodeTaskId);
      return true;
    })();
    if (!claimed) continue;

    const executor = Object.prototype.hasOwnProperty.call(executors, row.toolName) ? executors[row.toolName] : undefined;
    if (!executor) {
      db.transaction(() => {
        db.prepare("UPDATE protected_actions SET status = 'failed', result = 'NO_DETERMINISTIC_EXECUTOR', executed_at = ? WHERE id = ?").run(Date.now(), row.id);
        settleNode(db, row.nodeTaskId, "failed", `NO_DETERMINISTIC_EXECUTOR: no executor is registered for ${row.toolName}; nothing was executed.`);
      })();
      result.failed.push(row.id);
      audit(row, "failed", "NO_DETERMINISTIC_EXECUTOR");
      continue;
    }

    let output: string;
    try {
      output = await executor(args);
    } catch (error) {
      if (isLeaseLostError(error)) throw error;
      const message = `Executor failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 2000);
      db.transaction(() => {
        db.prepare("UPDATE protected_actions SET status = 'failed', result = ?, executed_at = ? WHERE id = ?").run(message, Date.now(), row.id);
        settleNode(db, row.nodeTaskId, "failed", message);
      })();
      result.failed.push(row.id);
      audit(row, "failed", message);
      continue;
    }
    db.transaction(() => {
      db.prepare("UPDATE protected_actions SET status = 'executed', result = ?, executed_at = ? WHERE id = ?").run(output.slice(0, 8000), Date.now(), row.id);
      settleNode(db, row.nodeTaskId, "completed", output.slice(0, 8000));
    })();
    result.executed.push(row.id);
    audit(row, "executed", output.slice(0, 200));
  }
  return result;
}

export type WorkerAuthorization = { allowed: true } | { allowed: false; output: string };

/**
 * Worker-side gate. supervised: the legacy one-use approval that pauses the task (unchanged).
 * autonomous: internal / guard-passing actions run; protected ones become a protected-action node and
 * the task continues.
 */
export function authorizeWorkerAction(
  db: Database,
  toolName: string,
  args: Record<string, unknown>,
  opts: { mode: AutonomyMode; actor: string; taskId: string; guardPassed: boolean },
): WorkerAuthorization {
  if (opts.mode === "supervised") {
    const authorization = authorizeToolAction(db as never, toolName, args, {
      actor: opts.actor,
      taskId: opts.taskId,
      ...(toolName === "exec" ? { allowSafeLocalExec: true } : {}),
    });
    return authorization.allowed
      ? { allowed: true }
      : { allowed: false, output: `APPROVAL_REQUIRED: ${authorization.reason} Approval request: ${authorization.approvalId}` };
  }
  const decision = decideToolAction(toolName, undefined, { localOnly: isLocalOnlyMode(), mode: "autonomous" });
  if (decision === "forbidden") return { allowed: false, output: "Blocked: ACTION_FORBIDDEN: this operation is never executed." };
  if (decision === "blocked_local_only") return { allowed: false, output: "Blocked: LOCAL_ONLY_TOOL_NOT_ALLOWLISTED" };
  if (decision === "allow" || (decision === "guarded" && opts.guardPassed)) return { allowed: true };
  try {
    const queued = queueProtectedAction(db, { toolName, args, originTaskId: opts.taskId, actor: opts.actor });
    return {
      allowed: false,
      output: `PROTECTED_ACTION_QUEUED: ${toolName} is recorded as protected action ${queued.nodeTaskId} awaiting human approval `
        + `(approval ${queued.approvalId}). It will run once, exactly as proposed, only after a human approves it. `
        + "Do not retry it; continue with the work that does not depend on it.",
    };
  } catch (error) {
    if (isLeaseLostError(error)) throw error;
    return { allowed: false, output: `Blocked: ${error instanceof Error ? error.message : String(error)}` };
  }
}
