/**
 * E6.3: E-13 and E-14 SIMULATED, end to end and in process. Nothing leaves the machine:
 *
 *   "Base44" (real preTaskRejection + sanitizeForBrowser + isAuthorizedOperator)
 *     -> real Worker fetch handler (cloudflare/terry-bridge/src/index.ts)
 *     -> real TerryRelayDurableObject with a fake DurableObjectState
 *     -> in-memory WebSocket pair (stands in for the Cloudflare WebSocket)
 *     -> real outbound connector (src/terry/worker-connector.ts)
 *     -> real AssistantGateway on 127.0.0.1 with a real TerryBridge on in-memory SQLite.
 *
 * What it does NOT prove (stays for the real E-13/E-14, which need the responsable's approval):
 * the real Cloudflare TLS chain, the real workerd/Durable Object runtime over the network,
 * the real Base44 SDK login/roles, and the real Base44 secrets panel.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { TerryRelayDurableObject } from "../../cloudflare/terry-bridge/src/index.ts";
import { preTaskRejection, isAuthorizedOperator } from "../../base44/shared/terryValidation.js";
import { configuredTerrySecrets, sanitizeForBrowser } from "../../base44/shared/browser-sanitize.js";
import { AssistantGateway } from "../assistant/gateway.js";
import { TerryBridge } from "../orchestration/terry-bridge.js";
import { createLocalConsoleVerifier, humanIdentityVerifierFromEnv, type HumanIdentityVerifier } from "../orchestration/approval-identity.js";
import { startTerryWorkerConnector } from "../terry/worker-connector.js";
import { getTaskById } from "../state/database.js";
import type { AutomatonDatabase } from "../types.js";
import type { UnifiedInferenceClient } from "../inference/inference-client.js";

// Test-only placeholders. They are not real credentials and never leave the process.
const BRIDGE = "sim-bridge-placeholder-" + "b".repeat(16);
const CONNECTOR = "sim-connector-placeholder-" + "c".repeat(16);
const API = "t".repeat(24), APPROVAL = "a".repeat(24), SECURE = "s".repeat(24);
const WORKER_ORIGIN = "https://terry-agenmotor-bridge.sim-account.workers.dev";
const HEX64 = /[a-f0-9]{64}/i;

/** Server half of the simulated WebSocket, as the Durable Object sees it. */
class ServerSocket {
  readyState = 1;
  constructor(private readonly client: SimClientSocket) {}
  send(data: string) { if (this.readyState === 1) queueMicrotask(() => this.client.emit("message", { data })); }
  close() { this.readyState = 3; this.client.remoteClosed(); }
}

/** Fake DurableObjectState: only what TerryRelayDurableObject touches. */
const sockets: ServerSocket[] = [];
const ctx = {
  getWebSockets: () => sockets.filter((s) => s.readyState === 1),
  acceptWebSocket: (s: ServerSocket) => { sockets.push(s); },
  setWebSocketAutoResponse: () => { /* ping/pong is answered by the simulated pair below */ },
};
let relay: TerryRelayDurableObject;

const env = {
  TERRY_BRIDGE_TOKEN: BRIDGE,
  TERRY_AGENT_CONNECTOR_TOKEN: CONNECTOR,
  TERRY_RELAY: {
    idFromName: () => "terry-single-agent",
    get: () => ({
      fetch: async (input: Request | string, init?: RequestInit) => {
        const request = typeof input === "string" ? new Request(input, init) : input;
        // The Worker already checked the connector credential; Node has no WebSocketPair/101,
        // so the handshake is simulated here and the socket is registered with the fake ctx.
        if (new URL(request.url).pathname === "/agent/connect") return new Response(null, { status: 200 });
        return relay.fetch(request);
      },
    }),
  },
} as any;

