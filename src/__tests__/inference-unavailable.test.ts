/**
 * E3.3: when TERRY's brain is unavailable the task waits in the queue (no retry consumed), the pool
 * pauses 30 s, and after 10 consecutive waits the task is parked in 'waiting_brain' with an audit
 * note. A configuration error (wrong model id, HTTP 400/401/404, BrainConfigError) is NOT a wait:
 * it follows the normal failure path.
 */
import type BetterSqlite3 from "better-sqlite3";
import OpenAI from "openai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InferenceUnavailableError, inferenceUnavailableReason } from "../inference/availability.js";
import { BrainConfigError } from "../inference/brain-config.js";
import { BRAIN_COOLDOWN_MS, LocalWorkerPool } from "../orchestration/local-worker.js";
import { MAX_BRAIN_WAITS, requeueForUnavailableBrain, resumeTasksWaitingForBrain } from "../orchestration/task-graph.js";
import { Orchestrator } from "../orchestration/orchestrator.js";
import { ColonyMessaging } from "../orchestration/messaging.js";
import { MIGRATION_V4 } from "../state/schema.js";
import { createInMemoryDb as createBaseDb } from "./orchestration/test-db.js";

/** Task-graph test DB plus wake_events (MIGRATION_V4), which the worker writes on every state change. */
function createInMemoryDb(): BetterSqlite3.Database {
  const db = createBaseDb();
  db.exec(MIGRATION_V4);
  return db;
}

const loadingModel503 = () =>
  OpenAI.APIError.generate(503, { error: { code: 503, message: "Loading model", type: "unavailable_error" } }, undefined, new Headers());
const refused = () => {
  const cause = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8080"), { code: "ECONNREFUSED" });
  return new OpenAI.APIConnectionError({ cause });
};

describe("inferenceUnavailableReason: only the listed unavailability errors", () => {
  it.each([
    ["openai connection error (server not started)", refused(), "connection refused"],
    ["raw ECONNREFUSED", Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }), "connection refused (ECONNREFUSED)"],
    ["openai request timeout", new OpenAI.APIConnectionTimeoutError(), "timeout"],
    ["undici connect timeout", Object.assign(new Error("Connect Timeout Error"), { code: "UND_ERR_CONNECT_TIMEOUT" }), "timeout (UND_ERR_CONNECT_TIMEOUT)"],
    ["fetch failed", new TypeError("fetch failed"), "fetch failed"],
    ["no provider (client)", new Error("No providers available for tier 'fast'"), "no provider available"],
    ["no provider (registry)", new Error("No provider/model available for tier 'fast'"), "no provider available"],
    ["llama-server loading 503", loadingModel503(), "HTTP 503 loading model"],
    ["loading 503 after retries, as cause", new Error("All providers failed for tier 'fast'. Failed providers: local", { cause: loadingModel503() }), "HTTP 503 loading model"],
  ])("%s", (_label, error, reason) => {
    expect(inferenceUnavailableReason(error)).toBe(reason);
  });

  it.each([
    ["wrong model id (404)", OpenAI.APIError.generate(404, { error: { message: "model 'x' not found" } }, undefined, new Headers())],
    ["bad request (400)", OpenAI.APIError.generate(400, { error: { message: "invalid tools" } }, undefined, new Headers())],
    ["bad API key (401)", OpenAI.APIError.generate(401, { error: { message: "Invalid API Key" } }, undefined, new Headers())],
    ["a 503 that is not model loading", OpenAI.APIError.generate(503, { error: { message: "busy" } }, undefined, new Headers())],
    ["a 500", OpenAI.APIError.generate(500, { error: { message: "crash" } }, undefined, new Headers())],
    ["BrainConfigError", new BrainConfigError("TERRY_BRAIN_MODEL is not set.")],
    ["All providers failed without an unavailable cause", new Error("All providers failed for tier 'fast'. Failed providers: local")],
    ["generic error", new Error("model output could not be parsed")],
  ])("%s is not unavailability", (_label, error) => {
    expect(inferenceUnavailableReason(error)).toBeNull();
  });
});

