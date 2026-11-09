import type { Database } from "better-sqlite3";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { FunnelAnalyst } from "./funnel-analyst.js";
import { ulid } from "ulid";

export interface JarvisBridgeConfig {
  db: Database;
  secureTokenEnvVar?: string;
  approvalTokenTtlMs?: number;
}

export interface JarvisTaskRequest {
  token: string;
  goalId: string;
  title: string;
  agentRole?: string;
  metadata?: {
    stage?: string;
    evidence?: string;
    description?: string;
    requiresHumanApproval?: boolean;
    [key: string]: unknown;
  };
}

export type JarvisTaskStatus = "validated" | "queued" | "accepted" | "executed" | "awaiting_approval" | "rejected";

export interface JarvisTaskResponse {
  taskId: string;
  status: JarvisTaskStatus;
  message: string;
  /** Returned once by submitTask. Store securely; it expires and can approve only this task once. */
  approvalToken?: string;
}

interface ApprovalTokenRow {
  token_hash: string;
  expires_at: number;
  consumed_at: number | null;
}

const DEFAULT_APPROVAL_TOKEN_TTL_MS = 15 * 60 * 1000;

function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export class JarvisBridge {
  private db: Database;
  private secureTokenEnvVar: string;
  private approvalTokenTtlMs: number;

  constructor(config: JarvisBridgeConfig) {
    this.db = config.db;
    this.secureTokenEnvVar = config.secureTokenEnvVar || "JARVIS_SECURE_TOKEN";
    this.approvalTokenTtlMs = config.approvalTokenTtlMs ?? DEFAULT_APPROVAL_TOKEN_TTL_MS;
    if (!Number.isSafeInteger(this.approvalTokenTtlMs) || this.approvalTokenTtlMs < 1000) {
      throw new Error("JARVIS_INVALID_APPROVAL_TOKEN_TTL");
    }

    // Persist only a cryptographic hash. The raw approval token is returned once.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS jarvis_approval_tokens (
        task_id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        consumed_at INTEGER
      )
    `);

    // Ensure the durable wake queue exists for older local databases and focused tests.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS wake_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT NOT NULL,
        reason TEXT NOT NULL,
        payload TEXT DEFAULT '{}',
        consumed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_wake_unconsumed
        ON wake_events(created_at) WHERE consumed_at IS NULL;
    `);
  }

  private validateToken(token: string): void {
    const expectedToken = process.env[this.secureTokenEnvVar];
    const provided = Buffer.from(token || "", "utf8");
    const expected = Buffer.from(expectedToken || "", "utf8");
    if (!expectedToken || provided.length !== expected.length || provided.length === 0 || !timingSafeEqual(provided, expected)) {
      throw new Error("JARVIS_UNAUTHORIZED: Token de seguridad inválido o no configurado en el entorno.");
    }
  }

  private checkGoalExists(goalId: string): void {
    const goal = this.db.prepare("SELECT id FROM goals WHERE id = ?").get(goalId);
    if (!goal) {
      throw new Error(`JARVIS_GOAL_NOT_FOUND: El objetivo '${goalId}' no existe en la base de datos.`);
    }
  }

  private checkDuplicate(goalId: string, title: string): void {
    const duplicate = this.db
      .prepare("SELECT id FROM task_graph WHERE goal_id = ? AND title = ? AND status != 'failed'")
      .get(goalId, title);
    if (duplicate) {
      throw new Error("JARVIS_DUPLICATE_TASK: Ya existe una tarea idéntica activa en la cola para este objetivo.");
    }
  }

  public async submitTask(request: JarvisTaskRequest): Promise<JarvisTaskResponse> {
    this.validateToken(request.token);
    this.checkGoalExists(request.goalId);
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
    const requiresApproval = request.metadata?.requiresHumanApproval === true;
    const approvalToken = requiresApproval ? randomBytes(32).toString("hex") : undefined;
    const tokenHash = approvalToken ? hashToken(approvalToken) : undefined;
    const expiresAt = Date.now() + this.approvalTokenTtlMs;

    const transaction = this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
      `).run(
        taskId,
        request.goalId,
        request.title,
        request.metadata?.description || request.title,
        requiresApproval ? "awaiting_approval" : "pending",
        request.agentRole || "generalist",
      );

      if (requiresApproval && tokenHash) {
        this.db.prepare(`
          INSERT INTO jarvis_approval_tokens (task_id, token_hash, expires_at, consumed_at)
          VALUES (?, ?, ?, NULL)
        `).run(taskId, tokenHash, expiresAt);
      } else {
        // Internal work enters the queue immediately; it must not wait for a
        // second human confirmation. The worker tool boundary prevents external actions.
        this.db.prepare(
          "INSERT INTO wake_events (source, reason, payload) VALUES (?, ?, ?)",
        ).run("creator", "JARVIS task submitted", JSON.stringify({ taskId }));
      }
    });

    try {
      transaction();
    } catch (sqliteError) {
      const detail = sqliteError instanceof Error ? sqliteError.message : String(sqliteError);
      throw new Error(`JARVIS_SQLITE_ERROR: Fallo al guardar en base de datos. ${detail}`);
    }

    return {
      taskId,
      status: requiresApproval ? "awaiting_approval" : "queued",
      ...(approvalToken ? { approvalToken } : {}),
      message: requiresApproval
        ? `Tarea validada y guardada. La aprobación requiere el token de un solo uso, válido durante ${Math.ceil(this.approvalTokenTtlMs / 60000)} minutos.`
        : "Tarea validada y encolada. La ejecución interna comienza automáticamente; las operaciones externas críticas requieren aprobación en su punto de ejecución.",
    };
  }

  public approveTask(taskId: string, approvalToken: string): JarvisTaskResponse {
    if (!approvalToken || !/^[a-f0-9]{64}$/i.test(approvalToken)) {
      throw new Error("JARVIS_APPROVAL_TOKEN_INVALID");
    }

    const now = Date.now();
    const transaction = this.db.transaction(() => {
      const task = this.db
        .prepare("SELECT status FROM task_graph WHERE id = ?")
        .get(taskId) as { status: string } | undefined;
      if (!task) throw new Error(`JARVIS_TASK_NOT_FOUND: Tarea ${taskId} no encontrada.`);
      if (task.status !== "awaiting_approval") {
        throw new Error(`JARVIS_TASK_NOT_AWAITING_APPROVAL: La tarea ${taskId} tiene estado ${task.status} y no puede ser aprobada.`);
      }

      const record = this.db
        .prepare("SELECT token_hash, expires_at, consumed_at FROM jarvis_approval_tokens WHERE task_id = ?")
        .get(taskId) as ApprovalTokenRow | undefined;
      if (!record || !constantTimeEqual(record.token_hash, hashToken(approvalToken))) {
        throw new Error("JARVIS_APPROVAL_TOKEN_INVALID");
      }
      if (record.consumed_at !== null) throw new Error("JARVIS_APPROVAL_TOKEN_USED");
      if (record.expires_at <= now) throw new Error("JARVIS_APPROVAL_TOKEN_EXPIRED");

      const consumed = this.db.prepare(`
        UPDATE jarvis_approval_tokens SET consumed_at = ?
        WHERE task_id = ? AND consumed_at IS NULL AND expires_at > ?
      `).run(now, taskId, now);
      if (consumed.changes !== 1) throw new Error("JARVIS_APPROVAL_TOKEN_USED");

      const updated = this.db.prepare(`
        UPDATE task_graph SET status = 'pending'
        WHERE id = ? AND status = 'awaiting_approval'
      `).run(taskId);
      if (updated.changes !== 1) throw new Error("JARVIS_TASK_NOT_AWAITING_APPROVAL");

      // Persist the wake-up in the same transaction as approval so an accepted
      // task cannot be left pending without notifying a sleeping local runtime.
      this.db.prepare(
        "INSERT INTO wake_events (source, reason, payload) VALUES (?, ?, ?)",
      ).run("creator", "JARVIS task approved", JSON.stringify({ taskId }));
    });

    transaction();
    return {
      taskId,
      status: "accepted",
      message: "Aprobación de un solo uso consumida. Tarea movida a la cola de ejecución.",
    };
  }
  public rejectTask(taskId: string, approvalToken: string): JarvisTaskResponse {
    if (!approvalToken || !/^[a-f0-9]{64}$/i.test(approvalToken)) {
      throw new Error("JARVIS_APPROVAL_TOKEN_INVALID");
    }

    const now = Date.now();
    const transaction = this.db.transaction(() => {
      const task = this.db.prepare("SELECT status FROM task_graph WHERE id = ?").get(taskId) as { status: string } | undefined;
      if (!task) throw new Error(`JARVIS_TASK_NOT_FOUND: Tarea ${taskId} no encontrada.`);
      if (task.status !== "awaiting_approval") {
        throw new Error(`JARVIS_TASK_NOT_AWAITING_APPROVAL: La tarea ${taskId} tiene estado ${task.status} y no puede rechazarse.`);
      }
      const record = this.db.prepare(
        "SELECT token_hash, expires_at, consumed_at FROM jarvis_approval_tokens WHERE task_id = ?",
      ).get(taskId) as ApprovalTokenRow | undefined;
      if (!record || !constantTimeEqual(record.token_hash, hashToken(approvalToken))) {
        throw new Error("JARVIS_APPROVAL_TOKEN_INVALID");
      }
      if (record.consumed_at !== null) throw new Error("JARVIS_APPROVAL_TOKEN_USED");
      if (record.expires_at <= now) throw new Error("JARVIS_APPROVAL_TOKEN_EXPIRED");

      const consumed = this.db.prepare(
        "UPDATE jarvis_approval_tokens SET consumed_at = ? WHERE task_id = ? AND consumed_at IS NULL AND expires_at > ?",
      ).run(now, taskId, now);
      if (consumed.changes !== 1) throw new Error("JARVIS_APPROVAL_TOKEN_USED");

      const updated = this.db.prepare(
        "UPDATE task_graph SET status = 'cancelled' WHERE id = ? AND status = 'awaiting_approval'",
      ).run(taskId);
      if (updated.changes !== 1) throw new Error("JARVIS_TASK_NOT_AWAITING_APPROVAL");
    });
    transaction();
    return { taskId, status: "rejected", message: "Solicitud rechazada. La tarea no será ejecutada." };
  }
}