/** Client half: what the connector sees as the global WebSocket. */
class SimClientSocket {
  static OPEN = 1;
  static instances: SimClientSocket[] = [];
  readyState = 0;
  server?: ServerSocket;
  private listeners = new Map<string, Array<(event: any) => void>>();
  constructor(public url: string, public protocols: string[] = []) {
    SimClientSocket.instances.push(this);
    void this.handshake();
  }
  private async handshake() {
    const path = new URL(this.url).pathname;
    const response = await worker.fetch(new Request(`${WORKER_ORIGIN}${path}`, {
      headers: { upgrade: "websocket", "sec-websocket-protocol": this.protocols.join(", ") },
    }), env);
    if (response.status !== 200) { this.readyState = 3; this.emit("error"); this.emit("close"); return; }
    this.server = new ServerSocket(this);
    for (const old of ctx.getWebSockets()) old.close();
    ctx.acceptWebSocket(this.server);
    this.readyState = 1;
    this.emit("open");
  }
  addEventListener(name: string, callback: (event: any) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), callback]);
  }
  emit(name: string, event: any = {}) { for (const callback of this.listeners.get(name) ?? []) callback(event); }
  send(data: string) {
    if (this.readyState !== 1 || !this.server) throw new Error("socket not open");
    if (data === "ping") { queueMicrotask(() => this.emit("message", { data: "pong" })); return; }
    const server = this.server;
    queueMicrotask(() => void relay.webSocketMessage(server as any, data));
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    if (this.server) { this.server.readyState = 3; void relay.webSocketClose(this.server as any); }
    this.emit("close");
  }
  remoteClosed() { if (this.readyState !== 3) { this.readyState = 3; this.emit("close"); } }
}

