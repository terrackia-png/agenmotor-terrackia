import type { Database } from "better-sqlite3";

/**
 * Single-writer runtime lease stored in the shared SQLite `kv` table.
 * Boot-time orphan recovery must only re-queue work when NO other live runtime owns
 * the database; otherwise it would steal tasks a healthy process is still executing.
 * A lease is held when its pid is alive AND its heartbeat is fresh.
 */
const LEASE_KEY = "runtime.lease";
export const LEASE_STALE_MS = 30_000;
export const LEASE_HEARTBEAT_MS = 10_000;

export interface LeaseOptions { pid?: number; now?: number; staleMs?: number; isPidAlive?: (pid: number) => boolean }
export interface LeaseResult { acquired: boolean; holderPid?: number; reason?: string }

export function defaultIsPidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

function readLease(db: Database): { pid: number; heartbeatAt: number } | null {
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(LEASE_KEY) as { value: string } | undefined;
  if (!row) return null;
  try {
    const v = JSON.parse(row.value);
    return Number.isInteger(v.pid) && Number.isFinite(v.heartbeatAt) ? v : null;
  } catch { return null; }
}

function writeLease(db: Database, pid: number, now: number): void {
  db.prepare("INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, datetime('now'))")
    .run(LEASE_KEY, JSON.stringify({ pid, heartbeatAt: now }));
}

export function acquireRuntimeLease(db: Database, options: LeaseOptions = {}): LeaseResult {
  const pid = options.pid ?? process.pid;
  const now = options.now ?? Date.now();
  const staleMs = options.staleMs ?? LEASE_STALE_MS;
  const alive = options.isPidAlive ?? defaultIsPidAlive;
  return db.transaction((): LeaseResult => {
    const current = readLease(db);
    if (current && current.pid !== pid && alive(current.pid) && now - current.heartbeatAt <= staleMs) {
      return { acquired: false, holderPid: current.pid, reason: "another live runtime holds the lease" };
    }
    writeLease(db, pid, now);
    return { acquired: true };
  }).immediate();
}

export function refreshRuntimeLease(db: Database, options: LeaseOptions = {}): boolean {
  const pid = options.pid ?? process.pid;
  const current = readLease(db);
  if (current && current.pid !== pid) return false; // lost the lease; do not steal it back
  writeLease(db, pid, options.now ?? Date.now());
  return true;
}
