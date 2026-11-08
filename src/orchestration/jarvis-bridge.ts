import type { Database } from "better-sqlite3";
import { FunnelAnalyst } from "./funnel-analyst.js";
import { ulid } from "ulid";

export interface JarvisBridgeConfig {
  db: Database;
  secureTokenEnvVar?: string;
}

export interface JarvisTaskRequest {
  token: string;
  goalId: string;
  title: string;
  agentRole?: string;
  metadata?: {
    stage?: string;
    evidence?: string;
    [key: string]: any;
  };
}

export type JarvisTaskStatus = "validated" | "queued" | "accepted" | "executed" | "awaiting_approval";

export interface JarvisTaskResponse {
  taskId: string;
  status: JarvisTaskStatus;
  message: string;
}

export class JarvisBridge {
  private db: Database;
  private secureTokenEnvVar: string;

  constructor(config: JarvisBridgeConfig) {
    this.db = config.db;
    this.secureTokenEnvVar = config.secureTokenEnvVar || "JARVIS_SECURE_TOKEN";
  }

  private validateToken(token: string): void {
    const expectedToken = process.env[this.secureTokenEnvVar];
    if (!expectedToken || token !== expectedToken) {
      throw new Error("JARVIS_UNAUTHORIZED: Token de seguridad inválido o no configurado en el entorno.");
    }
  }

  private checkGoalExists(goalId: string): void {
    const goal = this.db
      .prepare("SELECT id FROM goals WHERE id = ?")
      .get(goalId);
    if (!goal) {
      throw new Error(`JARVIS_GOAL_NOT_FOUND: El objetivo '${goalId}' no existe en la base de datos.`);
    }
  }

  private checkDuplicate(goalId: string, title: string): void {
    // Detección de duplicación simple mediante título y meta
    const duplicate = this.db
      .prepare("SELECT id FROM task_graph WHERE goal_id = ? AND title = ? AND status != 'failed'")
      .get(goalId, title);
    if (duplicate) {
      throw new Error("JARVIS_DUPLICATE_TASK: Ya existe una tarea idéntica activa en la cola para este objetivo.");
    }
  }

  public async submitTask(request: JarvisTaskRequest): Promise<JarvisTaskResponse> {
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

    // Generación de ID único y persistencia segura
    const taskId = `task_${ulid()}`;
    const status: JarvisTaskStatus = "awaiting_approval"; 

    // Inserción transaccional directa compatible con better-sqlite3
    const transaction = this.db.transaction(() => {
      this.db.prepare(`
        INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at)
        VALUES (?, ?, ?, ?, 'awaiting_approval', ?, datetime('now'))
      `).run(
        taskId,
        request.goalId,
        request.title,
        request.metadata?.description || request.title,
        request.agentRole || "generalist"
      );
    });

    try {
      transaction();
    } catch (sqliteError: any) {
      throw new Error(`JARVIS_SQLITE_ERROR: Fallo al guardar en base de datos. ${sqliteError.message}`);
    }

    return {
      taskId,
      status,
      message: "Evidencia validada y tarea guardada de manera exitosa en la cola de ejecución del orquestador."
    };
  }

  public approveTask(taskId: string, token: string): JarvisTaskResponse {
    this.validateToken(token);

    const transaction = this.db.transaction(() => {
      const task = this.db
        .prepare("SELECT status FROM task_graph WHERE id = ?")
        .get(taskId) as { status: string } | undefined;

      if (!task) {
        throw new Error(`JARVIS_TASK_NOT_FOUND: Tarea ${taskId} no encontrada.`);
      }

      if (task.status !== "awaiting_approval") {
        throw new Error(`JARVIS_TASK_NOT_AWAITING_APPROVAL: La tarea ${taskId} tiene estado ${task.status} y no puede ser aprobada.`);
      }

      this.db
        .prepare("UPDATE task_graph SET status = 'pending' WHERE id = ?")
        .run(taskId);
    });

    transaction();

    return {
      taskId,
      status: "accepted",
      message: "Tarea aprobada con éxito y movida a la cola de ejecución."
    };
  }
}
