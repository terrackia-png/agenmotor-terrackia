import { randomUUID } from "node:crypto";
import type { Database } from "better-sqlite3";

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
