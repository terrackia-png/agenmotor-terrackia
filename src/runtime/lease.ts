import { randomUUID } from "node:crypto";
import type { Database } from "better-sqlite3";
import { ensureToolApprovalSchema } from "../agent/tool-authorization.js";

/**
 * Single-writer runtime lease with FENCING, stored in the shared SQLite `kv` table.
 *
 * - Acquisition is exclusive: a lease held by another live owner with a fresh heartbeat is refused.
 * - Every successful takeover increments a monotonic `epoch`. A runtime that was frozen
 *   (SIGSTOP, VM suspend, long GC) and whose lease was taken over keeps a stale `epoch`;
 *   every refresh/assert compares owner AND epoch inside an IMMEDIATE transaction, so the
 *   stale runtime can never "win back" the lease nor keep operating after it resumes.
 * - `RuntimeLeaseGuard.assertHeld()` is the fence: call it right before any side effect
 *   (claiming/assigning/spawning a task) and it throws `LeaseLostError` when the lease is gone.
 */
const LEASE_KEY = "runtime.lease";
export const LEASE_STALE_MS = 30_000;
export const LEASE_HEARTBEAT_MS = 10_000;

export interface LeaseOptions { pid?: number; owner?: string; now?: number; staleMs?: number; isPidAlive?: (pid: number) => boolean }
export interface LeaseHandle { owner: string; epoch: number; pid: number }
export interface LeaseResult { acquired: boolean; holderPid?: number; reason?: string; handle?: LeaseHandle }

interface StoredLease { owner: string; pid: number; epoch: number; heartbeatAt: number }

export class LeaseLostError extends Error {
  constructor(message = "Runtime lease lost: another runtime owns this database; refusing to operate") {
    super(message);
    this.name = "LeaseLostError";
  }
}

export function defaultIsPidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

function readLease(db: Database): StoredLease | null {
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(LEASE_KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    const v = JSON.parse(row.value);
    if (!Number.isInteger(v.pid) || !Number.isFinite(v.heartbeatAt)) return null;
    return { owner: typeof v.owner === "string" ? v.owner : `legacy:${v.pid}`, pid: v.pid,
      epoch: Number.isInteger(v.epoch) ? v.epoch : 0, heartbeatAt: v.heartbeatAt };
  } catch { return null; }
}

function writeLease(db: Database, lease: StoredLease): void {
  db.prepare("INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, datetime('now'))")
    .run(LEASE_KEY, JSON.stringify(lease));
}

export function acquireRuntimeLease(db: Database, options: LeaseOptions = {}): LeaseResult {
  const pid = options.pid ?? process.pid;
  const owner = options.owner ?? `${pid}:${randomUUID()}`;
  const now = options.now ?? Date.now();
  const staleMs = options.staleMs ?? LEASE_STALE_MS;
  const alive = options.isPidAlive ?? defaultIsPidAlive;
  return db.transaction((): LeaseResult => {
    const current = readLease(db);
    if (current && current.owner !== owner && alive(current.pid) && now - current.heartbeatAt <= staleMs) {
      return { acquired: false, holderPid: current.pid, reason: "another live runtime holds the lease" };
    }
    const epoch = current && current.owner === owner ? current.epoch : (current?.epoch ?? 0) + 1;
    writeLease(db, { owner, pid, epoch, heartbeatAt: now });
    return { acquired: true, handle: { owner, epoch, pid } };
  }).immediate();
}

/** True only while the stored lease still has OUR owner and epoch. Never steals the lease back. */
export function refreshRuntimeLease(db: Database, handle: LeaseHandle, now: number = Date.now()): boolean {
  return db.transaction((): boolean => {
    const current = readLease(db);
    if (!current || current.owner !== handle.owner || current.epoch !== handle.epoch) return false;
    writeLease(db, { ...current, heartbeatAt: now });
    return true;
  }).immediate();
}

export function isRuntimeLeaseHeld(db: Database, handle: LeaseHandle): boolean {
  const current = readLease(db);
  return !!current && current.owner === handle.owner && current.epoch === handle.epoch;
}

export interface LeaseFence { assertHeld(): void }

/** True for our own error and for the SQLite abort raised by the DB-level fence trigger. */
export function isLeaseLostError(error: unknown): boolean {
  return error instanceof LeaseLostError || (error instanceof Error && /LEASE_LOST/.test(error.message));
}

