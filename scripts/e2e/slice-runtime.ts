/**
 * Runtime process for the local vertical slice (spawned and SIGKILLed by local-slice.mjs).
 * Real: AssistantGateway, TerryBridge, LocalWorkerPool, task-graph, SQLite, recoverOrphanedTasks,
 * outbound connector. Simulated: the model (blocks on a release file) and the orchestrator
 * polling loop (assigns pending tasks to the pool, as Orchestrator.spawnAgent does).
 */
import Database from "better-sqlite3";
import { existsSync } from "node:fs";
import { AssistantGateway } from "../../src/assistant/gateway.js";
import { TerryBridge } from "../../src/orchestration/terry-bridge.js";
import { LocalWorkerPool } from "../../src/orchestration/local-worker.js";
import { assignTask, getReadyTasks, recoverOrphanedTasks } from "../../src/orchestration/task-graph.js";
import { MIGRATION_V9 } from "../../src/state/schema.js";
import { startTerryWorkerConnector, remoteBridgeApprovalSeparationError } from "../../src/terry/worker-connector.js";

const env = process.env;
const emit = (tag: string, data: unknown) => console.log(`@@${tag} ${JSON.stringify(data)}`);
if (env.TERRACKIA_LOCAL_ONLY !== "true") throw new Error("TERRACKIA_LOCAL_ONLY=true is required");

const raw = new Database(env.E2E_DB!);
raw.pragma("journal_mode = WAL");
if (!raw.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='task_graph'").get()) raw.exec(MIGRATION_V9);
raw.exec(`CREATE TABLE IF NOT EXISTS wake_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT DEFAULT '{}', consumed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
raw.prepare("INSERT OR IGNORE INTO goals (id, title, description, status, created_at) VALUES ('goal-e2e','E2E goal','vertical slice','active',datetime('now'))").run();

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

// Stand-in for Orchestrator: hand 'pending' tasks to a local worker.
setInterval(() => {
  for (const task of getReadyTasks(raw)) {
    const worker = pool.spawn(task);
    assignTask(raw, task.id, worker.address);
    emit("SPAWNED", { id: task.id, worker: worker.address });
  }
}, 200).unref();

const gateway = new AssistantGateway({
  inference: { chat: async () => { throw new Error("no chat in slice"); } } as any,
  db: { raw, getAgentState: () => "idle" } as any,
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
