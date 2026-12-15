/**
 * Stage 3 — multi-goal scheduling (AUTONOMY_MODE=autonomous wires scheduling: "multi").
 * The default ("single") keeps the legacy one-goal-at-a-time state machine.
 */
import type BetterSqlite3 from "better-sqlite3";
import { describe, expect, it, vi } from "vitest";
import { Orchestrator } from "../orchestration/orchestrator.js";
import { ColonyMessaging } from "../orchestration/messaging.js";
import { completeTask } from "../orchestration/task-graph.js";
import { createInMemoryDb } from "./orchestration/test-db.js";
import { DEFAULT_AUTONOMY_QUOTAS, setAutonomyPause, type AutonomyQuotas } from "../orchestration/autonomy-controls.js";

const IDENTITY = { name: "t", address: "0x1234", account: {}, creatorAddress: "0x0", sandboxId: "", apiKey: "", createdAt: "" } as any;

function makeOrchestrator(db: BetterSqlite3.Database, opts: {
  scheduling?: "single" | "multi";
  spawn?: (task: any) => any;
  hasWorkerCapacity?: () => boolean;
  leaseFence?: { assertHeld(): void };
  quotas?: AutonomyQuotas;
} = {}) {
  const automataDb = { raw: db, getIdentity: () => "0x1234", getChildren: () => [], getUnprocessedInboxMessages: () => [], markInboxMessageProcessed: () => {} } as any;
  const messaging = new ColonyMessaging({ deliver: vi.fn(), getRecipients: () => [] } as any, automataDb);
  let n = 0;
  const spawn = opts.spawn ?? vi.fn((task: any) => ({ address: `local://w-${++n}-${task.id}`, name: `w${n}`, sandboxId: `s${n}` }));
  const orc = new Orchestrator({
    db,
    agentTracker: { getIdle: () => [], getBestForTask: () => null, updateStatus: vi.fn(), register: vi.fn() } as any,
    funding: { fundChild: vi.fn(), recallCredits: vi.fn(), getBalance: vi.fn() } as any,
    messaging,
    inference: { chat: vi.fn(async () => { throw new Error("planner must not be needed: goals already have tasks"); }) } as any,
    identity: IDENTITY,
    isWorkerAlive: () => true,
    config: { spawnAgent: spawn },
    leaseFence: opts.leaseFence,
    scheduling: opts.scheduling,
    hasWorkerCapacity: opts.hasWorkerCapacity,
    ...(opts.quotas ? { autonomyControls: { quotas: opts.quotas } } : {}),
  });
  return { orc, spawn };
}

const goal = (db: BetterSqlite3.Database, id: string) =>
  db.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES (?, ?, 'd', 'active', datetime('now'))").run(id, id);
const task = (db: BetterSqlite3.Database, id: string, goalId: string, status = "pending", role = "generalist") =>
  db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at) VALUES (?, ?, ?, 'd', ?, ?, datetime('now'))").run(id, goalId, id, status, role);
const statusOf = (db: BetterSqlite3.Database, id: string) => (db.prepare("SELECT status FROM task_graph WHERE id = ?").get(id) as any).status;
const ticks = async (orc: Orchestrator, n: number) => { for (let i = 0; i < n; i++) await orc.tick(); };

