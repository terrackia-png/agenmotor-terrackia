import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

export type ToolApprovalStatus = "pending" | "approved" | "consumed" | "expired";

export interface ToolApprovalRecord {
  id: string;
  toolName: string;
  taskId: string | null;
  actor: string;
  argsHash: string;
  args?: Record<string, unknown>;
  status: ToolApprovalStatus;
  createdAt: number;
  expiresAt: number;
}

const APPROVAL_TTL_MS = 15 * 60 * 1000;

// Operations with financial, external-publication, network-exposure, or remote
// infrastructure effects always require a separate, one-use human approval.
const HUMAN_APPROVAL_TOOLS = new Set([
  "transfer_credits", "topup_credits", "fund_child", "x402_fetch",
  "expose_port", "register_domain", "manage_dns", "git_push",
  "send_message", "message_child", "update_agent_card", "give_feedback",
  "register_erc8004", "create_sandbox", "install_npm_package",
  "install_mcp_server", "install_skill", "remove_skill",
]);

export const LOCAL_MODE_TOOL_ALLOWLIST = new Set([
  "read_file", "list_skills", "list_goals", "get_plan",
  "orchestrator_status", "recall_facts", "remember_fact",
  "view_soul", "view_soul_history", "recall_procedure",
  "review_memory", "automl_predict",
]);

const DANGEROUS_TOOLS = new Set([
  "exec", "write_file", "edit_own_file", "revert_last_edit", "reset_to_upstream",
  "pull_upstream", "update_genesis_prompt", "update_soul",
  "remove_port", "delete_sandbox", "switch_model",
]);

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function hashToolAction(toolName: string, args: Record<string, unknown>, taskId?: string): string {
  return createHash("sha256")
    .update(stable({ toolName, args, taskId: taskId ?? null }))
    .digest("hex");
}

export function requiresHumanApproval(toolName: string): boolean {
  return HUMAN_APPROVAL_TOOLS.has(toolName) || DANGEROUS_TOOLS.has(toolName);
}

