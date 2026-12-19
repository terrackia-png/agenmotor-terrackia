/**
 * Heartbeat Tests
 *
 * Tests for heartbeat tasks, especially the social inbox checker.
 * Phase 1.1: Updated to pass TickContext + HeartbeatLegacyContext.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { BUILTIN_TASKS } from "../heartbeat/tasks.js";
import {
  MockConwayClient,
  createTestDb,
  createTestIdentity,
  createTestConfig,
} from "./mocks.js";
import type { AgenmotorDatabase, InboxMessage, TickContext, HeartbeatLegacyContext } from "../types.js";

function createMockTickContext(db: AgenmotorDatabase, overrides?: Partial<TickContext>): TickContext {
  return {
    tickId: "test-tick-1",
    startedAt: new Date(),
    creditBalance: 10_000,
    usdcBalance: 1.5,
    survivalTier: "normal",
    lowComputeMultiplier: 4,
    config: {
      entries: [],
      defaultIntervalMs: 60_000,
      lowComputeMultiplier: 4,
    },
    db: db.raw,
    ...overrides,
  };
}

describe("Heartbeat Tasks", () => {
  let db: AgenmotorDatabase;
  let conway: MockConwayClient;

  beforeEach(() => {
    db = createTestDb();
    conway = new MockConwayClient();
  });

  afterEach(() => {
    db.close();
  });

  // ─── heartbeat_ping ─────────────────────────────────────────

  describe("heartbeat_ping", () => {
    for (const tier of ["normal", "critical", "dead"] as const) {
      it(`E7: records a local ping without credits and never wakes for funding (tier ${tier})`, async () => {
        const tickCtx = createMockTickContext(db, { creditBalance: 0, survivalTier: tier });
        const taskCtx: HeartbeatLegacyContext = {
          identity: createTestIdentity(),
          config: createTestConfig(),
          db,
          conway,
        };

        const result = await BUILTIN_TASKS.heartbeat_ping(tickCtx, taskCtx);

        expect(result.shouldWake).toBe(false);
        const ping = JSON.parse(db.getKV("last_heartbeat_ping")!);
        expect(ping.creditsCents).toBeUndefined();
        expect(ping.tier).toBeUndefined();
        expect(db.getKV("last_distress")).toBeUndefined();
      });
    }
  });

  it("E7: the Conway-only heartbeat tasks are gone", () => {
    for (const name of ["check_credits", "check_usdc_balance", "refresh_models", "check_social_inbox",
                        "check_for_updates", "soul_reflection", "check_child_health", "prune_dead_children", "dead_agent_cleanup"]) {
      expect(BUILTIN_TASKS[name], name).toBeUndefined();
    }
  });

  describe("health_check", () => {
    it("returns shouldWake false when sandbox is healthy", async () => {
      const tickCtx = createMockTickContext(db);
      const taskCtx: HeartbeatLegacyContext = {
        identity: createTestIdentity(),
        config: createTestConfig(),
        db,
        conway,
      };

      const result = await BUILTIN_TASKS.health_check(tickCtx, taskCtx);

      expect(result.shouldWake).toBe(false);
      expect(db.getKV("last_health_check")).toBeDefined();
    });

    it("wakes when sandbox exec fails", async () => {
      conway.exec = async () => ({ stdout: "", stderr: "unhealthy", exitCode: 1 });

      const tickCtx = createMockTickContext(db);
      const taskCtx: HeartbeatLegacyContext = {
        identity: createTestIdentity(),
        config: createTestConfig(),
        db,
        conway,
      };

      const result = await BUILTIN_TASKS.health_check(tickCtx, taskCtx);

      expect(result.shouldWake).toBe(true);
      expect(result.message).toContain("Health check failed");
    });

    it("wakes when sandbox exec throws", async () => {
      conway.exec = async () => {
        throw new Error("sandbox unreachable");
      };

      const tickCtx = createMockTickContext(db);
      const taskCtx: HeartbeatLegacyContext = {
        identity: createTestIdentity(),
        config: createTestConfig(),
        db,
        conway,
      };

      const result = await BUILTIN_TASKS.health_check(tickCtx, taskCtx);

      expect(result.shouldWake).toBe(true);
      expect(result.message).toContain("sandbox unreachable");
    });
  });

  // ─── refresh_models ─────────────────────────────────────────

  // ─── Shared Tick Context ────────────────────────────────────

});
