/**
 * Runtime process for the local vertical slice (spawned and SIGKILLed by local-slice.mjs).
 * Real: AssistantGateway, TerryBridge, Orchestrator, LocalWorkerPool, task-graph, full SQLite schema,
 * recoverOrphanedTasks, outbound connector. Simulated: ONLY the model (blocks on a release file).
 */
import { existsSync } from "node:fs";
import { AssistantGateway } from "../../src/assistant/gateway.js";
import { TerryBridge } from "../../src/orchestration/terry-bridge.js";
import { Orchestrator } from "../../src/orchestration/orchestrator.js";
import { SimpleAgentTracker } from "../../src/orchestration/simple-tracker.js";
import { ColonyMessaging } from "../../src/orchestration/messaging.js";
import { createDatabase } from "../../src/state/database.js";
import { LocalWorkerPool } from "../../src/orchestration/local-worker.js";
import { startRuntimeLease } from "../../src/runtime/lease-bootstrap.js";
import { recoverOrphanedTasks } from "../../src/orchestration/task-graph.js";
import { startTerryWorkerConnector, remoteBridgeApprovalSeparationError } from "../../src/terry/worker-connector.js";

const env = process.env;
const emit = (tag: string, data: unknown) => console.log(`@@${tag} ${JSON.stringify(data)}`);
if (env.TERRACKIA_LOCAL_ONLY !== "true") throw new Error("TERRACKIA_LOCAL_ONLY=true is required");

const db = createDatabase(env.E2E_DB!);
const raw = db.raw;
raw.exec(`CREATE TABLE IF NOT EXISTS wake_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT DEFAULT '{}', consumed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
raw.prepare("INSERT OR IGNORE INTO goals (id, title, description, status, created_at) VALUES ('goal-e2e','E2E goal','vertical slice','active',datetime('now'))").run();

// Same bootstrap as src/index.ts: second live runtime => exit(1); lost lease => exit(1); DB-level fence installed.
const leaseGuard = startRuntimeLease(raw, {
  log: { error: (m) => emit("LEASE_ERROR", m) },
  exit: (code) => { emit("LEASE_EXIT", { code }); process.exit(code); },
  heartbeatMs: env.E2E_LEASE_HEARTBEAT_MS ? Number(env.E2E_LEASE_HEARTBEAT_MS) : undefined,
  lease: env.E2E_LEASE_STALE_MS ? { staleMs: Number(env.E2E_LEASE_STALE_MS) } : undefined,
});
if (!leaseGuard) process.exit(1);
emit("LEASE", { acquired: true, epoch: leaseGuard.handle.epoch });
emit("RECOVERED", recoverOrphanedTasks(raw));

const releaseFile = env.E2E_RELEASE_FILE!;
const model = {
  async chat(params: { signal?: AbortSignal; messages: any[] }) {
    while (!existsSync(releaseFile)) {
      if (params.signal?.aborted) throw new Error("aborted");
      await new Promise((r) => setTimeout(r, 100));
    }
    return { content: "SIMULATED_MODEL_RESULT: task finished" };
  },
};
const pool = new LocalWorkerPool({ db: raw, inference: model, conway: {} as any, workerId: "e2e", maxTurns: 3 });

// REAL Orchestrator, wired exactly like src/agent/loop.ts (spawnAgent -> LocalWorkerPool, isWorkerAlive).
const identity = { name: "e2e-parent", address: "0xE2E0000000000000000000000000000000000001", account: {}, creatorAddress: "0x0000000000000000000000000000000000000000", sandboxId: "", apiKey: "", createdAt: new Date().toISOString() } as any;
const transport = { deliver: async () => {}, getRecipients: () => [] };
const orchestrator = new Orchestrator({
  leaseFence: leaseGuard,
  requireApprovalForDerivedTasks: true,
  db: raw,
  agentTracker: new SimpleAgentTracker(db),
  funding: { fundChild: async () => ({ success: false }), recallCredits: async () => ({ success: false, amountCents: 0 }), getBalance: async () => 0 } as any,
  messaging: new ColonyMessaging(transport as any, db),
  inference: { chat: async () => { throw new Error("planner/classifier inference must not be needed when tasks already exist"); } } as any,
  identity,
  isWorkerAlive: (address: string) => address === identity.address || (address.startsWith("local://") && pool.hasWorker(address)),
  config: { spawnAgent: async (task: any) => pool.spawn(task) },
  isBrainUnavailable: () => pool.isBrainCoolingDown(), // E3.3, as in src/agent/loop.ts
});
let ticking = false;
setInterval(async () => {
  if (ticking) return; ticking = true;
  try { const r = await orchestrator.tick(); emit("TICK", { phase: r.phase, assigned: r.tasksAssigned, completed: r.tasksCompleted }); }
  catch (e) { emit("TICKERR", String(e)); }
  finally { ticking = false; }
}, 300).unref();

const gateway = new AssistantGateway({
  inference: { chat: async () => { throw new Error("no chat in slice"); } } as any,
  db,
  host: "127.0.0.1", port: 0,
  token: env.ASSISTANT_API_TOKEN, approvalToken: env.ASSISTANT_APPROVAL_TOKEN,
  terryBridge: new TerryBridge({ db: raw }),
});
const status = await gateway.start();
emit("GATEWAY", { port: status.port });

const err = remoteBridgeApprovalSeparationError(env);
if (err) throw new Error(err);
const connector = startTerryWorkerConnector(env, `http://127.0.0.1:${status.port}`);
emit("CONNECTOR", { started: Boolean(connector) });
emit("READY", { pid: process.pid });
setInterval(() => {}, 1 << 30);
