import type { Database } from "better-sqlite3";
import { acquireRuntimeLease, RuntimeLeaseGuard, type LeaseOptions } from "./lease.js";

export interface LeaseBootstrapDeps {
  log: { error(message: string): void };
  /** Injected so the exit paths are testable; production passes process.exit. */
  exit: (code: number) => void;
  heartbeatMs?: number;
  lease?: LeaseOptions;
}

/**
 * Boot-time lease handling shared by src/index.ts and the E2E runtime.
 * - Another live runtime owns the DB  -> log, exit(1), touch nothing (returns undefined).
 * - Acquired                          -> DB-level fence installed + heartbeat; if the lease is
 *   later taken over (frozen/stalled process), log and exit(1).
 */
export function startRuntimeLease(db: Database, deps: LeaseBootstrapDeps): RuntimeLeaseGuard | undefined {
  const lease = acquireRuntimeLease(db, deps.lease);
  if (!lease.acquired || !lease.handle) {
    deps.log.error(`Another live Agenmotor runtime (pid ${lease.holderPid}) holds this database. Stop it before starting a second runtime. Exiting without touching any task.`);
    deps.exit(1);
    return undefined;
  }
  const guard = new RuntimeLeaseGuard(db, lease.handle, () => {
    deps.log.error("Runtime lease lost (taken over while this process was paused or stalled). Exiting without executing further tasks.");
    deps.exit(1);
  });
  guard.start(deps.heartbeatMs);
  return guard;
}
