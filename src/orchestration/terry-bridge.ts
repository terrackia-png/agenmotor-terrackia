import type { Database } from "better-sqlite3";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { FunnelAnalyst } from "./funnel-analyst.js";
import { ulid } from "ulid";
import { getAutonomyMode, type AutonomyMode } from "../agent/action-policy.js";
import { getTerrySecureToken } from "../runtime/legacy-names.js";
import {
  ensureTaskContractTables,
  findTaskByIdempotencyKey,
  insertTaskContract,
  type TaskContract,
} from "./task-contract.js";

export interface TerryBridgeConfig {
  db: Database;
  secureTokenEnvVar?: string;
  approvalTokenTtlMs?: number;
  /** supervised (default from AUTONOMY_MODE): tasks wait for a one-use token. autonomous: internal tasks run. */
  autonomyMode?: AutonomyMode;
}

export interface TerryTaskRequest {
  token: string;
  goalId: string;
  title: string;
  agentRole?: string;
  metadata?: {
    stage?: string;
    evidence?: string;
    description?: string;
    [key: string]: unknown;
  };
  /** E4.1: C1+ contract (parseTaskContract). null/undefined = legacy task, behaviour unchanged. */
  contract?: TaskContract | null;
}

/**
 * Statuses returned by the bridge. "cancelled" and "blocked" are canonical task_graph statuses;
 * there is no local "rejected" task status (E6.1).
 */
export type TerryTaskStatus = "validated" | "queued" | "accepted" | "executed" | "awaiting_approval" | "cancelled" | "blocked";

/** Canonical outcome of a request that was refused before the task existed in Agenmotor. */
export type PreTaskRejectionStatus = "blocked" | "cancelled";

/**
 * E6.1: a refusal that happens before the task exists is reported with a canonical status,
 * never as a local "rejected". "blocked": nothing was created because something outside the
 * request is missing (runtime not configured, credentials, connector offline, storage error);
 * the same request may succeed later. "cancelled": the request itself was refused (invalid input,
 * unknown goal, duplicate, semantic rule); retrying it unchanged will not create the task.
 */
export function classifyPreTaskRejection(errorCode: string): PreTaskRejectionStatus {
  const code = String(errorCode || "");
  if (code === "TERRY_NOT_CONFIGURED" || code.startsWith("TERRY_UNAUTHORIZED")
    || code.startsWith("TERRY_SQLITE_ERROR") || code.startsWith("CAPABILITY_NOT_CONFIGURED")) {
    return "blocked";
  }
  if (code.startsWith("INVALID_") || code === "REQUEST_TOO_LARGE" || code.startsWith("TERRY_GOAL_NOT_FOUND")
    || code.startsWith("TERRY_DUPLICATE_TASK") || code.startsWith("TERRACKIA_SEMANTIC_REJECT")) {
    return "cancelled";
  }
  // Unknown failure: nothing is known to be wrong with the request, so do not call it cancelled.
  return "blocked";
}

export interface TerryTaskResponse {
  taskId: string;
  status: TerryTaskStatus;
  message: string;
  /** Returned once by submitTask. Store securely; it expires and can approve only this task once. */
  approvalToken?: string;
  /** E4.1: true when an idempotencyKey was already used; nothing new was created. */
  duplicate?: boolean;
  /** E4.1: current status of the existing task on an idempotent replay. */
  taskStatus?: string;
}

interface ApprovalTokenRow {
  token_hash: string;
  expires_at: number;
  consumed_at: number | null;
}

const DEFAULT_APPROVAL_TOKEN_TTL_MS = 15 * 60 * 1000;

