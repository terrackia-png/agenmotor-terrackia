/**
 * Tick Context
 *
 * Builds a shared context for each heartbeat tick.
 * E7: there is no credits or USDC balance any more (Conway retired). The balances are
 * fixed at 0 and the survival tier is fixed at "normal", so no task is skipped or
 * slowed down because of money.
 */

import type BetterSqlite3 from "better-sqlite3";
import type {
  HeartbeatConfig,
  TickContext,
} from "../types.js";

type DatabaseType = BetterSqlite3.Database;

let counter = 0;
function generateTickId(): string {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 8);
  counter++;
  return `${timestamp}-${random}-${counter.toString(36)}`;
}

/**
 * Build a TickContext for the current tick (no network access).
 */
export async function buildTickContext(
  db: DatabaseType,
  config: HeartbeatConfig,
): Promise<TickContext> {
  return {
    tickId: generateTickId(),
    startedAt: new Date(),
    creditBalance: 0,
    usdcBalance: 0,
    survivalTier: "normal",
    lowComputeMultiplier: config.lowComputeMultiplier ?? 4,
    config,
    db,
  };
}