const FENCED_TABLE_TRIGGERS: Array<{ table: string; ops: Array<"INSERT" | "UPDATE" | "DELETE">; when?: string }> = [
  { table: "task_graph", ops: ["INSERT", "UPDATE", "DELETE"] },
  { table: "goals", ops: ["INSERT", "UPDATE", "DELETE"] },
  // Orchestrator state only; the lease row itself must stay writable for heartbeats/takeover.
  { table: "kv", ops: ["INSERT", "UPDATE"], when: "NEW.key LIKE 'orchestrator.%'" },
  // A superseded runtime must not consume or grant approvals (it could otherwise run an approved side effect).
  { table: "tool_action_approvals", ops: ["INSERT", "UPDATE"] },
  { table: "terry_approval_tokens", ops: ["INSERT", "UPDATE"] },
  // Protected-action nodes (autonomous mode): a superseded runtime must not queue, claim or settle them.
  { table: "protected_actions", ops: ["INSERT", "UPDATE"] },
];

/**
 * DB-LEVEL FENCING. Closes the window between assertHeld() and the write that follows it:
 * a per-connection TEMP trigger makes every write to task_graph / goals / orchestrator kv
 * abort with LEASE_LOST unless the stored lease still names THIS connection's owner and epoch.
 * The check runs inside the same statement/transaction as the write, and SQLite serialises
 * writers, so a takeover can never interleave between "check" and "write".
 * TEMP objects are per-connection: other runtimes' connections are unaffected.
 */
export function installDbFence(db: Database, handle: LeaseHandle): void {
  // Triggers can only attach to existing tables: make sure the approval tables exist (idempotent, same DDL as their owners).
  ensureToolApprovalSchema(db as never);
  db.exec("CREATE TABLE IF NOT EXISTS terry_approval_tokens (task_id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER)");
  db.exec("CREATE TEMP TABLE IF NOT EXISTS fence_identity (owner TEXT NOT NULL, epoch INTEGER NOT NULL)");
  db.exec("DELETE FROM temp.fence_identity");
  db.prepare("INSERT INTO temp.fence_identity (owner, epoch) VALUES (?, ?)").run(handle.owner, handle.epoch);
  const held = `EXISTS (SELECT 1 FROM main.kv k, temp.fence_identity f WHERE k.key = '${LEASE_KEY}' ` +
    `AND json_extract(k.value, '$.owner') = f.owner AND json_extract(k.value, '$.epoch') = f.epoch)`;
  for (const { table, ops, when } of FENCED_TABLE_TRIGGERS) {
    for (const op of ops) {
      const name = `fence_${table}_${op.toLowerCase()}`;
      const guard = when && op !== "DELETE" ? `${when} AND ` : "";
      db.exec(`DROP TRIGGER IF EXISTS temp.${name}`);
      db.exec(`CREATE TEMP TRIGGER ${name} BEFORE ${op} ON main.${table} FOR EACH ROW
        WHEN ${guard}NOT ${held}
        BEGIN SELECT RAISE(ABORT, 'LEASE_LOST: runtime lease taken over; write refused'); END`);
    }
  }
}

export class RuntimeLeaseGuard implements LeaseFence {
  private lost = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  constructor(
    private readonly db: Database,
    readonly handle: LeaseHandle,
    private readonly onLost?: (error: LeaseLostError) => void,
  ) {}

  /** Fence: reads the DB every time, so it also catches a takeover that happened while we were frozen. */
  assertHeld(): void {
    if (this.lost || !isRuntimeLeaseHeld(this.db, this.handle)) {
      this.markLost();
      throw new LeaseLostError();
    }
  }

  /** Heartbeat tick (also exported for tests). Returns false once the lease is lost. */
  beat(now: number = Date.now()): boolean {
    if (this.lost) return false;
    if (!refreshRuntimeLease(this.db, this.handle, now)) { this.markLost(); return false; }
    return true;
  }

  start(intervalMs: number = LEASE_HEARTBEAT_MS): void {
    if (this.timer) return;
    installDbFence(this.db, this.handle);
    this.timer = setInterval(() => { this.beat(); }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  private markLost(): void {
    if (this.lost) return;
    this.lost = true;
    this.stop();
    this.onLost?.(new LeaseLostError());
  }
}