function setup(chat: () => Promise<unknown>, opts: { brainCooldownMs?: number } = {}) {
  const db = createInMemoryDb();
  db.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES ('g', 'g', 'd', 'active', datetime('now'))").run();
  db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at) VALUES ('t1', 'g', 't', 'd', 'assigned', 'generalist', datetime('now'))").run();
  const inference = { chat: vi.fn(chat) };
  const pool = new LocalWorkerPool({
    db, inference: inference as any, conway: {} as any, workerId: "w", autonomyMode: "supervised",
    brainCooldownMs: opts.brainCooldownMs ?? 0,
  });
  return { db, pool, inference };
}
const row = (db: BetterSqlite3.Database, id = "t1") =>
  db.prepare("SELECT status, retry_count AS retryCount, result FROM task_graph WHERE id = ?").get(id) as { status: string; retryCount: number; result: string | null };
const task = { id: "t1", title: "t", description: "d", goalId: "g", agentRole: "generalist", dependencies: [], metadata: { timeoutMs: 30_000 } } as any;
async function runOnce(db: BetterSqlite3.Database, pool: LocalWorkerPool) {
  db.prepare("UPDATE task_graph SET status = 'assigned' WHERE id = 't1'").run(); // what the orchestrator does
  pool.spawn(task);
  await pool.waitForIdle();
}
/** Audit rows for t1; the audit table only exists once something was written to it. */
const auditRows = (db: BetterSqlite3.Database) =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'autonomy_audit'").get()
    ? db.prepare("SELECT decision, outcome FROM autonomy_audit WHERE task_id = 't1' ORDER BY seq").all() as Array<{ decision: string; outcome: string }>
    : [];

describe("LocalWorkerPool with an unavailable brain", () => {
  afterEach(() => vi.useRealTimers());

  it("a refused connection sends the task back to pending without consuming a retry", async () => {
    const { db, pool } = setup(async () => { throw refused(); });
    await runOnce(db, pool);
    const r = row(db);
    expect(r.status).toBe("pending");
    expect(r.retryCount).toBe(0);
    expect(JSON.parse(r.result!)).toMatchObject({ output: "inference_unavailable: connection refused", brainWaits: 1 });
    expect(auditRows(db)).toEqual([{ decision: "requeued", outcome: expect.stringMatching(/^inference_unavailable: connection refused; wait 1\/10/) }]);
  });

  it(`cap: after ${MAX_BRAIN_WAITS} consecutive waits the task is parked in waiting_brain with an audit note`, async () => {
    const { db, pool } = setup(async () => { throw loadingModel503(); });
    for (let i = 1; i < MAX_BRAIN_WAITS; i++) {
      await runOnce(db, pool);
      expect(row(db).status).toBe("pending");
    }
    await runOnce(db, pool);
    const r = row(db);
    expect(r.status).toBe("waiting_brain");
    expect(r.retryCount).toBe(0); // no retry was ever consumed
    expect(JSON.parse(r.result!).brainWaits).toBe(MAX_BRAIN_WAITS);
    const audit = auditRows(db);
    expect(audit).toHaveLength(MAX_BRAIN_WAITS);
    expect(audit.at(-1)).toEqual({ decision: "waiting_brain", outcome: expect.stringMatching(/esperando cerebro after 10 waits \(max 10\)/) });
    // Parked, not failed: the goal stays active and the orchestrator does not pick it up.
    expect((db.prepare("SELECT status FROM goals WHERE id = 'g'").get() as any).status).toBe("active");
  });

  it("when the brain answers again, parked tasks go back to pending with the wait count reset", async () => {
    const { db, pool } = setup(async () => ({ content: "listo", toolCalls: [], usage: {}, metadata: {} }));
    db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, result, created_at) VALUES ('t2', 'g', 't2', 'd', 'waiting_brain', 'generalist', '{\"brainWaits\":10}', datetime('now'))").run();
    await runOnce(db, pool);
    expect(row(db).status).toBe("completed");
    expect(row(db, "t2")).toMatchObject({ status: "pending", result: null });
  });

  it("a configuration error (wrong model id, 404) is NOT a wait: normal failure path, retry consumed, no pause", async () => {
    const { db, pool } = setup(async () => {
      throw OpenAI.APIError.generate(404, { error: { message: "model 'terry-brain' not found" } }, undefined, new Headers());
    }, { brainCooldownMs: BRAIN_COOLDOWN_MS });
    await runOnce(db, pool);
    const r = row(db);
    expect(r.retryCount).toBe(1);
    expect(JSON.parse(r.result!).output).toMatch(/^Inference failed: 404/);
    expect(JSON.parse(r.result!)).not.toHaveProperty("brainWaits");
    expect(pool.isBrainCoolingDown()).toBe(false);
    expect(auditRows(db)).toEqual([]);
  });

  it("a BrainConfigError never parks the task: retries run out and it ends failed", async () => {
    const { db, pool } = setup(async () => { throw new BrainConfigError("TERRY_BRAIN_MODEL is not set."); });
    for (let i = 0; i < 4; i++) {
      if (row(db).status !== "pending" && i > 0) break;
      await runOnce(db, pool);
    }
    expect(row(db).status).toBe("failed");
    expect(row(db).status).not.toBe("waiting_brain");
  });

  it("pauses new workers for 30 s after an unavailable brain, then accepts them again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { db, pool } = setup(async () => { throw new TypeError("fetch failed"); }, { brainCooldownMs: BRAIN_COOLDOWN_MS });
    await runOnce(db, pool);
    expect(BRAIN_COOLDOWN_MS).toBe(30_000);
    expect(pool.isBrainCoolingDown()).toBe(true);
    expect(pool.hasCapacity()).toBe(false);
    db.prepare("UPDATE task_graph SET status = 'assigned' WHERE id = 't1'").run();
    expect(() => pool.spawn(task)).toThrow(/brain unavailable/i);
    vi.advanceTimersByTime(30_001);
    expect(pool.isBrainCoolingDown()).toBe(false);
    expect(pool.hasCapacity()).toBe(true);
  });
});

