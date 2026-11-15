import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import { TerryBridge } from "../orchestration/terry-bridge.ts";
import { MIGRATION_V9, MIGRATION_V11 } from "../state/schema.ts";

describe("TerryBridge - Suite de Pruebas Unitarias e Integración", () => {
  let db: any;
  let bridge: TerryBridge;
  const MOCK_TOKEN = "test_secret_auth_2026_xyz";

  beforeEach(() => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    db.exec(MIGRATION_V9);
    db.exec(MIGRATION_V11);

    db.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES (?, 'goal', 'desc', 'active', datetime('now'))").run("goal_001");

    process.env.TERRY_SECURE_TOKEN = MOCK_TOKEN;

    bridge = new TerryBridge({
      db,
      secureTokenEnvVar: "TERRY_SECURE_TOKEN"
    });
  });

  afterEach(() => {
    db.close();
  });

  it("debe rechazar solicitudes con tokens de seguridad inválidos", async () => {
    await expect(
      bridge.submitTask({
        token: "token_incorrecto",
        goalId: "goal_001",
        title: "Comprobar Embudo"
      })
    ).rejects.toThrow("TERRY_UNAUTHORIZED");
  });

  it("debe rechazar si el objetivo (goalId) no existe", async () => {
    await expect(
      bridge.submitTask({
        token: MOCK_TOKEN,
        goalId: "goal_no_existente",
        title: "Tarea General"
      })
    ).rejects.toThrow("TERRY_GOAL_NOT_FOUND");
  });

  it("debe rechazar transiciones de funnel si la evidencia es inválida", async () => {
    await expect(
      bridge.submitTask({
        token: MOCK_TOKEN,
        goalId: "goal_001",
        title: "Update Funnel",
        metadata: {
          stage: "published_verified",
          evidence: "Falta archivo y hash"
        }
      })
    ).rejects.toThrow("TERRACKIA_SEMANTIC_REJECT");
  });

  it("debe validar y encolar exitosamente transiciones de funnel válidas en awaiting_approval", async () => {
    const res = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Update Funnel",
      metadata: {
        stage: "published_verified",
        evidence: "Se publica asset en /content/bundle.json con hash md5 da39a3ee5e6b4b0d3255bfef95601890"
      }
    });

    expect(res.status).toBe("awaiting_approval");
    expect(res.taskId).toContain("task_");

    const taskInDb = db.prepare("SELECT * FROM task_graph WHERE id = ?").get(res.taskId);
    expect(taskInDb).toBeDefined();
    expect(taskInDb.status).toBe("awaiting_approval");
  });

  it("encola automáticamente análisis local seguro sin token ni aprobación manual", async () => {
    const res = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Analizar archivos locales",
      metadata: { executionScope: "local_analysis" }
    });

    expect(res.status).toBe("queued");
    expect(res.approvalToken).toBeUndefined();
    const taskInDb = db.prepare("SELECT status, result FROM task_graph WHERE id = ?").get(res.taskId);
    expect(taskInDb.status).toBe("pending");
    expect(taskInDb.result).toBeNull();
  });

  it("requiere aprobación humana de un solo uso para escrituras locales", async () => {
    const res = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Actualizar el archivo README del proyecto",
      metadata: { executionScope: "local_write" }
    });

    expect(res.status).toBe("awaiting_approval");
    expect(res.approvalToken).toBeDefined();
    const taskInDb = db.prepare("SELECT status, result FROM task_graph WHERE id = ?").get(res.taskId);
    expect(taskInDb.status).toBe("awaiting_approval");
    expect(taskInDb.result).toContain("approvalTokenHash");
  });

  it("mantiene tareas de análisis en modo local aunque mencionen una acción externa", async () => {
    const res = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Analizar el flujo para publicar un producto",
      metadata: { executionScope: "local_analysis" }
    });
    expect(res.status).toBe("queued");
    const task = db.prepare("SELECT execution_scope FROM task_graph WHERE id = ?").get(res.taskId);
    expect(task.execution_scope).toBe("local_analysis");
  });

  it("mantiene aprobación humana para acciones externas y financieras", async () => {
    for (const executionScope of ["external", "financial"] as const) {
      const res = await bridge.submitTask({
        token: MOCK_TOKEN,
        goalId: "goal_001",
        title: `Acción protegida ${executionScope}`,
        metadata: { executionScope }
      });
      expect(res.status).toBe("awaiting_approval");
      expect(res.approvalToken).toBeDefined();
    }
  });

  it("debe consumir el token de aprobación y rechazar su reutilización", async () => {
    const res = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Aprobación de un solo uso"
    });

    expect(res.approvalToken).toBeDefined();
    bridge.approveTask(res.taskId, res.approvalToken!);
    expect(() => bridge.approveTask(res.taskId, res.approvalToken!)).toThrow("TERRY_TASK_NOT_AWAITING_APPROVAL");
  });

  it("debe prevenir tareas duplicadas bajo el mismo objetivo (idempotencia)", async () => {
    const payload = {
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Tarea Única de Sincronización"
    };

    await bridge.submitTask(payload);

    await expect(
      bridge.submitTask(payload)
    ).rejects.toThrow("TERRY_DUPLICATE_TASK");
  });

  it("debe permitir transicionar una tarea a pending mediante approveTask de forma transaccional", async () => {
    const res = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Tarea para Aprobar"
    });

    const approveRes = bridge.approveTask(res.taskId, res.approvalToken!);
    expect(approveRes.status).toBe("accepted");

    const taskInDb = db.prepare("SELECT status FROM task_graph WHERE id = ?").get(res.taskId);
    expect(taskInDb.status).toBe("pending");
  });

  it("rechaza una tarea protegida con token de un solo uso y la deja bloqueada", async () => {
    const res = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Acción protegida para rechazar",
      metadata: { executionScope: "local_write" }
    });

    expect(res.status).toBe("awaiting_approval");
    const rejected = bridge.rejectTask(res.taskId, res.approvalToken!);
    expect(rejected.status).toBe("accepted");

    const taskInDb = db.prepare("SELECT status, result FROM task_graph WHERE id = ?").get(res.taskId);
    expect(taskInDb.status).toBe("blocked");
    expect(taskInDb.result).toBeNull();
    expect(() => bridge.rejectTask(res.taskId, res.approvalToken!)).toThrow("TERRY_TASK_NOT_AWAITING_APPROVAL");
  });
});
