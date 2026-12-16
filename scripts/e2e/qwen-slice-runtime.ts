/**
 * Runtime process for the LOCAL-MODEL vertical slice (spawned by qwen-slice.mjs).
 * Identical wiring to slice-runtime.ts (AssistantGateway, TerryBridge, Orchestrator, LocalWorkerPool,
 * task-graph, full SQLite schema, runtime lease, recoverOrphanedTasks, outbound connector), except
 * the worker model: here it is the project's own ProviderRegistry in local-only mode, talking HTTP
 * to whatever OpenAI-compatible server listens on loopback (llama.cpp/Qwen, or the driver's stub).
 * Nothing is simulated in the TERRY -> worker -> SQLite path.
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
import { LocalWorkerPool, parseWorkerTemperature } from "../../src/orchestration/local-worker.js";
import { startRuntimeLease } from "../../src/runtime/lease-bootstrap.js";
import { recoverOrphanedTasks } from "../../src/orchestration/task-graph.js";
import { startTerryWorkerConnector, remoteBridgeApprovalSeparationError } from "../../src/terry/worker-connector.js";
import { ProviderRegistry } from "../../src/inference/provider-registry.js";
import { derivedTasksRequireApproval, getAutonomyMode } from "../../src/agent/action-policy.js";
import { runApprovedProtectedActions } from "../../src/orchestration/protected-actions.js";
import { getAutonomyQuotas } from "../../src/orchestration/autonomy-controls.js";
import { PolicyEngine } from "../../src/agent/policy-engine.js";
import { createDefaultRules } from "../../src/agent/policy-rules/index.js";
import { UnifiedInferenceClient } from "../../src/inference/inference-client.js";
import { TaskEvaluator } from "../../src/orchestration/evaluation.js";

const env = process.env;
const emit = (tag: string, data: unknown) => console.log(`@@${tag} ${JSON.stringify(data)}`);
if (env.TERRACKIA_LOCAL_ONLY !== "true") throw new Error("TERRACKIA_LOCAL_ONLY=true is required");

const db = createDatabase(env.E2E_DB!);
const raw = db.raw;
raw.exec(`CREATE TABLE IF NOT EXISTS wake_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT DEFAULT '{}', consumed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
// E2E_SEED_GOAL_STATUS=completed (evaluation-slice.mjs): the goal is reopened by TerryBridge in the same
// transaction that inserts the first task, so the orchestrator never sees an active goal with no tasks
// (in autonomous mode it would plan one on its own and call the model).
const seedStatus = env.E2E_SEED_GOAL_STATUS === "completed" ? "completed" : "active";
raw.prepare("INSERT OR IGNORE INTO goals (id, title, description, status, created_at) VALUES ('goal-qwen-e2e','Qwen E2E goal','real-model vertical slice',?,datetime('now'))").run(seedStatus);

const leaseGuard = startRuntimeLease(raw, {
  log: { error: (m) => emit("LEASE_ERROR", m) },
  exit: (code) => { emit("LEASE_EXIT", { code }); process.exit(code); },
});
if (!leaseGuard) process.exit(1);
emit("LEASE", { acquired: true, epoch: leaseGuard.handle.epoch });
emit("RECOVERED", recoverOrphanedTasks(raw));

// REAL model path: the same provider path the runtime uses, forced local-only (loopback, cost 0).
// A config path that does not exist => defaults only; configureQwenLocalOnly() disables every other provider.
const registry = ProviderRegistry.fromConfig(env.E2E_PROVIDER_CONFIG!);
// Same parsing the production loop applies to WORKER_TEMPERATURE (src/agent/loop.ts).
const workerTemperature = parseWorkerTemperature(env.WORKER_TEMPERATURE);
if (workerTemperature.invalid) throw new Error("WORKER_TEMPERATURE must be a number between 0 and 1.2");
registry.configureQwenLocalOnly();
const candidates = registry.resolveCandidates("fast");
const enabled = registry.getProviders().filter((p: any) => p.enabled).map((p: any) => p.id);
emit("MODEL", {
  enabledProviders: enabled,
  provider: candidates[0]?.provider.id,
  baseUrl: candidates[0]?.provider.baseUrl,
  model: candidates[0]?.model.id,
  costPerToken: [candidates[0]?.model.costPerInputToken, candidates[0]?.model.costPerOutputToken],
  workerTemperature: workerTemperature.value ?? null,
  autonomyMode: getAutonomyMode(env),
});
const inference = new UnifiedInferenceClient(registry);
// Pass-through observer only: params (including temperature) are exactly what the worker sends.
const model = {
  async chat(params: any) {
    const t = Date.now();
    try {
      const r = await inference.chat(params);
      emit("INFERENCE", { ms: Date.now() - t, temperature: params.temperature ?? null, toolCalls: Array.isArray(r.toolCalls) ? r.toolCalls.length : 0, outputTokens: r.usage?.outputTokens ?? null });
      return r;
    } catch (e) {
      emit("INFERENCE_ERROR", { ms: Date.now() - t, error: String((e as Error)?.message || e).slice(0, 200) });
      throw e;
    }
  },
};
const pool = new LocalWorkerPool({
  db: raw, inference: model, conway: {} as any, workerId: "qwen-e2e", maxTurns: Number(env.E2E_MAX_TURNS || 6), temperature: workerTemperature.value,
  // autonomous only: the same PolicyEngine rules as production on every worker tool call.
  ...(getAutonomyMode(env) === "autonomous" ? { policyEngine: new PolicyEngine(raw, createDefaultRules()) } : {}),
});

// E4.3: TERRY's evaluation step, wired as in src/agent/loop.ts: the same brain path (real model or the
// driver's stub) judges returned contract tasks; rework follows the derived-task policy. Tasks without
// a C1+ contract (every qwen-slice.mjs task) are never evaluated.
const evaluator = new TaskEvaluator({
  db: raw,
  brain: {
    async chat(params) {
      const t = Date.now();
      const r = await inference.chat(params);
      emit("EVALUATION_CALL", { ms: Date.now() - t, outputTokens: r.usage?.outputTokens ?? null });
      return r;
    },
  },
  requireApprovalForDerivedTasks: derivedTasksRequireApproval(env),
  onWake: () => emit("EVALUATED", { at: Date.now() }),
});

const identity = { name: "qwen-e2e-parent", address: "0xE2E0000000000000000000000000000000000002", account: {}, creatorAddress: "0x0000000000000000000000000000000000000000", sandboxId: "", apiKey: "", createdAt: new Date().toISOString() } as any;
const transport = { deliver: async () => {}, getRecipients: () => [] };
const orchestrator = new Orchestrator({
  leaseFence: leaseGuard,
  // Same wiring as src/index.ts + src/agent/loop.ts: supervised => true (TERRACKIA_LOCAL_ONLY), autonomous => false.
  requireApprovalForDerivedTasks: derivedTasksRequireApproval(env),
  protectedActionRunner: () => runApprovedProtectedActions(raw, pool.deterministicExecutors(), { fence: leaseGuard }),
  resultEvaluator: () => evaluator.kick(),
  ...(getAutonomyMode(env) === "autonomous" ? { scheduling: "multi" as const, hasWorkerCapacity: () => pool.hasCapacity(), autonomyControls: { quotas: getAutonomyQuotas(env) } } : {}),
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
