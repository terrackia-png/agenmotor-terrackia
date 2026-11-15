import type { Database } from "better-sqlite3";
import { FunnelAnalyst } from "./funnel-analyst.js";
import { ulid } from "ulid";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export interface TerryBridgeConfig {
  db: Database;
  secureTokenEnvVar?: string;
}

export interface TerryTaskRequest {
  token: string;
  goalId: string;
  title: string;
  agentRole?: string;
  priority?: number;
  metadata?: {
    stage?: string;
    evidence?: string;
    executionScope?: "local_analysis" | "local_read" | "local_write" | "external" | "financial";
    [key: string]: any;
  };
}

export type TerryTaskStatus = "validated" | "queued" | "accepted" | "executed" | "awaiting_approval" | "rejected";

export interface TerryTaskResponse {
  taskId: string;
  status: TerryTaskStatus;
  message: string;
  approvalToken?: string;
}

export class TerryBridge {
  private db: Database;
  private secureTokenEnvVar: string;

  constructor(config: TerryBridgeConfig) {
    this.db = config.db;
    this.secureTokenEnvVar = config.secureTokenEnvVar || "TERRY_SECURE_TOKEN";
  }

  private validateToken(token: string): void {
    const expectedToken = process.env[this.secureTokenEnvVar] || process.env.TERRY_SECURE_TOKEN;
    if (!expectedToken || !token) {
      throw new Error("TERRY_UNAUTHORIZED: Token de seguridad inválido o no configurado en el entorno.");
    }
    const expected = Buffer.from(expectedToken, "utf8");
    const supplied = Buffer.from(token, "utf8");
    if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
      throw new Error("TERRY_UNAUTHORIZED: Token de seguridad inválido o no configurado en el entorno.");
    }
  }

  private checkGoalExists(goalId: string): void {
    const goal = this.db
      .prepare("SELECT id FROM goals WHERE id = ?")
      .get(goalId);
    if (!goal) {
      throw new Error(`TERRY_GOAL_NOT_FOUND: El objetivo '${goalId}' no existe en la base de datos.`);
    }
  }

  private checkDuplicate(goalId: string, title: string): void {
    // Detección de duplicación simple mediante título y meta
    const duplicate = this.db
      .prepare("SELECT id FROM task_graph WHERE goal_id = ? AND title = ? AND status NOT IN ('failed','completed','cancelled')")
      .get(goalId, title);
    if (duplicate) {
      throw new Error("TERRY_DUPLICATE_TASK: Ya existe una tarea idéntica activa en la cola para este objetivo.");
    }
  }

  public async submitTask(request: TerryTaskRequest): Promise<TerryTaskResponse> {
    // 1. Validar Autorización
    this.validateToken(request.token);

    // 2. Verificar existencia del Goal
    this.checkGoalExists(request.goalId);

    // 3. Comprobar Idempotencia
    this.checkDuplicate(request.goalId, request.title);

    const stage = request.metadata?.stage || "";
    const evidence = request.metadata?.evidence || "";

    // 4. Control de calidad semántica utilizando el FunnelAnalyst real del motor
    if (request.title.toLowerCase().includes("funnel") || request.title.toLowerCase().includes("embudo")) {
      const validationResult = FunnelAnalyst.validateTransition(stage, evidence);
      if (!validationResult.valid) {
        throw new Error(`TERRACKIA_SEMANTIC_REJECT: ${validationResult.error}`);
      }
    }

    // Safe local analysis/read tasks may enter the queue automatically.
    // Writes, external actions and financial tasks keep one-use human approval.
    const executionScope = request.metadata?.executionScope || "external";
    const requiresApproval = executionScope !== "local_analysis" && executionScope !== "local_read";
    const taskId = `task_${ulid()}`;
    const status: TerryTaskStatus = requiresApproval ? "awaiting_approval" : "queued";
    const approvalToken = requiresApproval ? randomBytes(32).toString("hex") : undefined;
    const approvalTokenHash = approvalToken
      ? createHash("sha256").update(approvalToken).digest("hex")
      : null;
    const approvalExpiresAt = approvalToken ? Date.now() + 5 * 60 * 1000 : null;

    const transaction = this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, priority, result, created_at, execution_scope)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
      `).run(
        taskId,
        request.goalId,
        request.title,
        request.metadata?.description || request.title,
        requiresApproval ? "awaiting_approval" : "pending",
        request.agentRole || "generalist",
        Math.max(0, Math.min(100, Number(request.priority ?? 50))),
        approvalTokenHash ? JSON.stringify({ approvalTokenHash, approvalExpiresAt }) : null,
        executionScope,
      );
    });

    try {
      transaction();
    } catch (sqliteError: any) {
      throw new Error(`TERRY_SQLITE_ERROR: Fallo al guardar en base de datos. ${sqliteError.message}`);
    }

    return {
      taskId,
      status,
      ...(approvalToken ? { approvalToken } : {}),
      message: requiresApproval
        ? "Tarea registrada; requiere aprobación humana de un solo uso."
        : "Tarea local validada y agregada automáticamente a la cola bajo las reglas de protección de archivos.",
    };
  }

  public approveTask(taskId: string, approvalToken: string): TerryTaskResponse {
    const transaction = this.db.transaction(() => {
      const task = this.db
        .prepare("SELECT status, result FROM task_graph WHERE id = ?")
        .get(taskId) as { status: string; result: string | null } | undefined;

      if (!task) {
        throw new Error(`TERRY_TASK_NOT_FOUND: Tarea ${taskId} no encontrada.`);
      }
      if (task.status !== "awaiting_approval") {
        throw new Error(`TERRY_TASK_NOT_AWAITING_APPROVAL: La tarea ${taskId} tiene estado ${task.status} y no puede ser aprobada.`);
      }

      let approval: { approvalTokenHash?: string; approvalExpiresAt?: number } = {};
      try {
        approval = JSON.parse(task.result || "{}");
      } catch {
        throw new Error("TERRY_APPROVAL_TOKEN_INVALID: Token de aprobación inválido.");
      }

      const expectedHash = Buffer.from(approval.approvalTokenHash || "", "hex");
      const suppliedHash = Buffer.from(createHash("sha256").update(approvalToken || "").digest("hex"), "hex");
      if (
        !approval.approvalTokenHash ||
        !approval.approvalExpiresAt ||
        Date.now() >= approval.approvalExpiresAt ||
        expectedHash.length !== suppliedHash.length ||
        !timingSafeEqual(expectedHash, suppliedHash)
      ) {
        throw new Error("TERRY_APPROVAL_TOKEN_INVALID: Token inválido, vencido o ya utilizado.");
      }

      // Clearing result consumes the token atomically; a replay cannot approve again.
      this.db
        .prepare("UPDATE task_graph SET status = 'pending', result = NULL WHERE id = ? AND status = 'awaiting_approval'")
        .run(taskId);
    });

    transaction();

    return {
      taskId,
      status: "accepted",
      message: "Tarea aprobada con token de un solo uso y movida a la cola de ejecución."
    };
  }

  public rejectTask(taskId: string, approvalToken: string): TerryTaskResponse {
    const transaction = this.db.transaction(() => {
      const task = this.db
        .prepare("SELECT status, result FROM task_graph WHERE id = ?")
        .get(taskId) as { status: string; result: string | null } | undefined;

      if (!task) {
        throw new Error(`TERRY_TASK_NOT_FOUND: Tarea ${taskId} no encontrada.`);
      }
      if (task.status !== "awaiting_approval") {
        throw new Error(`TERRY_TASK_NOT_AWAITING_APPROVAL: La tarea ${taskId} tiene estado ${task.status} y no puede ser rechazada.`);
      }

      let approval: { approvalTokenHash?: string; approvalExpiresAt?: number } = {};
      try {
        approval = JSON.parse(task.result || "{}");
      } catch {
        throw new Error("TERRY_APPROVAL_TOKEN_INVALID: Token de aprobación inválido.");
      }

      const expectedHash = Buffer.from(approval.approvalTokenHash || "", "hex");
      const suppliedHash = Buffer.from(createHash("sha256").update(approvalToken || "").digest("hex"), "hex");
      if (
        !approval.approvalTokenHash ||
        !approval.approvalExpiresAt ||
        Date.now() >= approval.approvalExpiresAt ||
        expectedHash.length !== suppliedHash.length ||
        !timingSafeEqual(expectedHash, suppliedHash)
      ) {
        throw new Error("TERRY_APPROVAL_TOKEN_INVALID: Token inválido, vencido o ya utilizado.");
      }

      this.db.prepare(
        "UPDATE task_graph SET status = 'blocked', result = NULL, completed_at = NULL WHERE id = ? AND status = 'awaiting_approval'",
      ).run(taskId);
    });

    transaction();

    return {
      taskId,
      status: "rejected",
      message: "Tarea rechazada por una persona; permanece bloqueada y no se ejecutará.",
    };
  }
}
