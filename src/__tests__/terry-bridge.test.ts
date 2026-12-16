import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Database from "better-sqlite3";
import { TerryBridge, classifyPreTaskRejection } from "../orchestration/terry-bridge.ts";
import { MIGRATION_V9 } from "../state/schema.ts";

describe("TerryBridge - Suite de Pruebas Unitarias e Integración", () => {
  let db: any;
  let bridge: TerryBridge;
  const MOCK_TOKEN = "test_secret_auth_2026_xyz";

  beforeEach(() => {
    db = new Database(":memory:");
    db.pragma("foreign_keys = ON");
    db.exec(MIGRATION_V9);

    db.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES (?, 'goal', 'desc', 'active', datetime('now'))").run("goal_001");

    delete process.env.JARVIS_SECURE_TOKEN;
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

    const tokenInDb = db.prepare("SELECT consumed_at FROM terry_approval_tokens WHERE task_id = ?").get(res.taskId);
    expect(tokenInDb.consumed_at).not.toBeNull();
    expect(() => bridge.approveTask(res.taskId, res.approvalToken!))
      .toThrow("TERRY_TASK_NOT_AWAITING_APPROVAL");
  });

  it("debe impedir que el token de una tarea apruebe otra tarea", async () => {
    const first = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Primera tarea"
    });
    const second = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Segunda tarea"
    });

    expect(() => bridge.approveTask(second.taskId, first.approvalToken!))
      .toThrow("TERRY_APPROVAL_TOKEN_INVALID");
  });

  it("debe rechazar tokens de aprobación vencidos", async () => {
    const res = await bridge.submitTask({
      token: MOCK_TOKEN,
      goalId: "goal_001",
      title: "Tarea con aprobación vencida"
    });
    db.prepare("UPDATE terry_approval_tokens SET expires_at = 0 WHERE task_id = ?").run(res.taskId);

    expect(() => bridge.approveTask(res.taskId, res.approvalToken!))
      .toThrow("TERRY_APPROVAL_TOKEN_EXPIRED");
  });
  it("accepts the previous environment token during migration", async () => {
    const previous = process.env.TERRY_SECURE_TOKEN;
    delete process.env.TERRY_SECURE_TOKEN;
    process.env.JARVIS_SECURE_TOKEN = MOCK_TOKEN;
    try {
      const compatibleBridge = new TerryBridge({ db });
      const result = await compatibleBridge.submitTask({
        token: MOCK_TOKEN, goalId: "goal_001", title: "Legacy environment token",
      });
      expect(result.status).toBe("awaiting_approval");
    } finally {
      if (previous === undefined) delete process.env.TERRY_SECURE_TOKEN;
      else process.env.TERRY_SECURE_TOKEN = previous;
      delete process.env.JARVIS_SECURE_TOKEN;
    }
  });

  it("migrates existing approval hashes and keeps their tokens usable", async () => {
    const legacyDb = new Database(":memory:");
    legacyDb.exec(MIGRATION_V9);
    legacyDb.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES (?, 'goal', 'desc', 'active', datetime('now'))").run("goal_legacy");
    legacyDb.exec(`
      CREATE TABLE jarvis_approval_tokens (
        task_id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER
      );
      INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at)
      VALUES ('task_legacy', 'goal_legacy', 'Legacy approval', 'Legacy approval', 'awaiting_approval', 'generalist', datetime('now'));
    `);
    const legacyToken = "a".repeat(64);
    const { createHash } = await import("node:crypto");
    legacyDb.prepare("INSERT INTO jarvis_approval_tokens (task_id, token_hash, expires_at, consumed_at) VALUES (?, ?, ?, NULL)")
      .run("task_legacy", createHash("sha256").update(legacyToken).digest("hex"), Date.now() + 60_000);
    const migratedBridge = new TerryBridge({ db: legacyDb });
    expect(legacyDb.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='jarvis_approval_tokens'").get()).toBeUndefined();
    expect(legacyDb.prepare("SELECT token_hash FROM terry_approval_tokens WHERE task_id='task_legacy'").get()).toBeDefined();
    expect(migratedBridge.approveTask("task_legacy", legacyToken).status).toBe("accepted");
    legacyDb.close();
  });

  it("does not resurrect a consumed token when both table names exist", () => {
    const dualDb = new Database(":memory:");
    dualDb.exec(MIGRATION_V9);
    dualDb.exec(`
      CREATE TABLE jarvis_approval_tokens (task_id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER);
      CREATE TABLE terry_approval_tokens (task_id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER);
      INSERT INTO jarvis_approval_tokens VALUES ('task_used', 'legacy-hash', 9000, 8000);
      INSERT INTO terry_approval_tokens VALUES ('task_used', 'terry-hash', 10000, NULL);
    `);
    new TerryBridge({ db: dualDb });
    const row = dualDb.prepare("SELECT token_hash, expires_at, consumed_at FROM terry_approval_tokens WHERE task_id='task_used'").get() as any;
    expect(row.token_hash).toBe("terry-hash");
    expect(row.expires_at).toBe(9000);
    expect(row.consumed_at).toBe(8000);
    dualDb.close();
  });

  it("reactiva una meta 'completed' al aprobar una tarea nueva, para que el orquestador la ejecute", async () => {
    db.prepare("UPDATE goals SET status = 'completed' WHERE id = 'goal_001'").run();
    const res = await bridge.submitTask({ token: MOCK_TOKEN, goalId: "goal_001", title: "Tarea tras completar la meta" });

    // Antes de la aprobación humana no se reactiva nada: la tarea no es ejecutable.
    expect(db.prepare("SELECT status FROM goals WHERE id = 'goal_001'").get().status).toBe("completed");

    bridge.approveTask(res.taskId, res.approvalToken!);
    expect(db.prepare("SELECT status FROM task_graph WHERE id = ?").get(res.taskId).status).toBe("pending");
    expect(db.prepare("SELECT status FROM goals WHERE id = 'goal_001'").get().status).toBe("active");
  });

  it.each(["paused", "failed"])("no reactiva una meta '%s' al aprobar una tarea", async (goalStatus) => {
    db.prepare("UPDATE goals SET status = ? WHERE id = 'goal_001'").run(goalStatus);
    const res = await bridge.submitTask({ token: MOCK_TOKEN, goalId: "goal_001", title: `Tarea en meta ${goalStatus}` });
    bridge.approveTask(res.taskId, res.approvalToken!);
    expect(db.prepare("SELECT status FROM goals WHERE id = 'goal_001'").get().status).toBe(goalStatus);
  });

  it("E6.1: rechazar una tarea devuelve el estado canónico cancelled, igual que en SQLite", async () => {
    const result = await bridge.submitTask({ token: MOCK_TOKEN, goalId: "goal_001", title: "Tarea a rechazar" });
    const rejected = bridge.rejectTask(result.taskId, result.approvalToken!);
    expect(rejected.status).toBe("cancelled");
    expect(db.prepare("SELECT status FROM task_graph WHERE id = ?").get(result.taskId).status).toBe("cancelled");
  });

  it.each([
    ["TERRY_NOT_CONFIGURED", "blocked"],
    ["TERRY_UNAUTHORIZED: Token de seguridad inválido", "blocked"],
    ["TERRY_SQLITE_ERROR: Fallo al guardar", "blocked"],
    ["algo inesperado", "blocked"],
    ["INVALID_TASK_REQUEST", "cancelled"],
    ["REQUEST_TOO_LARGE", "cancelled"],
    ["TERRY_GOAL_NOT_FOUND: El objetivo 'x' no existe", "cancelled"],
    ["TERRY_DUPLICATE_TASK: Ya existe", "cancelled"],
    ["TERRACKIA_SEMANTIC_REJECT: evidencia", "cancelled"],
  ])("E6.1: un rechazo previo a la tarea (%s) es %s, nunca rejected", (code, expected) => {
    expect(classifyPreTaskRejection(code)).toBe(expected);
  });
});
