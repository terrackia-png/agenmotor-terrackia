import { afterEach, describe, expect, it, vi } from "vitest";
import { startTerryWorkerConnector } from "../terry/worker-connector.js";
import worker, { TerryRelayDurableObject } from "../../cloudflare/terry-bridge/src/index.ts";

class MockSocket {
  static OPEN = 1;
  readyState = 1;
  sent: string[] = [];
  listeners = new Map<string, (event: any) => void>();
  constructor(public url: string, public protocols?: string[]) { (globalThis as any).__terrySocket = this; }
  addEventListener(name: string, callback: (event: any) => void) { this.listeners.set(name, callback); }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; this.listeners.get("close")?.({}); }
  emit(name: string, event: any) { this.listeners.get(name)?.(event); }
}
const env = {
  TERRY_REMOTE_BRIDGE_ENABLED: "true",
  TERRY_WORKER_URL: "https://relay.example.workers.dev",
  TERRY_AGENT_CONNECTOR_TOKEN: "connector-secret",
  ASSISTANT_API_TOKEN: "gateway-secret",
  TERRY_SECURE_TOKEN: "must-not-be-used",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (globalThis as any).__terrySocket;
});

describe("TERRY worker connector opt-in", () => {
  it("does not connect unless explicitly enabled", () => {
    const ctor = vi.fn();
    vi.stubGlobal("WebSocket", ctor);
    expect(startTerryWorkerConnector({} as NodeJS.ProcessEnv)).toBeNull();
    expect(ctor).not.toHaveBeenCalled();
  });

  it("requires remote credentials only after opt-in", () => {
    expect(() => startTerryWorkerConnector({ TERRY_REMOTE_BRIDGE_ENABLED: "true" } as NodeJS.ProcessEnv))
      .toThrow(/TERRY_WORKER_URL/);
  });

  it("forwards allowlisted requests with the local gateway token, never TERRY_SECURE_TOKEN", async () => {
    vi.stubGlobal("WebSocket", MockSocket);
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const connector = startTerryWorkerConnector(env as NodeJS.ProcessEnv);
    const active = (globalThis as any).__terrySocket as MockSocket;
    expect(active.protocols).toEqual(["terry-agent", "terry-agent.connector-secret"]);
    active.emit("message", { data: JSON.stringify({ type: "request", id: "r1", method: "GET", path: "/v1/tasks" }) });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as any[];
    expect(String(url)).toBe("http://127.0.0.1:8090/v1/tasks");
    expect(init.headers.get("authorization")).toBe("Bearer gateway-secret");
    expect(init.headers.get("authorization")).not.toContain("must-not-be-used");
    await vi.waitFor(() => expect(active.sent).toHaveLength(1));
    connector?.stop();
    expect(active.readyState).toBe(3);
  });

  it("does not forward non-allowlisted routes", async () => {
    vi.stubGlobal("WebSocket", MockSocket);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    startTerryWorkerConnector(env as NodeJS.ProcessEnv);
    const active = (globalThis as any).__terrySocket as MockSocket;
    active.emit("message", { data: JSON.stringify({ type: "request", id: "r2", method: "POST", path: "/v1/approve" }) });
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("TERRY Worker relay and Durable Object", () => {
  it("rejects browser-origin requests and disallowed approval routes", async () => {
    const namespace = { idFromName: vi.fn(() => "id"), get: vi.fn() };
    const response = await worker.fetch(new Request("https://relay.example/v1/tasks", { headers: { origin: "https://untrusted.example" } }), { TERRY_RELAY: namespace } as any);
    expect(response.status).toBe(403);
    const blocked = await worker.fetch(new Request("https://relay.example/v1/approve", { headers: { authorization: "Bearer bridge-secret" } }), { TERRY_BRIDGE_TOKEN: "bridge-secret", TERRY_RELAY: namespace } as any);
    expect(blocked.status).toBe(404);
    expect(namespace.get).not.toHaveBeenCalled();
  });

  it("requires bridge bearer auth before proxying", async () => {
    const namespace = { idFromName: vi.fn(() => "id"), get: vi.fn(() => ({ fetch: vi.fn() })) };
    const response = await worker.fetch(new Request("https://relay.example/v1/tasks"), { TERRY_BRIDGE_TOKEN: "bridge-secret", TERRY_RELAY: namespace } as any);
    expect(response.status).toBe(401);
    expect(namespace.get).not.toHaveBeenCalled();
  });

  it("returns offline when no Agenmotor WebSocket is connected", async () => {
    const ctx = { getWebSockets: () => [], acceptWebSocket: vi.fn() };
    const durableObject = new TerryRelayDurableObject(ctx as any, {} as any);
    const response = await durableObject.fetch(new Request("https://relay.internal/request", {
      method: "POST", body: JSON.stringify({ method: "GET", path: "/v1/tasks" }), headers: { "content-type": "application/json" },
    }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "AGENMOTOR_CONNECTOR_OFFLINE" });
  });

  it("resolves a proxied request from the connector response", async () => {
    const socket = { readyState: 1, send: vi.fn() };
    const ctx = { getWebSockets: () => [socket], acceptWebSocket: vi.fn() };
    const durableObject = new TerryRelayDurableObject(ctx as any, {} as any);
    const pending = durableObject.fetch(new Request("https://relay.internal/request", {
      method: "POST", body: JSON.stringify({ method: "GET", path: "/v1/tasks" }), headers: { "content-type": "application/json" },
    }));
    await vi.waitFor(() => expect(socket.send).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(socket.send.mock.calls[0][0]);
    await durableObject.webSocketMessage(socket as any, JSON.stringify({
      type: "response", id: sent.id, status: 200, contentType: "application/json", body: btoa('{"tasks":[]}'),
    }));
    const response = await pending;
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tasks: [] });
  });
});
