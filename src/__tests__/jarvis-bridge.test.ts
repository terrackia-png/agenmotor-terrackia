import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import { JarvisBridge } from "../orchestration/jarvis-bridge.ts";
import { MIGRATION_V9 } from "../state/schema.ts";

describe("JarvisBridge - Suite de Pruebas Unitarias e Integración", () => {
  let db: any;
  let bridge: JarvisBridge;
  const MOCK_TOKEN = "test_secret_auth_2026_xyz";

  beforeEach(() => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    db.exec(MIGRATION_V9);

    db.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES (?, 'goal', 'desc', 'active', datetime('now'))").run("goal_001");

    process.env.JARVIS_SECURE_TOKEN = MOCK_TOKEN;

    bridge = new JarvisBridge({
      db,
      secureTokenEnvVar: "JARVIS_SECURE_TOKEN"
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
    ).rejects.toThrow("JARVIS_UNAUTHORIZED");
  });

  it("debe encolar tareas internas sin pedir una segunda aprobación y despertar al runtime", async () => {
    const res = await bridge.submitTask({ token: MOCK_TOKEN, goalId: "goal_001", title: "Preparar análisis interno" });
    expect(res.status).toBe("queued");
    expect(res.approvalToken).toBeUndefined();
    expect(db.prepare("SELECT status FROM task_graph WHERE id = ?").get(res.taskId).status).toBe("pending");
    expect(db.prepare("SELECT reason FROM wake_events WHERE consumed_at IS NULL ORDER BY id DESC LIMIT 1").get().reason)
      .toBe("JARVIS task submitted");
  });

  it("debe rechazar si el objetivo (goalId) no existe", async () => {
    await expect(
      bridge.submitTask({
        token: MOCK_TOKEN,
        goalId: "goal_no_existente",
        title: "Tarea General"
      })
    ).rejects.toThrow("JARVIS_GOAL_NOT_FOUND");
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
        evidence: "Se publica asset en /content/bundle.json con hash md5 da39a3ee5e6b4b0d3255bfef95601890",
        requiresHumanApproval: true
      }
    });

    expect(res.status).toBe("awaiting_approval");
    expect(res.approvalToken).toMatch(/^[a-f0-9]{64}$/);
    expect(res.taskId).toContain("task_");

    const taskInDb = db.prepare("SELECT * FROM task_graph WHERE id = ?").get(res.taskId);
    expect(taskInDb).toBeDefined();
    expect(taskInDb.status).toBe("awaiting_approval");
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
    ).rejects.toThrow("JARVIS_DUPLICATE_TASK");
  });

  it("debe permitir transicionar una tarea a pending mediante approveTask de forma transaccional", async () => {
    const res = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Tarea para Aprobar"
      metadata: { requiresHumanApproval: true },
    });

    const approveRes = bridge.approveTask(res.taskId, res.approvalToken!);
    expect(approveRes.status).toBe("accepted");

    const taskInDb = db.prepare("SELECT status FROM task_graph WHERE id = ?").get(res.taskId);
    expect(taskInDb.status).toBe("pending");

    const tokenInDb = db.prepare("SELECT consumed_at FROM jarvis_approval_tokens WHERE task_id = ?").get(res.taskId);
    expect(tokenInDb.consumed_at).not.toBeNull();
    expect(() => bridge.approveTask(res.taskId, res.approvalToken!))
      .toThrow("JARVIS_TASK_NOT_AWAITING_APPROVAL");
  });

  it("debe impedir que el token de una tarea apruebe otra tarea", async () => {
    const first = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Primera tarea"
      metadata: { requiresHumanApproval: true },
    });
    const second = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Segunda tarea"
      metadata: { requiresHumanApproval: true },
    });

    expect(() => bridge.approveTask(second.taskId, first.approvalToken!))
      .toThrow("JARVIS_APPROVAL_TOKEN_INVALID");
  });

  it("debe rechazar tokens de aprobación vencidos", async () => {
    const res = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Tarea con aprobación vencida"
      metadata: { requiresHumanApproval: true },
    });
    db.prepare("UPDATE jarvis_approval_tokens SET expires_at = 0 WHERE task_id = ?").run(res.taskId);

    expect(() => bridge.approveTask(res.taskId, res.approvalToken!))
      .toThrow("JARVIS_APPROVAL_TOKEN_EXPIRED");
  });
});