describe("requeueForUnavailableBrain / resumeTasksWaitingForBrain", () => {
  it("does nothing for a task the worker no longer holds", () => {
    const db = createInMemoryDb();
    db.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES ('g', 'g', 'd', 'active', datetime('now'))").run();
    db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, created_at) VALUES ('c', 'g', 'c', 'd', 'cancelled', datetime('now'))").run();
    expect(requeueForUnavailableBrain(db, "c", "timeout")).toBeNull();
    expect(resumeTasksWaitingForBrain(db)).toEqual([]);
  });
});

function makeOrchestrator(db: BetterSqlite3.Database, spawn: (task: any) => any, isBrainUnavailable?: () => boolean) {
  const automataDb = { raw: db, getIdentity: () => "0x1234", getChildren: () => [], getUnprocessedInboxMessages: () => [], markInboxMessageProcessed: () => {} } as any;
  return new Orchestrator({
    db,
    agentTracker: { getIdle: () => [], getBestForTask: () => null, updateStatus: vi.fn(), register: vi.fn() } as any,
    funding: { fundChild: vi.fn(), recallCredits: vi.fn(), getBalance: vi.fn() } as any,
    messaging: new ColonyMessaging({ deliver: vi.fn(), getRecipients: () => [] } as any, automataDb),
    inference: { chat: vi.fn(async () => { throw new Error("planner not needed"); }) } as any,
    identity: { name: "t", address: "0x1234" } as any,
    isWorkerAlive: () => true,
    config: { spawnAgent: spawn },
    ...(isBrainUnavailable ? { isBrainUnavailable } : {}),
  });
}

describe("Orchestrator while the brain is unavailable", () => {
  it("a spawn refused because the brain is unavailable leaves the task pending, even without isBrainUnavailable wired", async () => {
    const db = createInMemoryDb();
    db.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES ('g', 'g', 'd', 'active', datetime('now'))").run();
    db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at) VALUES ('t1', 'g', 't', 'd', 'pending', 'generalist', datetime('now'))").run();
    const spawn = vi.fn(() => { throw new InferenceUnavailableError("TERRY brain unavailable: waiting before starting new workers."); });
    const orc = makeOrchestrator(db, spawn);
    for (let i = 0; i < 4; i++) await orc.tick();
    expect(spawn).toHaveBeenCalled();
    expect(row(db)).toMatchObject({ status: "pending", retryCount: 0 });
  });

  it("leaves ready tasks pending: no spawn and no self-assignment fallback", async () => {
    const db = createInMemoryDb();
    db.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES ('g', 'g', 'd', 'active', datetime('now'))").run();
    db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at) VALUES ('t1', 'g', 't', 'd', 'pending', 'generalist', datetime('now'))").run();
    const spawn = vi.fn(() => null);
    let unavailable = true;
    const orc = makeOrchestrator(db, spawn, () => unavailable);
    for (let i = 0; i < 4; i++) await orc.tick();
    expect(row(db).status).toBe("pending");
    expect(spawn).not.toHaveBeenCalled();
    unavailable = false;
    for (let i = 0; i < 4; i++) await orc.tick();
    expect(row(db).status).not.toBe("pending"); // assigned once the brain is back
  });
});
