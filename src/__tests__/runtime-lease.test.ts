import { describe, expect, it } from "vitest";
import { acquireRuntimeLease, refreshRuntimeLease, defaultIsPidAlive } from "../runtime/lease.js";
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
  it("is acquired when free, and re-acquired by the same pid", async () => {
    const raw = await db();
    expect(acquireRuntimeLease(raw, { pid: 100, now: 1000 }).acquired).toBe(true);
    expect(acquireRuntimeLease(raw, { pid: 100, now: 2000 }).acquired).toBe(true);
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
    acquireRuntimeLease(raw, { pid: 100, now: 1000 });
    expect(refreshRuntimeLease(raw, { pid: 100, now: 2000 })).toBe(true);
    acquireRuntimeLease(raw, { pid: 200, now: 3000, isPidAlive: () => false });
    expect(refreshRuntimeLease(raw, { pid: 100, now: 4000 })).toBe(false);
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