/** Atomic forward migration; preserves pending/consumed approval hashes and expiry. */
function migrateApprovalTokenTable(db: Database): void {
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS terry_approval_tokens (
        task_id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        consumed_at INTEGER
      )
    `);
    const legacy = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    ).get("jarvis_approval_tokens");
    if (legacy) {
      db.exec(`
        INSERT INTO terry_approval_tokens (task_id, token_hash, expires_at, consumed_at)
        SELECT task_id, token_hash, expires_at, consumed_at
        FROM jarvis_approval_tokens
        WHERE 1
        ON CONFLICT(task_id) DO UPDATE SET
          expires_at = MIN(terry_approval_tokens.expires_at, excluded.expires_at),
          consumed_at = CASE
            WHEN terry_approval_tokens.consumed_at IS NOT NULL OR excluded.consumed_at IS NOT NULL
            THEN COALESCE(terry_approval_tokens.consumed_at, excluded.consumed_at)
            ELSE NULL
          END
      `);
      db.exec("DROP TABLE jarvis_approval_tokens");
    }
  })();
}


function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export class TerryBridge {
  private db: Database;
  private secureTokenEnvVar: string;
  private approvalTokenTtlMs: number;
  private autonomyMode: AutonomyMode;

  constructor(config: TerryBridgeConfig) {
    this.db = config.db;
    this.autonomyMode = config.autonomyMode ?? getAutonomyMode();
    this.secureTokenEnvVar = config.secureTokenEnvVar || "TERRY_SECURE_TOKEN";
    this.approvalTokenTtlMs = config.approvalTokenTtlMs ?? DEFAULT_APPROVAL_TOKEN_TTL_MS;
    if (!Number.isSafeInteger(this.approvalTokenTtlMs) || this.approvalTokenTtlMs < 1000) {
      throw new Error("TERRY_INVALID_APPROVAL_TOKEN_TTL");
    }

    migrateApprovalTokenTable(this.db);
    ensureTaskContractTables(this.db);
  }

  private validateToken(token: string): void {
    const expectedToken = process.env[this.secureTokenEnvVar]
      || (this.secureTokenEnvVar === "TERRY_SECURE_TOKEN" ? getTerrySecureToken() : undefined);
    const provided = Buffer.from(token || "", "utf8");
    const expected = Buffer.from(expectedToken || "", "utf8");
    if (!expectedToken || provided.length !== expected.length || provided.length === 0 || !timingSafeEqual(provided, expected)) {
      throw new Error("TERRY_UNAUTHORIZED: Token de seguridad inválido o no configurado en el entorno.");
    }
  }

  private checkGoalExists(goalId: string): void {
    const goal = this.db.prepare("SELECT id FROM goals WHERE id = ?").get(goalId);
    if (!goal) {
      throw new Error(`TERRY_GOAL_NOT_FOUND: El objetivo '${goalId}' no existe en la base de datos.`);
    }
  }

  private checkDuplicate(goalId: string, title: string): void {
    const duplicate = this.db
      .prepare("SELECT id FROM task_graph WHERE goal_id = ? AND title = ? AND status != 'failed'")
      .get(goalId, title);
    if (duplicate) {
      throw new Error("TERRY_DUPLICATE_TASK: Ya existe una tarea idéntica activa en la cola para este objetivo.");
    }
  }

  public async submitTask(request: TerryTaskRequest): Promise<TerryTaskResponse> {
    this.validateToken(request.token);
    this.checkGoalExists(request.goalId);
    const contract = request.contract ?? null;
    // E4.1: a repeated idempotencyKey returns the task already registered and creates nothing.
    if (contract?.idempotencyKey) {
      const existing = findTaskByIdempotencyKey(this.db, contract.idempotencyKey);
      if (existing) {
        return {
          taskId: existing.taskId,
          status: "validated",
          duplicate: true,
          taskStatus: existing.status,
          message: "Ya existe una tarea con esa idempotencyKey; no se creó otra.",
        };
      }
    }
    // DECISIONES 8: no external-network work until the external-sources policy is approved.
    if (contract?.executionScope === "external") {
      throw new Error("TERRACKIA_SCOPE_NOT_ALLOWED: executionScope 'external' requiere la política de fuentes externas aprobada.");
    }
    this.checkDuplicate(request.goalId, request.title);

    const stage = request.metadata?.stage || "";
    const evidence = request.metadata?.evidence || "";
    if (request.title.toLowerCase().includes("funnel") || request.title.toLowerCase().includes("embudo")) {
      const validationResult = FunnelAnalyst.validateTransition(stage, evidence);
      if (!validationResult.valid) {
        throw new Error(`TERRACKIA_SEMANTIC_REJECT: ${validationResult.error}`);
      }
    }

    const taskId = `task_${ulid()}`;

    if (this.autonomyMode === "autonomous") {
      // Internal work runs without a task-level approval: the human gate sits on each protected
      // action the worker may propose (see orchestration/protected-actions.ts). Reopen a completed
      // goal in the same transaction so the orchestrator schedules the new task.
      try {
        this.db.transaction(() => {
          this.db.prepare(`
            INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at)
            VALUES (?, ?, ?, ?, 'pending', ?, datetime('now'))
          `).run(taskId, request.goalId, request.title, request.metadata?.description || request.title, request.agentRole || "generalist");
          if (contract) insertTaskContract(this.db, taskId, contract);
          this.db.prepare("UPDATE goals SET status = 'active' WHERE id = ? AND status = 'completed'").run(request.goalId);
        })();
      } catch (sqliteError) {
        const detail = sqliteError instanceof Error ? sqliteError.message : String(sqliteError);
        throw new Error(`TERRY_SQLITE_ERROR: Fallo al guardar en base de datos. ${detail}`);
      }
      return {
        taskId,
        status: "queued",
        message: "Tarea interna en cola para ejecución autónoma. Solo las acciones protegidas (dinero, publicación, sistema) requieren aprobación humana.",
      };
    }

    const approvalToken = randomBytes(32).toString("hex");
    const tokenHash = hashToken(approvalToken);
    const expiresAt = Date.now() + this.approvalTokenTtlMs;

    const transaction = this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at)
        VALUES (?, ?, ?, ?, 'awaiting_approval', ?, datetime('now'))
      `).run(
        taskId,
        request.goalId,
        request.title,
        request.metadata?.description || request.title,
        request.agentRole || "generalist",
      );
      if (contract) insertTaskContract(this.db, taskId, contract);

      this.db.prepare(`
        INSERT INTO terry_approval_tokens (task_id, token_hash, expires_at, consumed_at)
        VALUES (?, ?, ?, NULL)
      `).run(taskId, tokenHash, expiresAt);
    });

    try {
      transaction();
    } catch (sqliteError) {
      const detail = sqliteError instanceof Error ? sqliteError.message : String(sqliteError);
      throw new Error(`TERRY_SQLITE_ERROR: Fallo al guardar en base de datos. ${detail}`);
    }

    return {
      taskId,
      status: "awaiting_approval",
      approvalToken,
      message: `Tarea validada y guardada. La aprobación requiere el token de un solo uso, válido durante ${Math.ceil(this.approvalTokenTtlMs / 60000)} minutos.`,
    };
  }

  /**
   * Issues a fresh one-use approval token for a task still awaiting approval and
   * invalidates the previous one. Only the human-approval channel may call this.
   */
  public reissueApprovalToken(taskId: string): TerryTaskResponse {
    const task = this.db.prepare("SELECT status FROM task_graph WHERE id = ?").get(taskId) as { status: string } | undefined;
    if (!task) throw new Error("TERRY_TASK_NOT_FOUND");
    if (task.status !== "awaiting_approval") throw new Error("TERRY_TASK_NOT_AWAITING_APPROVAL");
    const row = this.db.prepare("SELECT consumed_at FROM terry_approval_tokens WHERE task_id = ?").get(taskId) as { consumed_at: number | null } | undefined;
    if (row && row.consumed_at !== null) throw new Error("TERRY_APPROVAL_ALREADY_CONSUMED");
    const approvalToken = randomBytes(32).toString("hex");
    if (!row) {
      // Task derived by the Orchestrator from a goal (no TERRY submission): it was held in
      // awaiting_approval without a token. The approval channel issues its first one-use token here.
      this.db.prepare("INSERT INTO terry_approval_tokens (task_id, token_hash, expires_at, consumed_at) VALUES (?, ?, ?, NULL)")
        .run(taskId, hashToken(approvalToken), Date.now() + this.approvalTokenTtlMs);
    } else {
      this.db.prepare("UPDATE terry_approval_tokens SET token_hash = ?, expires_at = ? WHERE task_id = ? AND consumed_at IS NULL")
        .run(hashToken(approvalToken), Date.now() + this.approvalTokenTtlMs, taskId);
    }
    return { taskId, status: "awaiting_approval", approvalToken,
      message: "Nuevo token de aprobación de un solo uso emitido; el anterior quedó invalidado." };
  }

  public approveTask(taskId: string, approvalToken: string): TerryTaskResponse {
    if (!approvalToken || !/^[a-f0-9]{64}$/i.test(approvalToken)) {
      throw new Error("TERRY_APPROVAL_TOKEN_INVALID");
    }

    const now = Date.now();
    const transaction = this.db.transaction(() => {
      const task = this.db
        .prepare("SELECT status FROM task_graph WHERE id = ?")
        .get(taskId) as { status: string } | undefined;
      if (!task) throw new Error(`TERRY_TASK_NOT_FOUND: Tarea ${taskId} no encontrada.`);
      if (task.status !== "awaiting_approval") {
        throw new Error(`TERRY_TASK_NOT_AWAITING_APPROVAL: La tarea ${taskId} tiene estado ${task.status} y no puede ser aprobada.`);
      }

      const record = this.db
        .prepare("SELECT token_hash, expires_at, consumed_at FROM terry_approval_tokens WHERE task_id = ?")
        .get(taskId) as ApprovalTokenRow | undefined;
      if (!record || !constantTimeEqual(record.token_hash, hashToken(approvalToken))) {
        throw new Error("TERRY_APPROVAL_TOKEN_INVALID");
      }
      if (record.consumed_at !== null) throw new Error("TERRY_APPROVAL_TOKEN_USED");
      if (record.expires_at <= now) throw new Error("TERRY_APPROVAL_TOKEN_EXPIRED");

      const consumed = this.db.prepare(`
        UPDATE terry_approval_tokens SET consumed_at = ?
        WHERE task_id = ? AND consumed_at IS NULL AND expires_at > ?
      `).run(now, taskId, now);
      if (consumed.changes !== 1) throw new Error("TERRY_APPROVAL_TOKEN_USED");

      const updated = this.db.prepare(`
        UPDATE task_graph SET status = 'pending'
        WHERE id = ? AND status = 'awaiting_approval'
      `).run(taskId);
      if (updated.changes !== 1) throw new Error("TERRY_TASK_NOT_AWAITING_APPROVAL");

      // The task is now executable. If its goal had already been closed as 'completed'
      // (all earlier tasks done), reopen it so the orchestrator schedules this task;
      // otherwise it would sit in 'pending' forever. Paused/failed goals are left alone.
      this.db.prepare(`
        UPDATE goals SET status = 'active'
        WHERE id = (SELECT goal_id FROM task_graph WHERE id = ?) AND status = 'completed'
      `).run(taskId);
    });

    transaction();
    return {
      taskId,
      status: "accepted",
      message: "Aprobación de un solo uso consumida. Tarea movida a la cola de ejecución.",
    };
  }
  public rejectTask(taskId: string, approvalToken: string): TerryTaskResponse {
    if (!approvalToken || !/^[a-f0-9]{64}$/i.test(approvalToken)) {
      throw new Error("TERRY_APPROVAL_TOKEN_INVALID");
    }

    const now = Date.now();
    const transaction = this.db.transaction(() => {
      const task = this.db.prepare("SELECT status FROM task_graph WHERE id = ?").get(taskId) as { status: string } | undefined;
      if (!task) throw new Error(`TERRY_TASK_NOT_FOUND: Tarea ${taskId} no encontrada.`);
      if (task.status !== "awaiting_approval") {
        throw new Error(`TERRY_TASK_NOT_AWAITING_APPROVAL: La tarea ${taskId} tiene estado ${task.status} y no puede rechazarse.`);
      }
      const record = this.db.prepare(
        "SELECT token_hash, expires_at, consumed_at FROM terry_approval_tokens WHERE task_id = ?",
      ).get(taskId) as ApprovalTokenRow | undefined;
      if (!record || !constantTimeEqual(record.token_hash, hashToken(approvalToken))) {
        throw new Error("TERRY_APPROVAL_TOKEN_INVALID");
      }
      if (record.consumed_at !== null) throw new Error("TERRY_APPROVAL_TOKEN_USED");
      if (record.expires_at <= now) throw new Error("TERRY_APPROVAL_TOKEN_EXPIRED");

      const consumed = this.db.prepare(
        "UPDATE terry_approval_tokens SET consumed_at = ? WHERE task_id = ? AND consumed_at IS NULL AND expires_at > ?",
      ).run(now, taskId, now);
      if (consumed.changes !== 1) throw new Error("TERRY_APPROVAL_TOKEN_USED");

      const updated = this.db.prepare(
        "UPDATE task_graph SET status = 'cancelled' WHERE id = ? AND status = 'awaiting_approval'",
      ).run(taskId);
      if (updated.changes !== 1) throw new Error("TERRY_TASK_NOT_AWAITING_APPROVAL");
    });
    transaction();
    return { taskId, status: "cancelled", message: "Solicitud rechazada: la tarea quedó cancelled y no será ejecutada." };
  }
}
