import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { acquireRuntimeLease, installDbFence, isLeaseLostError, RuntimeLeaseGuard } from "../runtime/lease.js";
import { startRuntimeLease } from "../runtime/lease-bootstrap.js";
import { MIGRATION_V9 } from "../state/schema.js";

let dir: string, file: string;
const open = () => { const d = new Database(file); d.pragma("journal_mode = WAL"); d.pragma("busy_timeout = 2000"); return d; };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "lease-fence-")); file = join(dir, "db.sqlite");
  const d = open(); d.exec(MIGRATION_V9);
  d.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))");
  d.prepare("INSERT INTO goals (id,title,description,status,created_at) VALUES ('g','g','d','active',datetime('now'))").run();
  d.prepare("INSERT INTO task_graph (id,goal_id,title,description,status,agent_role,created_at) VALUES ('t','g','t','d','pending','generalist',datetime('now'))").run();
  d.close();
});
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });
const status = (d: Database.Database) => (d.prepare("SELECT status FROM task_graph WHERE id='t'").get() as any).status;

describe("DB-level lease fence (closes the assertHeld -> write window)", () => {
  it("a superseded runtime's writes are ABORTED by SQLite even if it never calls assertHeld()", () => {
    const a = open(), b = open();
    const ha = acquireRuntimeLease(a, { pid: 1, owner: "A", now: 1000 }).handle!;
    installDbFence(a, ha);
    a.prepare("UPDATE task_graph SET status='assigned' WHERE id='t'").run();      // A holds the lease: allowed
    const hb = acquireRuntimeLease(b, { pid: 2, owner: "B", now: 1000 + 31_000, isPidAlive: () => true }).handle!;
    installDbFence(b, hb);
    // A was frozen between its check and these writes; it resumes with a stale epoch:
    for (const sql of [
      "UPDATE task_graph SET status='completed' WHERE id='t'",
      "INSERT INTO task_graph (id,goal_id,title,description,status,agent_role,created_at) VALUES ('x','g','t','d','pending','generalist',datetime('now'))",
      "DELETE FROM task_graph WHERE id='t'",
      "UPDATE goals SET status='failed' WHERE id='g'",
      "INSERT OR REPLACE INTO kv (key,value) VALUES ('orchestrator.state','{}')",
    ]) {
      try { a.prepare(sql).run(); throw new Error("write was not refused: " + sql); }
      catch (e) { expect(isLeaseLostError(e)).toBe(true); }
    }
    expect(status(b)).toBe("assigned");
    expect((b.prepare("SELECT status FROM goals WHERE id='g'").get() as any).status).toBe("active");
    b.prepare("UPDATE task_graph SET status='running' WHERE id='t'").run();       // the new owner is unaffected
    expect(status(b)).toBe("running");
    a.close(); b.close();
  });
  it("a superseded runtime cannot consume/grant tool approvals or one-use TERRY tokens", () => {
    const a = open(), b = open();
    const ha = acquireRuntimeLease(a, { pid: 1, owner: "A", now: 1000 }).handle!;
    installDbFence(a, ha);
    a.prepare("INSERT INTO tool_action_approvals (id,tool_name,task_id,actor,args_hash,args_json,status,created_at,expires_at,approved_at) VALUES ('ap','write_file','t','w','h','{}','approved',1,9e15,1)").run();
    acquireRuntimeLease(b, { pid: 2, owner: "B", now: 99_000, isPidAlive: () => true });
    expect(() => a.prepare("UPDATE tool_action_approvals SET status='consumed' WHERE id='ap'").run()).toThrow(/LEASE_LOST/);
    expect(() => a.prepare("INSERT INTO terry_approval_tokens (task_id,token_hash,expires_at) VALUES ('t','x',1)").run()).toThrow(/LEASE_LOST/);
    expect((b.prepare("SELECT status FROM tool_action_approvals WHERE id='ap'").get() as any).status).toBe("approved");
    a.close(); b.close();
  });
  it("the stale runtime cannot refresh the lease row, and unrelated kv keys are not fenced", () => {
    const a = open(), b = open();
    const ha = acquireRuntimeLease(a, { pid: 1, owner: "A", now: 1000 }).handle!;
    installDbFence(a, ha);
    const guardA = new RuntimeLeaseGuard(a, ha);
    acquireRuntimeLease(b, { pid: 2, owner: "B", now: 40_000, isPidAlive: () => true });
    expect(guardA.beat(41_000)).toBe(false);
    a.prepare("INSERT OR REPLACE INTO kv (key,value) VALUES ('some.cache','1')").run(); // not a fenced key
    a.close(); b.close();
  });
  it("the fence is per connection: a second connection without the trigger is not blocked (other runtimes/tools are not affected)", () => {
    const a = open(), plain = open();
    installDbFence(a, acquireRuntimeLease(a, { pid: 1, owner: "A", now: 1000 }).handle!);
    acquireRuntimeLease(plain, { pid: 2, owner: "B", now: 99_000, isPidAlive: () => true });
    plain.prepare("UPDATE task_graph SET status='cancelled' WHERE id='t'").run();
    expect(status(plain)).toBe("cancelled");
    a.close(); plain.close();
  });
  it("a takeover cannot interleave inside A's own transaction: A's multi-statement transaction is all-or-nothing", () => {
    const a = open(), b = open();
    const ha = acquireRuntimeLease(a, { pid: 1, owner: "A", now: 1000 }).handle!;
    installDbFence(a, ha);
    // B cannot acquire while A holds an IMMEDIATE write transaction; once A commits, B's takeover makes A's next tx abort whole.
    a.exec("BEGIN IMMEDIATE");
    a.prepare("UPDATE task_graph SET status='assigned' WHERE id='t'").run();
    expect(() => b.transaction(() => acquireRuntimeLease(b, { pid: 2, owner: "B", now: 99_000, isPidAlive: () => true })).immediate()).toThrow(/locked|busy/i);
    a.exec("COMMIT");
    acquireRuntimeLease(b, { pid: 2, owner: "B", now: 99_000, isPidAlive: () => true });
    const tx = a.transaction(() => {
      a.prepare("UPDATE task_graph SET status='running' WHERE id='t'").run();
      a.prepare("UPDATE goals SET status='failed' WHERE id='g'").run();
    });
    expect(() => tx()).toThrow(/LEASE_LOST/);
    expect(status(b)).toBe("assigned");
    a.close(); b.close();
  });
});

