import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

export type ToolApprovalStatus = "pending" | "approved" | "consumed" | "expired";

export interface ToolApprovalRecord {
  id: string;
  toolName: string;
  taskId: string | null;
  actor: string;
  argsHash: string;
  args: Record<string, unknown>;
  status: ToolApprovalStatus;
  createdAt: number;
  expiresAt: number;
}

const APPROVAL_TTL_MS = 15 * 60 * 1000;

const HUMAN_APPROVAL_TOOLS = new Set([
  "transfer_credits", "topup_credits", "fund_child", "x402_fetch",
  "expose_port", "remove_port", "register_domain", "manage_dns",
  "git_push", "send_message", "message_child", "update_agent_card",
  "give_feedback", "register_erc8004", "create_sandbox",
  "install_npm_package", "install_mcp_server", "install_skill", "remove_skill",
  "spawn_child", "start_child", "delete_sandbox", "git_clone",
  "publish_product", "publish_listing", "create_listing", "publish_course",
  "publish_campaign", "post_social", "launch_campaign", "publish_content",
  "publish_marketplace_listing", "hotmart_publish", "hotmart_create_product",
  "schedule_post", "send_email", "send_campaign", "deploy", "release",
]);

export const LOCAL_MODE_TOOL_ALLOWLIST = new Set([
  "list_skills", "list_goals", "get_plan",
  "orchestrator_status", "recall_facts", "remember_fact",
  "view_soul", "view_soul_history", "recall_procedure",
  "review_memory", "create_goal", "set_goal", "complete_goal",
  "cancel_goal", "complete_task", "save_procedure", "note_about_agent",
  "forget", "system_synopsis", "list_models", "check_inference_spending",
]);

const DANGEROUS_TOOLS = new Set([
  "exec", "write_file", "edit_own_file", "revert_last_edit", "reset_to_upstream",
  "pull_upstream", "update_genesis_prompt", "update_soul", "switch_model",
]);

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stable(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function hashToolAction(toolName: string, args: Record<string, unknown>, taskId?: string): string {
  return createHash("sha256").update(stable({ toolName, args, taskId: taskId ?? null })).digest("hex");
}

export function requiresHumanApproval(toolName: string): boolean {
  const externalEffect = /^(?:publish|post|create_listing|launch_campaign|deploy|release|withdraw|payout|transfer|payment|pay|purchase|charge|topup|fund|send_email|send_message|schedule_post)/i.test(toolName);
  return externalEffect || HUMAN_APPROVAL_TOOLS.has(toolName) || DANGEROUS_TOOLS.has(toolName);
}

/** Only read-only inspection and TypeScript typechecking run without approval. Tests and build scripts execute repository code and require human approval. */
export function isSafeLocalCommand(command: string): boolean {
  const value = command.trim();
  if (!value || value.length > 500 || /[\r\n;|&><`$(){}]/.test(value)) return false;
  return /^(?:pwd|ls|dir|git status(?: --short)?|git diff(?: --stat| --cached)?|git log(?: -[1-9][0-9]?)?(?: --oneline)?|git branch --show-current|pnpm run typecheck|pnpm exec tsc --noEmit|npm run typecheck|tsc --noEmit)$/.test(value);
}

export function validateToolActionInput(toolName: string, args: Record<string, unknown>): string | null {
  if (toolName === "transfer_credits") {
    const amount = args.amount_cents;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
      return "amount_cents must be a positive number.";
    }
    if (typeof args.to_address !== "string" || !/^0x[a-fA-F0-9]{40}$/.test(args.to_address)) {
      return "to_address must be a valid 20-byte hexadecimal address.";
    }
  }
  return null;
}

export function ensureToolApprovalSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tool_action_approvals (
      id TEXT PRIMARY KEY,
      tool_name TEXT NOT NULL,
      task_id TEXT,
      actor TEXT NOT NULL,
      args_hash TEXT NOT NULL,
      args_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL CHECK(status IN ('pending','approved','consumed','expired')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      approved_at INTEGER,
      consumed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_tool_approvals_status ON tool_action_approvals(status, expires_at);
    CREATE INDEX IF NOT EXISTS idx_tool_approvals_action ON tool_action_approvals(tool_name, args_hash, status);
  `);
  const columns = db.pragma("table_info(tool_action_approvals)") as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "args_json")) {
    db.exec("ALTER TABLE tool_action_approvals ADD COLUMN args_json TEXT NOT NULL DEFAULT '{}'");
  }
}

