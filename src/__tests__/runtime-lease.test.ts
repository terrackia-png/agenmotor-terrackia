import { describe, expect, it } from "vitest";
import { acquireRuntimeLease, refreshRuntimeLease, defaultIsPidAlive, RuntimeLeaseGuard, LeaseLostError, isRuntimeLeaseHeld } from "../runtime/lease.js";
import { recoverOrphanedTasks } from "../orchestration/task-graph.js";
import { TerryBridge } from "../orchestration/terry-bridge.js";

async function db() {
  const Database = (await import("better-sqlite3")).default;
  const { MIGRATION_V9 } = await import("../state/schema.js");
  const raw = new Database(":memory:");
  raw.exec(MIGRATION_V9);
  raw.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))");
  return raw;
}

describe("runtime lease (protects active jobs from boot recovery)", () => {
  // Deterministic: never ask the real OS whether pid 100 exists (it may on a CI runner). The lease
  // identifies a runtime by its owner; a call without owner gets a fresh random one (another runtime).
  it("is acquired when free, and re-acquired by the same runtime (same owner) even while its pid is alive", async () => {
    const raw = await db();
    expect(acquireRuntimeLease(raw, { pid: 100, owner: "A", now: 1000, isPidAlive: () => true }).acquired).toBe(true);
    expect(acquireRuntimeLease(raw, { pid: 100, owner: "A", now: 2000, isPidAlive: () => true }).acquired).toBe(true);
  });
  it("same pid but another owner (another runtime instance): refused while that pid is alive, taken over when dead", async () => {
    const raw = await db();
    acquireRuntimeLease(raw, { pid: 100, owner: "A", now: 1000, isPidAlive: () => true });
    expect(acquireRuntimeLease(raw, { pid: 100, owner: "B", now: 2000, isPidAlive: () => true })).toMatchObject({ acquired: false, holderPid: 100 });
    expect(acquireRuntimeLease(raw, { pid: 100, owner: "B", now: 2000, isPidAlive: () => false }).acquired).toBe(true);
  });
  it("is refused while another LIVE pid has a fresh heartbeat", async () => {
    const raw = await db();
    acquireRuntimeLease(raw, { pid: 100, now: 1000, isPidAlive: () => true });
    const r = acquireRuntimeLease(raw, { pid: 200, now: 5000, isPidAlive: () => true });
    expect(r).toMatchObject({ acquired: false, holderPid: 100 });
  });
  it("is taken over when the holder pid is dead (kill -9)", async () => {
    const raw = await db();
    acquireRuntimeLease(raw, { pid: 100, now: 1000 });
    expect(acquireRuntimeLease(raw, { pid: 200, now: 2000, isPidAlive: () => false }).acquired).toBe(true);
  });
  it("is taken over when the heartbeat is stale even if the pid looks alive (pid reuse / frozen process)", async () => {
    const raw = await db();
    acquireRuntimeLease(raw, { pid: 100, now: 1000 });
    expect(acquireRuntimeLease(raw, { pid: 200, now: 1000 + 31_000, isPidAlive: () => true }).acquired).toBe(true);
  });
  it("refresh keeps ownership and never steals a lease back", async () => {
    const raw = await db();
    const a = acquireRuntimeLease(raw, { pid: 100, now: 1000 }).handle!;
    expect(refreshRuntimeLease(raw, a, 2000)).toBe(true);
    acquireRuntimeLease(raw, { pid: 200, now: 3000, isPidAlive: () => false });
    expect(refreshRuntimeLease(raw, a, 4000)).toBe(false);
  });
  it("defaultIsPidAlive: own pid alive, impossible pid dead", () => {
    expect(defaultIsPidAlive(process.pid)).toBe(true);
    expect(defaultIsPidAlive(2 ** 22 + 12345)).toBe(false);
  });
  it("gating: a second runtime that cannot get the lease must not recover (active tasks stay active)", async () => {
    const raw = await db();
    process.env.TERRY_SECURE_TOKEN = "x".repeat(24);
    raw.prepare("INSERT INTO goals (id,title,description,status,created_at) VALUES ('g','g','d','active',datetime('now'))").run();
    const t = await new TerryBridge({ db: raw }).submitTask({ token: "x".repeat(24), goalId: "g", title: "live job" });
    raw.prepare("UPDATE task_graph SET status='running', assigned_to='local://w' WHERE id=?").run(t.taskId);
    acquireRuntimeLease(raw, { pid: 100, now: Date.now(), isPidAlive: () => true });
    const lease = acquireRuntimeLease(raw, { pid: 200, isPidAlive: () => true });
    const result = lease.acquired ? recoverOrphanedTasks(raw) : { retried: [], failed: [] };
    expect(result).toEqual({ retried: [], failed: [] });
    expect((raw.prepare("SELECT status FROM task_graph WHERE id=?").get(t.taskId) as any).status).toBe("running");
    delete process.env.TERRY_SECURE_TOKEN;
  });
});

describe("runtime lease fencing (paused runtime must not resume operating)", () => {
  it("epoch increases on every takeover; same owner keeps its epoch", async () => {
    const raw = await db();
    const a = acquireRuntimeLease(raw, { pid: 100, owner: "A", now: 1000 }).handle!;
    expect(acquireRuntimeLease(raw, { pid: 100, owner: "A", now: 2000 }).handle!.epoch).toBe(a.epoch);
    const b = acquireRuntimeLease(raw, { pid: 200, owner: "B", now: 40_000, isPidAlive: () => true }).handle!;
    expect(b.epoch).toBe(a.epoch + 1);
  });
  it("FROZEN runtime A (heartbeat stale, pid alive) is superseded by B; on resume A cannot refresh and assertHeld throws", async () => {
    const raw = await db();
    const a = acquireRuntimeLease(raw, { pid: 100, owner: "A", now: 1000 }).handle!;
    let lost = 0;
    const guardA = new RuntimeLeaseGuard(raw, a, () => { lost++; });
    expect(() => guardA.assertHeld()).not.toThrow();
    // A is SIGSTOPped > 30 s; B takes over although A's pid is still alive.
    const b = acquireRuntimeLease(raw, { pid: 200, owner: "B", now: 1000 + 31_000, isPidAlive: () => true });
    expect(b.acquired).toBe(true);
    // A resumes: the fence must stop it BEFORE any side effect, and the heartbeat must not steal back.
    expect(() => guardA.assertHeld()).toThrow(LeaseLostError);
    expect(guardA.beat(1000 + 32_000)).toBe(false);
    expect(lost).toBe(1);
    expect(isRuntimeLeaseHeld(raw, b.handle!)).toBe(true);
    expect(refreshRuntimeLease(raw, b.handle!, 1000 + 33_000)).toBe(true);
  });
  it("A paused but NOT superseded keeps its lease on resume (no false positive)", async () => {
    const raw = await db();
    const a = acquireRuntimeLease(raw, { pid: 100, owner: "A", now: 1000 }).handle!;
    const guardA = new RuntimeLeaseGuard(raw, a);
    expect(guardA.beat(1000 + 120_000)).toBe(true);
    expect(() => guardA.assertHeld()).not.toThrow();
  });
  it("legacy lease without owner/epoch is treated as a foreign holder", async () => {
    const raw = await db();
    raw.prepare("INSERT INTO kv (key,value) VALUES ('runtime.lease', ?)").run(JSON.stringify({ pid: 100, heartbeatAt: 1000 }));
    expect(acquireRuntimeLease(raw, { pid: 200, owner: "B", now: 2000, isPidAlive: () => true }).acquired).toBe(false);
  });
});