describe("lease bootstrap exit paths (shared by src/index.ts and the E2E runtime)", () => {
  const log = () => ({ error: vi.fn() });
  it("second live runtime: logs, exit(1), returns nothing, and does not overwrite the holder's lease", () => {
    const d1 = open(), d2 = open();
    const exit1 = vi.fn(), exit2 = vi.fn(), l2 = log();
    const g1 = startRuntimeLease(d1, { log: log(), exit: exit1, lease: { pid: 10, isPidAlive: () => true } });
    expect(g1).toBeDefined();
    const g2 = startRuntimeLease(d2, { log: l2, exit: exit2, lease: { pid: 20, isPidAlive: () => true } });
    expect(g2).toBeUndefined();
    expect(exit2).toHaveBeenCalledWith(1);
    expect(l2.error.mock.calls[0][0]).toMatch(/Another live Agenmotor runtime \(pid 10\)/);
    expect(exit1).not.toHaveBeenCalled();
    expect(() => g1!.assertHeld()).not.toThrow();
    g1!.stop(); d1.close(); d2.close();
  });
  it("lease lost while running: heartbeat detects it, logs, exit(1) exactly once, assertHeld throws", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const a = open(), b = open();
    const exit = vi.fn(), l = log();
    const g = startRuntimeLease(a, { log: l, exit, heartbeatMs: 100, lease: { pid: 1, now: 1000 } })!;
    acquireRuntimeLease(b, { pid: 2, owner: "B", now: Date.now() + 60_000, isPidAlive: () => true }); // takeover while A is "frozen"
    vi.advanceTimersByTime(350);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(l.error.mock.calls.at(-1)![0]).toMatch(/Runtime lease lost/);
    expect(() => g.assertHeld()).toThrow(/lease lost/i);
    a.close(); b.close();
  });
  it("healthy runtime: heartbeats keep the lease and never call exit", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const a = open(); const exit = vi.fn();
    const g = startRuntimeLease(a, { log: log(), exit, heartbeatMs: 100 })!;
    vi.advanceTimersByTime(1000);
    expect(exit).not.toHaveBeenCalled();
    expect(() => g.assertHeld()).not.toThrow();
    g.stop(); a.close();
  });
});