async function makeDb() {
  const Database = (await import("better-sqlite3")).default;
  const { MIGRATION_V9 } = await import("../state/schema.js");
  const raw = new Database(":memory:");
  raw.exec(MIGRATION_V9);
  raw.exec(`CREATE TABLE IF NOT EXISTS wake_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT DEFAULT '{}', consumed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
  raw.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES ('g1','G','d','active',datetime('now'))").run();
  return raw;
}

let raw: any, bridge: TerryBridge, gateway: AssistantGateway | undefined, base = "";
let connector: { stop: () => void } | null = null;

async function startGateway(identityVerifier: HumanIdentityVerifier) {
  gateway = new AssistantGateway({
    inference: { chat: vi.fn() } as unknown as UnifiedInferenceClient,
    db: { raw, getAgentState: () => "idle" } as unknown as AutomatonDatabase,
    host: "127.0.0.1", port: 0, token: API, approvalToken: APPROVAL, terryBridge: bridge, identityVerifier,
  });
  base = `http://127.0.0.1:${(await gateway.start()).port}`;
}

async function startConnector(token = CONNECTOR) {
  connector = startTerryWorkerConnector({
    TERRY_REMOTE_BRIDGE_ENABLED: "true", TERRY_WORKER_URL: WORKER_ORIGIN,
    TERRY_AGENT_CONNECTOR_TOKEN: token, ASSISTANT_API_TOKEN: API, TERRY_LOCAL_GATEWAY_URL: base,
  } as NodeJS.ProcessEnv);
  const socket = SimClientSocket.instances.at(-1)!;
  await vi.waitFor(() => expect(socket.readyState).not.toBe(0));
  return socket;
}

/** What Base44 does with a Worker answer (terryTasks.ts minus the Base44 SDK, which needs Deno/npm:). */
async function base44Call(method: "GET" | "POST", path: string, body?: unknown, token = BRIDGE) {
  const response = await worker.fetch(new Request(`${WORKER_ORIGIN}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, accept: "application/json",
      ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
  }), env);
  const text = await response.text();
  const secrets = configuredTerrySecrets({ get: (name) => ({ TERRY_BRIDGE_TOKEN: BRIDGE } as Record<string, string>)[name] });
  let parsed: any = sanitizeForBrowser(text ? JSON.parse(text) : {}, secrets);
  if (method === "POST" && path === "/v1/tasks" && (response.status < 200 || response.status >= 300)) {
    parsed = preTaskRejection(response.status, parsed);
  }
  return { status: response.status, text, body: parsed };
}

const taskCount = () => raw.prepare("SELECT COUNT(*) AS n FROM task_graph").get().n as number;
const statuses = () => raw.prepare("SELECT status FROM task_graph").all().map((r: any) => r.status as string);

beforeEach(async () => {
  raw = await makeDb();
  vi.stubEnv("TERRY_SECURE_TOKEN", SECURE);
  vi.stubEnv("AUTONOMY_MODE", "supervised");
  bridge = new TerryBridge({ db: raw, autonomyMode: "supervised" });
  relay = new TerryRelayDurableObject(ctx as any, env);
  sockets.length = 0;
  SimClientSocket.instances = [];
  vi.stubGlobal("WebSocket", SimClientSocket);
});

afterEach(async () => {
  connector?.stop(); connector = null;
  await gateway?.stop(); gateway = undefined;
  raw.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("E-13 SIMULATED: relay end to end, the approval token never crosses", () => {
  it("connector without the exact credential is refused by the Worker", async () => {
    await startGateway(createLocalConsoleVerifier());
    const socket = await startConnector("wrong-" + CONNECTOR);
    expect(socket.readyState).toBe(3);
    expect(sockets).toHaveLength(0);
    const offline = await base44Call("GET", "/v1/tasks");
    expect(offline.status).toBe(503);
    expect(offline.body).toEqual({ error: "AGENMOTOR_CONNECTOR_OFFLINE" });
  });

  it("the connector refuses a non-HTTPS Worker URL (TLS is mandatory)", () => {
    expect(() => startTerryWorkerConnector({
      TERRY_REMOTE_BRIDGE_ENABLED: "true", TERRY_WORKER_URL: "http://terry-agenmotor-bridge.sim-account.workers.dev",
      TERRY_AGENT_CONNECTOR_TOKEN: CONNECTOR, ASSISTANT_API_TOKEN: API,
    } as NodeJS.ProcessEnv)).toThrow(/HTTPS/);
  });

  it("reads 200, creates 202 awaiting_approval, strips the token, refuses approve, 503 when the connector stops", async () => {
    await startGateway(createLocalConsoleVerifier());
    const socket = await startConnector();
    expect(socket.readyState).toBe(1);
    expect(socket.url).toBe("wss://terry-agenmotor-bridge.sim-account.workers.dev/agent/connect");

    // Wrong Base44 bearer never reaches Agenmotor.
    expect((await base44Call("GET", "/v1/goals", undefined, "wrong")).status).toBe(401);

    const goals = await base44Call("GET", "/v1/goals");
    expect(goals.status).toBe(200);

    const created = await base44Call("POST", "/v1/tasks", { goalId: "g1", title: "E-13 prueba del relay (simulada)" });
    expect(created.status).toBe(202);
    expect(created.body.status).toBe("awaiting_approval");
    expect(created.text).not.toMatch(/approval[_-]?token/i);
    expect(created.text).not.toMatch(HEX64);
    const taskId = created.body.taskId as string;
    expect(getTaskById(raw, taskId)?.status).toBe("awaiting_approval");

    const list = await base44Call("GET", "/v1/tasks");
    expect(list.status).toBe(200);
    expect(list.text).not.toMatch(HEX64);
    const detail = await base44Call("GET", `/v1/tasks/${taskId}`);
    expect(detail.status).toBe(200);
    expect(detail.text).not.toMatch(HEX64);

    for (const action of ["approve", "reject", "approval-token"]) {
      const refused = await base44Call("POST", `/v1/tasks/${taskId}/${action}`, { approvalToken: "f".repeat(64) });
      expect(refused.status).toBe(404);
      expect(refused.body).toEqual({ error: "ROUTE_NOT_ALLOWED" });
    }
    expect(getTaskById(raw, taskId)?.status).toBe("awaiting_approval");

    connector!.stop(); connector = null;
    const offline = await base44Call("GET", "/v1/tasks");
    expect(offline.status).toBe(503);
    expect(offline.body).toEqual({ error: "AGENMOTOR_CONNECTOR_OFFLINE" });
  });
});

describe("E-14 SIMULATED: canonical rejection; no identity, no approval", () => {
  it("rejections before the task exists are cancelled/blocked with taskId null, never rejected", async () => {
    await startGateway(createLocalConsoleVerifier());
    await startConnector();

    const unknownGoal = await base44Call("POST", "/v1/tasks", { goalId: "no-such-goal", title: "X" });
    expect(unknownGoal.status).toBe(404);
    expect(unknownGoal.body).toMatchObject({ taskId: null, status: "cancelled" });

    const emptyTitle = await base44Call("POST", "/v1/tasks", { goalId: "g1", title: "" });
    expect(emptyTitle.status).toBe(400);
    expect(emptyTitle.body).toMatchObject({ taskId: null, status: "cancelled" });
    // Base44 itself answers INVALID_TASK_INPUT before calling the Worker; same canonical status.
    expect(preTaskRejection(400, { error: "INVALID_TASK_INPUT" })).toEqual({ error: "INVALID_TASK_INPUT", taskId: null, status: "cancelled" });

    const first = await base44Call("POST", "/v1/tasks", { goalId: "g1", title: "Duplicada" });
    expect(first.status).toBe(202);
    const duplicate = await base44Call("POST", "/v1/tasks", { goalId: "g1", title: "Duplicada" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toMatchObject({ taskId: null, status: "cancelled" });

    // Non-admin operator: Base44 answers 403 FORBIDDEN before the Worker.
    expect(isAuthorizedOperator({ email: "x@example.com", role: "user" }, undefined)).toBe(false);
    expect(preTaskRejection(403, { error: "FORBIDDEN" })).toEqual({ error: "FORBIDDEN", taskId: null, status: "cancelled" });

    connector!.stop(); connector = null;
    const offline = await base44Call("POST", "/v1/tasks", { goalId: "g1", title: "Con el conector apagado" });
    expect(offline.status).toBe(503);
    expect(offline.body).toEqual({ error: "AGENMOTOR_CONNECTOR_OFFLINE", taskId: null, status: "blocked" });

    expect(taskCount()).toBe(1);
    expect(statuses()).not.toContain("rejected");
  });

  it("relayed approve with every credential is 403 HUMAN_IDENTITY_REQUIRED; the local console approves", async () => {
    await startGateway(createLocalConsoleVerifier());
    const task = await bridge.submitTask({ token: SECURE, goalId: "g1", title: "E-14 aprobación (simulada)" });
    const approve = (headers: Record<string, string>) => fetch(`${base}/v1/tasks/${task.taskId}/approve`, {
      method: "POST", body: JSON.stringify({ approvalToken: task.approvalToken }),
      headers: { "content-type": "application/json", authorization: `Bearer ${APPROVAL}`, ...headers },
    });

    const relayed = await approve({ "x-terry-relay": "1" });
    expect(relayed.status).toBe(403);
    expect((await relayed.json() as any).error).toMatch(/^HUMAN_IDENTITY_REQUIRED/);
    expect(getTaskById(raw, task.taskId)?.status).toBe("awaiting_approval");

    const local = await approve({});
    expect(local.status).toBe(200);
    expect(getTaskById(raw, task.taskId)?.status).toBe("pending");
    const wake = raw.prepare("SELECT payload FROM wake_events").all().map((r: any) => JSON.parse(r.payload));
    expect(wake).toContainEqual({ taskId: task.taskId, approver: { method: "local-console", subject: "local-operator" } });
    expect(statuses()).not.toContain("rejected");
  });

  it("TERRY_APPROVAL_IDENTITY=cloudflare-access without a verifier approves nothing (503)", async () => {
    await startGateway(humanIdentityVerifierFromEnv({ TERRY_APPROVAL_IDENTITY: "cloudflare-access" } as NodeJS.ProcessEnv));
    const task = await bridge.submitTask({ token: SECURE, goalId: "g1", title: "E-14 Access sin verificador" });
    const response = await fetch(`${base}/v1/tasks/${task.taskId}/approve`, {
      method: "POST", body: JSON.stringify({ approvalToken: task.approvalToken }),
      headers: { "content-type": "application/json", authorization: `Bearer ${APPROVAL}` },
    });
    expect(response.status).toBe(503);
    expect((await response.json() as any).error).toMatch(/^HUMAN_IDENTITY_VERIFIER_UNAVAILABLE/);
    expect(getTaskById(raw, task.taskId)?.status).toBe("awaiting_approval");
  });
});