const SENSITIVE_APPROVAL_KEY = /(?:^auth$|token|password|secret|private.?key|credential|api.?key|access.?key|authorization|cookie|session|signature)/i;

function redactApprovalValue(key: string, value: unknown): unknown {
  if (SENSITIVE_APPROVAL_KEY.test(key)) return "[REDACTED]";

  if (typeof value === "string") {
    if (value.length > 50_000) {
      throw new Error("TOOL_APPROVAL_PREVIEW_TOO_LARGE: split this action into smaller reviewable operations.");
    }
    const quotedValueAssignment = /(["']?(?:api.?key|access.?key|private.?key|credentials?|token|password|secret|authorization|cookie|session|signature)["']?\s*[=:]\s*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*')/gi;
    const authAssignment = /(["']?(?:api.?key|access.?key|private.?key|credentials?|token|password|secret|authorization|cookie|session|signature)["']?\s*[=:]\s*)["']?(?:Bearer|Basic)\s+[^"'\s;&]+["']?/gi;
    const valueAssignment = /(["']?(?:api.?key|access.?key|private.?key|credentials?|token|password|secret|authorization|cookie|session|signature)["']?\s*[=:]\s*)["']?[^"'\s;&]+["']?/gi;
    return value
      .replace(/-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----[\s\S]*?-----END \1-----/gi, "-----BEGIN $1-----[REDACTED]-----END $1-----")
      .replace(quotedValueAssignment, "$1[REDACTED]")
      .replace(authAssignment, "$1[REDACTED]")
      .replace(valueAssignment, "$1[REDACTED]")
      .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
      .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, "Basic [REDACTED]")
      .replace(/(https?:\/\/)[^/@\s]+:[^/@\s]+@/gi, "$1[REDACTED]@");
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactApprovalValue("", item));
  }

  if (value && typeof value === "object") {
    const safe: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
      safe[childKey] = redactApprovalValue(childKey, childValue);
    }
    return safe;
  }

  return value;
}

function safeApprovalArgs(args: Record<string, unknown>): Record<string, unknown> {
  return redactApprovalValue("", args) as Record<string, unknown>;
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
  `).get(toolName, argsHash, now) as (Omit<ToolApprovalRecord, "args"> & { argsJson: string }) | undefined;
  if (existing) return { ...existing, args: JSON.parse(existing.argsJson || "{}") as Record<string, unknown> };

  const safeArgs = safeApprovalArgs(args);
  const record: ToolApprovalRecord = {
    id: randomUUID(), toolName, taskId: taskId ?? null, actor, argsHash,
    args: safeArgs, status: "pending", createdAt: now, expiresAt: now + APPROVAL_TTL_MS,
  };
  const createRequest = db.transaction(() => {
    db.prepare(`
      INSERT INTO tool_action_approvals
        (id, tool_name, task_id, actor, args_hash, args_json, status, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(record.id, toolName, taskId ?? null, actor, argsHash, JSON.stringify(safeArgs), now, record.expiresAt);
    if (taskId) {
      db.prepare("UPDATE task_graph SET status = 'awaiting_approval' WHERE id = ? AND status IN ('pending','assigned','running')").run(taskId);
    }
  });
  createRequest();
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
    UPDATE tool_action_approvals SET status = 'consumed', consumed_at = ?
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
  options: { actor?: string; taskId?: string; allowSafeLocalExec?: boolean; forceApproval?: boolean } = {},
): { allowed: true } | { allowed: false; reason: string; approvalId?: string } {
  // write_file has NO bypass: every file write needs a one-use human approval bound to the exact
  // path + content + task (hashToolAction). Path confinement is checked by the caller BEFORE asking.
  if (toolName === "exec" && options.allowSafeLocalExec && isSafeLocalCommand(String(args.command ?? ""))) {
    return { allowed: true };
  }
  if (!requiresHumanApproval(toolName) && !options.forceApproval) return { allowed: true };
  if (consumeToolApproval(db, toolName, args, options.taskId)) return { allowed: true };
  try {
    const pending = requestToolApproval(db, toolName, args, options.actor, options.taskId);
    return {
      allowed: false,
      reason: "This operation requires explicit human approval. No side effect was performed.",
      approvalId: pending.id,
    };
  } catch (error) {
    return {
      allowed: false,
      reason: error instanceof Error ? error.message : "Approval request could not be recorded.",
    };
  }
}

export function listToolApprovals(db: Database.Database, status: ToolApprovalStatus = "pending"): ToolApprovalRecord[] {
  ensureToolApprovalSchema(db);
  const now = Date.now();
  db.prepare("UPDATE tool_action_approvals SET status = 'expired' WHERE status IN ('pending','approved') AND expires_at <= ?").run(now);
  const rows = db.prepare(`
    SELECT id, tool_name AS toolName, task_id AS taskId, actor, args_hash AS argsHash,
      args_json AS argsJson, status, created_at AS createdAt, expires_at AS expiresAt
    FROM tool_action_approvals WHERE status = ? ORDER BY created_at DESC LIMIT 100
  `).all(status) as Array<Omit<ToolApprovalRecord, "args"> & { argsJson: string }>;
  return rows.map(({ argsJson, ...row }) => ({
    ...row,
    args: JSON.parse(argsJson || "{}") as Record<string, unknown>,
  }));
}

export function approveToolAction(db: Database.Database, approvalId: string): ToolApprovalRecord {
  ensureToolApprovalSchema(db);
  const now = Date.now();
  const transaction = db.transaction(() => {
    const result = db.prepare(`
      UPDATE tool_action_approvals SET status = 'approved', approved_at = ?
      WHERE id = ? AND status = 'pending' AND expires_at > ?
    `).run(now, approvalId, now);
    if (result.changes !== 1) throw new Error("TOOL_APPROVAL_NOT_PENDING_OR_EXPIRED");
    const row = db.prepare("SELECT task_id AS taskId FROM tool_action_approvals WHERE id = ?").get(approvalId) as { taskId: string | null };
    if (row.taskId) {
      db.prepare("UPDATE task_graph SET status = 'pending' WHERE id = ? AND status = 'awaiting_approval'").run(row.taskId);
    }
    const approved = db.prepare(`
      SELECT id, tool_name AS toolName, task_id AS taskId, actor, args_hash AS argsHash,
        args_json AS argsJson, status, created_at AS createdAt, expires_at AS expiresAt
      FROM tool_action_approvals WHERE id = ?
    `).get(approvalId) as Omit<ToolApprovalRecord, "args"> & { argsJson: string };
    return { ...approved, args: JSON.parse(approved.argsJson || "{}") as Record<string, unknown> };
  });
  return transaction();
}

export function rejectToolAction(db: Database.Database, approvalId: string): void {
  ensureToolApprovalSchema(db);
  const transaction = db.transaction(() => {
    const result = db.prepare("UPDATE tool_action_approvals SET status = 'expired' WHERE id = ? AND status = 'pending'").run(approvalId);
    if (result.changes !== 1) throw new Error("TOOL_APPROVAL_NOT_PENDING");
    const row = db.prepare("SELECT task_id AS taskId FROM tool_action_approvals WHERE id = ?").get(approvalId) as { taskId: string | null };
    if (row.taskId) db.prepare("UPDATE task_graph SET status = 'cancelled' WHERE id = ? AND status = 'awaiting_approval'").run(row.taskId);
  });
  transaction();
}