describe("multi-goal scheduler", () => {
  it("single (default): a goal whose task never finishes holds every other goal back (legacy behaviour)", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); goal(db, "B"); task(db, "a1", "A"); task(db, "b1", "B");
    const { orc } = makeOrchestrator(db);
    await ticks(orc, 6);
    expect([statusOf(db, "a1"), statusOf(db, "b1")].sort()).toEqual(["assigned", "pending"]);
  });

  it("multi: two goals progress in the same ticks", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); goal(db, "B"); task(db, "a1", "A"); task(db, "b1", "B");
    const { orc, spawn } = makeOrchestrator(db, { scheduling: "multi" });
    await ticks(orc, 3);
    expect(statusOf(db, "a1")).toBe("assigned");
    expect(statusOf(db, "b1")).toBe("assigned");
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it("multi: a pending protected action does not stop another task of the same goal nor another goal", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); goal(db, "B");
    task(db, "act_1", "A", "awaiting_approval", "protected_action");
    task(db, "a2", "A");
    task(db, "b1", "B");
    const { orc } = makeOrchestrator(db, { scheduling: "multi" });
    await ticks(orc, 3);
    expect(statusOf(db, "act_1")).toBe("awaiting_approval");
    expect(statusOf(db, "a2")).toBe("assigned");
    expect(statusOf(db, "b1")).toBe("assigned");
  });

  it("multi: a goal that only waits for an approval is skipped while the other goal completes", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); goal(db, "B");
    task(db, "act_1", "A", "awaiting_approval", "protected_action");
    task(db, "b1", "B");
    const { orc } = makeOrchestrator(db, { scheduling: "multi" });
    await ticks(orc, 3);
    completeTask(db as any, "b1", { success: true, output: "ok", artifacts: [], costCents: 0, duration: 0 });
    await ticks(orc, 2);
    expect((db.prepare("SELECT status FROM goals WHERE id='B'").get() as any).status).toBe("completed");
    expect((db.prepare("SELECT status FROM goals WHERE id='A'").get() as any).status).toBe("active");
    expect(statusOf(db, "act_1")).toBe("awaiting_approval");
  });

  it("multi: the selector skips approval-only goals and forgets finished ones (persisted state)", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); goal(db, "B");
    task(db, "act_1", "A", "awaiting_approval", "protected_action");
    task(db, "b1", "B");
    const { orc } = makeOrchestrator(db, { scheduling: "multi" });
    await ticks(orc, 2);
    const stored = () => Object.keys(JSON.parse((db.prepare("SELECT value FROM kv WHERE key = 'orchestrator.goals'").get() as any).value));
    expect(stored()).toEqual(["B"]); // A only waits for a human: never scheduled
    completeTask(db as any, "b1", { success: true, output: "ok", artifacts: [], costCents: 0, duration: 0 });
    await ticks(orc, 3);
    expect(stored()).toEqual([]); // B finished: its state is dropped
  });

  it("multi: per-goal state is persisted under the fenced orchestrator.* kv and a new instance (restart) resumes both goals", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); goal(db, "B"); task(db, "a1", "A"); task(db, "b1", "B");
    const first = makeOrchestrator(db, { scheduling: "multi" });
    await ticks(first.orc, 3);
    const stored = JSON.parse((db.prepare("SELECT value FROM kv WHERE key = 'orchestrator.goals'").get() as any).value);
    expect(Object.keys(stored).sort()).toEqual(["A", "B"]);
    expect(stored.A.phase).toBe("executing");
    // Restart: the workers are gone; a fresh orchestrator recovers both goals' tasks and finishes them.
    db.prepare("UPDATE task_graph SET status = 'pending', assigned_to = NULL").run();
    const second = makeOrchestrator(db, { scheduling: "multi" });
    await ticks(second.orc, 2);
    expect(statusOf(db, "a1")).toBe("assigned");
    expect(statusOf(db, "b1")).toBe("assigned");
    for (const id of ["a1", "b1"]) completeTask(db as any, id, { success: true, output: "ok", artifacts: [], costCents: 0, duration: 0 });
    await ticks(second.orc, 2);
    expect((db.prepare("SELECT COUNT(*) AS n FROM goals WHERE status = 'completed'").get() as any).n).toBe(2);
  });

  it("multi: respects worker capacity (no task is failed for lack of a worker)", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); goal(db, "B"); task(db, "a1", "A"); task(db, "b1", "B");
    let running = 0;
    const spawn = vi.fn((t: any) => { running += 1; return { address: `local://w-${t.id}`, name: t.id, sandboxId: t.id }; });
    const { orc } = makeOrchestrator(db, { scheduling: "multi", spawn, hasWorkerCapacity: () => running < 1 });
    await ticks(orc, 4);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect([statusOf(db, "a1"), statusOf(db, "b1")].sort()).toEqual(["assigned", "pending"]);
    expect((db.prepare("SELECT COUNT(*) AS n FROM task_graph WHERE status = 'failed'").get() as any).n).toBe(0);
  });

  it("multi: a lease lost while serving one goal stops the tick before the next goal is touched", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); goal(db, "B"); task(db, "a1", "A"); task(db, "b1", "B");
    let held = true;
    const fence = { assertHeld: () => { if (!held) throw new Error("LEASE_LOST: taken over"); } };
    const spawn = vi.fn((t: any) => { held = false; return { address: `local://w-${t.id}`, name: t.id, sandboxId: t.id }; });
    const { orc } = makeOrchestrator(db, { scheduling: "multi", spawn, leaseFence: fence });
    await ticks(orc, 1); // classifying -> executing for both goals (no spawn yet)
    await expect(orc.tick()).rejects.toThrow(/LEASE_LOST/);
    expect(spawn).toHaveBeenCalledTimes(1);
    const rows = db.prepare("SELECT status, retry_count AS retries FROM task_graph ORDER BY id").all() as any[];
    // exactly one task got its worker before the takeover; the other goal was never touched
    expect(rows.map((r) => r.status).sort()).toEqual(["assigned", "pending"]);
    expect(rows.every((r) => r.retries === 0)).toBe(true);
  });

  it("multi: a lost lease stops the tick before any state is written", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); task(db, "a1", "A");
    let held = true;
    const { orc, spawn } = makeOrchestrator(db, { scheduling: "multi", leaseFence: { assertHeld: () => { if (!held) throw new Error("LEASE_LOST: taken over"); } } });
    await ticks(orc, 1);
    const before = (db.prepare("SELECT value FROM kv WHERE key = 'orchestrator.goals'").get() as any).value;
    held = false;
    await expect(orc.tick()).rejects.toThrow(/LEASE_LOST/);
    expect((db.prepare("SELECT value FROM kv WHERE key = 'orchestrator.goals'").get() as any).value).toBe(before);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("autonomy controls: a paused goal is not scheduled while the other goal keeps running; resume picks it up", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); goal(db, "B"); task(db, "a1", "A"); task(db, "b1", "B");
    setAutonomyPause(db as any, true, { goalId: "A", actor: "human" });
    const { orc } = makeOrchestrator(db, { scheduling: "multi", quotas: DEFAULT_AUTONOMY_QUOTAS });
    await ticks(orc, 3);
    expect(statusOf(db, "a1")).toBe("pending");
    expect(statusOf(db, "b1")).toBe("assigned");
    setAutonomyPause(db as any, false, { goalId: "A", actor: "human" });
    await ticks(orc, 2);
    expect(statusOf(db, "a1")).toBe("assigned");
  });

  it("autonomy controls: a paused goal is not even planned (no model call, goal not failed)", async () => {
    const db = createInMemoryDb();
    goal(db, "A");
    setAutonomyPause(db as any, true, { goalId: "A", actor: "human" });
    const { orc } = makeOrchestrator(db, { scheduling: "multi", quotas: DEFAULT_AUTONOMY_QUOTAS });
    await ticks(orc, 3);
    expect((db.prepare("SELECT status FROM goals WHERE id='A'").get() as any).status).toBe("active");
    const stored = db.prepare("SELECT value FROM kv WHERE key = 'orchestrator.goals'").get() as any;
    expect(Object.keys(JSON.parse(stored?.value ?? "{}"))).toEqual([]); // never advanced while paused
  });

  it("autonomy controls: global pause stops all scheduling", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); task(db, "a1", "A");
    setAutonomyPause(db as any, true, { actor: "human" });
    const { orc, spawn } = makeOrchestrator(db, { scheduling: "multi", quotas: DEFAULT_AUTONOMY_QUOTAS });
    await ticks(orc, 3);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("autonomy controls: the tasks-per-hour quota leaves extra tasks pending (not failed)", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); task(db, "a1", "A"); task(db, "a2", "A");
    const { orc, spawn } = makeOrchestrator(db, { scheduling: "multi", quotas: { ...DEFAULT_AUTONOMY_QUOTAS, maxTasksPerHour: 1 } });
    await ticks(orc, 1);
    db.prepare("UPDATE task_graph SET started_at = ? WHERE status = 'assigned'").run(new Date().toISOString());
    await ticks(orc, 3);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect([statusOf(db, "a1"), statusOf(db, "a2")].sort()).toEqual(["assigned", "pending"]);
  });

  it("autonomy controls: a task nested deeper than the delegation limit is failed without retry", async () => {
    const db = createInMemoryDb();
    goal(db, "A");
    task(db, "p0", "A", "completed");
    const ins = db.prepare("INSERT INTO task_graph (id, parent_id, goal_id, title, description, status, agent_role, created_at) VALUES (?, ?, 'A', ?, 'd', ?, 'generalist', datetime('now'))");
    ins.run("p1", "p0", "p1", "completed"); ins.run("p2", "p1", "p2", "completed"); ins.run("deep", "p2", "deep", "pending");
    const { orc, spawn } = makeOrchestrator(db, { scheduling: "multi", quotas: { ...DEFAULT_AUTONOMY_QUOTAS, maxDelegationDepth: 2 } });
    await ticks(orc, 2);
    expect(spawn).not.toHaveBeenCalled();
    expect(statusOf(db, "deep")).toBe("failed");
  });

  it("autonomy controls: goals beyond the goals-per-hour quota wait", async () => {
    const db = createInMemoryDb();
    goal(db, "A"); goal(db, "B"); task(db, "a1", "A"); task(db, "b1", "B");
    const { orc } = makeOrchestrator(db, { scheduling: "multi", quotas: { ...DEFAULT_AUTONOMY_QUOTAS, maxGoalsPerHour: 1 } });
    await ticks(orc, 3);
    expect([statusOf(db, "a1"), statusOf(db, "b1")].sort()).toEqual(["assigned", "pending"]);
  });
});
