/**
 * Runtime process for the REAL-QWEN local vertical slice (spawned by qwen-slice.mjs).
 * Identical wiring to slice-runtime.ts (AssistantGateway, TerryBridge, Orchestrator, LocalWorkerPool,
 * task-graph, full SQLite schema, runtime lease, recoverOrphanedTasks, outbound connector), except
 * the worker model: here it is the project's own ProviderRegistry in Qwen local-only mode
 * (llama.cpp on loopback, zero cost). Nothing is simulated in the TERRY -> worker -> SQLite path.
 *
 * The parent starts this process with cwd = an empty temporary workspace, so the worker's
 * workspace-confined tools (read_file / write_file / exec) cannot see the repository.
 */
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
import { ProviderRegistry } from "../../src/inference/provider-registry.js";
import { UnifiedInferenceClient } from "../../src/inference/inference-client.js";

const env = process.env;
const emit = (tag: string, data: unknown) => console.log(`@@${tag} ${JSON.stringify(data)}`);
if (env.TERRACKIA_LOCAL_ONLY !== "true") throw new Error("TERRACKIA_LOCAL_ONLY=true is required");

const db = createDatabase(env.E2E_DB!);
const raw = db.raw;
raw.exec(`CREATE TABLE IF NOT EXISTS wake_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT DEFAULT '{}', consumed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
raw.prepare("INSERT OR IGNORE INTO goals (id, title, description, status, created_at) VALUES ('goal-qwen-e2e','Qwen E2E goal','real-model vertical slice','active',datetime('now'))").run();

const leaseGuard = startRuntimeLease(raw, {
  log: { error: (m) => emit("LEASE_ERROR", m) },
  exit: (code) => { emit("LEASE_EXIT", { code }); process.exit(code); },
});
if (!leaseGuard) process.exit(1);
emit("LEASE", { acquired: true, epoch: leaseGuard.handle.epoch });
emit("RECOVERED", recoverOrphanedTasks(raw));

// REAL model: the same provider path the runtime uses, forced to local Qwen (loopback-only, cost 0).
// A config path that does not exist => defaults only; configureQwenLocalOnly() disables every other provider.
const registry = ProviderRegistry.fromConfig(env.E2E_PROVIDER_CONFIG!);
registry.configureQwenLocalOnly();
const candidates = registry.resolveCandidates("fast");
const enabled = registry.getProviders().filter((p: any) => p.enabled).map((p: any) => p.id);
emit("MODEL", {
  enabledProviders: enabled,
  provider: candidates[0]?.provider.id,
  baseUrl: candidates[0]?.provider.baseUrl,
  model: candidates[0]?.model.id,
  costPerToken: [candidates[0]?.model.costPerInputToken, candidates[0]?.model.costPerOutputToken],
});
const inference = new UnifiedInferenceClient(registry);
// The worker sends no temperature (llama.cpp would sample at its default 0.8); pin greedy decoding
// here so the E2E is reproducible. Test harness only: production worker behaviour is unchanged.
const model = {
  async chat(params: any) {
    const t = Date.now();
    const r = await inference.chat({ ...params, temperature: params.temperature ?? 0 });
    emit("INFERENCE", { ms: Date.now() - t, toolCalls: Array.isArray(r.toolCalls) ? r.toolCalls.length : 0, outputTokens: r.usage?.outputTokens ?? null });
    return r;
  },
};
const pool = new LocalWorkerPool({ db: raw, inference: model, conway: {} as any, workerId: "qwen-e2e", maxTurns: Number(env.E2E_MAX_TURNS || 6) });

const identity = { name: "qwen-e2e-parent", address: "0xE2E0000000000000000000000000000000000002", account: {}, creatorAddress: "0x0000000000000000000000000000000000000000", sandboxId: "", apiKey: "", createdAt: new Date().toISOString() } as any;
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
});
let ticking = false;
setInterval(async () => {
  if (ticking) return; ticking = true;
  try { const r = await orchestrator.tick(); if (r.tasksAssigned || r.tasksCompleted) emit("TICK", { phase: r.phase, assigned: r.tasksAssigned, completed: r.tasksCompleted }); }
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
emit("READY", { pid: process.pid, cwd: process.cwd() });
setInterval(() => {}, 1 << 30);