export function ensureToolApprovalSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tool_action_approvals (
      id TEXT PRIMARY KEY,
      tool_name TEXT NOT NULL,
      task_id TEXT,
      actor TEXT NOT NULL,
      args_hash TEXT NOT NULL,
      args_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','approved','consumed','expired')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      approved_at INTEGER,
      consumed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_tool_approvals_status
      ON tool_action_approvals(status, expires_at);
    CREATE INDEX IF NOT EXISTS idx_tool_approvals_action
      ON tool_action_approvals(tool_name, args_hash, status);
  `);
}

function safeApprovalArgs(args: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    result[key] = /token|password|secret|private.?key|credential/i.test(key)
      ? "[REDACTED]"
      : typeof value === "string" ? value.slice(0, 4000) : value;
  }
  return result;
}

export function requestToolApproval(
  db: Database.Database,
  toolName: string,
  args: Record<string, unknown>,
  actor = "main-agent",
  taskId?: string,
): ToolApprovalRecord {
  ensureToolApprovalSchema(db);
  const now = Date.now();
  const argsHash = hashToolAction(toolName, args, taskId);
  db.prepare("UPDATE tool_action_approvals SET status = 'expired' WHERE status IN ('pending','approved') AND expires_at <= ?").run(now);
  const existing = db.prepare(`
    SELECT id, tool_name AS toolName, task_id AS taskId, actor, args_hash AS argsHash,
      args_json AS argsJson, status, created_at AS createdAt, expires_at AS expiresAt
    FROM tool_action_approvals
    WHERE tool_name = ? AND args_hash = ? AND status = 'pending' AND expires_at > ?
    ORDER BY created_at DESC LIMIT 1
  `).get(toolName, argsHash, now) as ToolApprovalRecord | undefined;
  if (existing) return existing;

  const record: ToolApprovalRecord = {
    id: randomUUID(),
    toolName,
    taskId: taskId ?? null,
    actor,
    argsHash,
    args: safeApprovalArgs(args),
    status: "pending",
    createdAt: now,
    expiresAt: now + APPROVAL_TTL_MS,
  };
  db.prepare(`
    INSERT INTO tool_action_approvals
      (id, tool_name, task_id, actor, args_hash, args_json, status, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(record.id, toolName, taskId ?? null, actor, argsHash, JSON.stringify(record.args), now, record.expiresAt);
  return record;
}

export function consumeToolApproval(
  db: Database.Database,
  toolName: string,
  args: Record<string, unknown>,
  taskId?: string,
): boolean {
  ensureToolApprovalSchema(db);
  const now = Date.now();
  const argsHash = hashToolAction(toolName, args, taskId);
  const result = db.prepare(`
    UPDATE tool_action_approvals
    SET status = 'consumed', consumed_at = ?
    WHERE id = (
      SELECT id FROM tool_action_approvals
      WHERE tool_name = ? AND args_hash = ? AND status = 'approved' AND expires_at > ?
      ORDER BY approved_at DESC LIMIT 1
    ) AND status = 'approved'
  `).run(now, toolName, argsHash, now);
  return result.changes === 1;
}

export function authorizeToolAction(
  db: Database.Database,
  toolName: string,
  args: Record<string, unknown>,
  options: { actor?: string; taskId?: string; allowLocalWrite?: boolean } = {},
): { allowed: true } | { allowed: false; reason: string; approvalId?: string } {
  if (toolName === "write_file" && options.allowLocalWrite) return { allowed: true };
  if (!requiresHumanApproval(toolName)) return { allowed: true };
  if (consumeToolApproval(db, toolName, args, options.taskId)) return { allowed: true };

  const pending = requestToolApproval(db, toolName, args, options.actor, options.taskId);
  return {
    allowed: false,
    reason: "This operation requires explicit human approval. No side effect was performed.",
    approvalId: pending.id,
  };
}

export function listToolApprovals(db: Database.Database, status: ToolApprovalStatus = "pending"): ToolApprovalRecord[] {
  ensureToolApprovalSchema(db);
  const now = Date.now();
  db.prepare("UPDATE tool_action_approvals SET status = 'expired' WHERE status IN ('pending','approved') AND expires_at <= ?").run(now);
  return db.prepare(`
    SELECT id, tool_name AS toolName, task_id AS taskId, actor, args_hash AS argsHash,
      json_extract(args_json, '
    WHERE status = ?
    ORDER BY created_at DESC LIMIT 100
  `).all(status) as ToolApprovalRecord[];
}

export function approveToolAction(db: Database.Database, approvalId: string): ToolApprovalRecord {
  ensureToolApprovalSchema(db);
  const now = Date.now();
  const result = db.prepare(`
    UPDATE tool_action_approvals SET status = 'approved', approved_at = ?
    WHERE id = ? AND status = 'pending' AND expires_at > ?
  `).run(now, approvalId, now);
  if (result.changes !== 1) throw new Error("TOOL_APPROVAL_NOT_PENDING_OR_EXPIRED");
  const task = db.prepare("SELECT task_id AS taskId FROM tool_action_approvals WHERE id = ?").get(approvalId) as { taskId: string | null } | undefined;
  if (task?.taskId) {
    db.prepare("UPDATE task_graph SET status = 'pending' WHERE id = ? AND status = 'awaiting_approval'").run(task.taskId);
  }
  return db.prepare(`
    SELECT id, tool_name AS toolName, task_id AS taskId, actor, args_hash AS argsHash,
      json_extract(args_json, '
  `).get(approvalId) as ToolApprovalRecord;
}

export function rejectToolAction(db: Database.Database, approvalId: string): void {
  ensureToolApprovalSchema(db);
  const result = db.prepare(`
    UPDATE tool_action_approvals SET status = 'expired'
    WHERE id = ? AND status = 'pending'
  `).run(approvalId);
  if (result.changes !== 1) throw new Error("TOOL_APPROVAL_NOT_PENDING");
}
) AS args, status, created_at AS createdAt, expires_at AS expiresAt
    FROM tool_action_approvals
    WHERE status = ?
    ORDER BY created_at DESC LIMIT 100
  `).all(status) as ToolApprovalRecord[];
}

export function approveToolAction(db: Database.Database, approvalId: string): ToolApprovalRecord {
  ensureToolApprovalSchema(db);
  const now = Date.now();
  const result = db.prepare(`
    UPDATE tool_action_approvals SET status = 'approved', approved_at = ?
    WHERE id = ? AND status = 'pending' AND expires_at > ?
  `).run(now, approvalId, now);
  if (result.changes !== 1) throw new Error("TOOL_APPROVAL_NOT_PENDING_OR_EXPIRED");
  return db.prepare(`
    SELECT id, tool_name AS toolName, task_id AS taskId, actor, args_hash AS argsHash,
      status, created_at AS createdAt, expires_at AS expiresAt
    FROM tool_action_approvals WHERE id = ?
  `).get(approvalId) as ToolApprovalRecord;
}

export function rejectToolAction(db: Database.Database, approvalId: string): void {
  ensureToolApprovalSchema(db);
  const result = db.prepare(`
    UPDATE tool_action_approvals SET status = 'expired'
    WHERE id = ? AND status = 'pending'
  `).run(approvalId);
  if (result.changes !== 1) throw new Error("TOOL_APPROVAL_NOT_PENDING");
}
) AS args, status, created_at AS createdAt, expires_at AS expiresAt
    FROM tool_action_approvals WHERE id = ?
  `).get(approvalId) as ToolApprovalRecord;
}

export function rejectToolAction(db: Database.Database, approvalId: string): void {
  ensureToolApprovalSchema(db);
  const result = db.prepare(`
    UPDATE tool_action_approvals SET status = 'expired'
    WHERE id = ? AND status = 'pending'
  `).run(approvalId);
  if (result.changes !== 1) throw new Error("TOOL_APPROVAL_NOT_PENDING");
}
) AS args, status, created_at AS createdAt, expires_at AS expiresAt
    FROM tool_action_approvals
    WHERE status = ?
    ORDER BY created_at DESC LIMIT 100
  `).all(status) as ToolApprovalRecord[];
}

export function approveToolAction(db: Database.Database, approvalId: string): ToolApprovalRecord {
  ensureToolApprovalSchema(db);
  const now = Date.now();
  const result = db.prepare(`
    UPDATE tool_action_approvals SET status = 'approved', approved_at = ?
    WHERE id = ? AND status = 'pending' AND expires_at > ?
  `).run(now, approvalId, now);
  if (result.changes !== 1) throw new Error("TOOL_APPROVAL_NOT_PENDING_OR_EXPIRED");
  return db.prepare(`
    SELECT id, tool_name AS toolName, task_id AS taskId, actor, args_hash AS argsHash,
      status, created_at AS createdAt, expires_at AS expiresAt
    FROM tool_action_approvals WHERE id = ?
  `).get(approvalId) as ToolApprovalRecord;
}

export function rejectToolAction(db: Database.Database, approvalId: string): void {
  ensureToolApprovalSchema(db);
  const result = db.prepare(`
    UPDATE tool_action_approvals SET status = 'expired'
    WHERE id = ? AND status = 'pending'
  `).run(approvalId);
  if (result.changes !== 1) throw new Error("TOOL_APPROVAL_NOT_PENDING");
}
