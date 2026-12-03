import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { TerryRelayDurableObject } from "../../cloudflare/terry-bridge/src/index.ts";

const BRIDGE = "bridge-test-secret";
const CONNECTOR = "connector-test-secret";

function namespace(fetchImpl: (request: Request) => Promise<Response> | Response) {
  const durable = { fetch: vi.fn(fetchImpl) };
  return {
    durable,
    binding: {
      idFromName: vi.fn(() => "relay-id"),
      get: vi.fn(() => durable),
    } as any,
  };
}

function request(path: string, method = "GET", token?: string, extra: HeadersInit = {}) {
  const headers = new Headers(extra);
  if (token !== undefined) headers.set("authorization", `Bearer ${token}`);
  if (method === "POST") headers.set("content-type", "application/json");
  return new Request(`https://relay.example${path}`, { method, headers,
    ...(method === "POST" ? { body: JSON.stringify({ goalId: "goal-test", title: "Controlled test" }) } : {}),
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("TERRY relay isolated security contract", () => {
  it("returns 401 for missing and invalid Base44 bearer tokens", async () => {
    const { binding, durable } = namespace(() => new Response("unexpected"));
    const env = { TERRY_BRIDGE_TOKEN: BRIDGE, TERRY_RELAY: binding } as any;
    for (const req of [request("/v1/tasks"), request("/v1/tasks", "GET", "wrong")]) {
      const response = await worker.fetch(req, env);
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "UNAUTHORIZED" });
    }
    expect(durable.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["GET", "/v1/goals"],
    ["GET", "/v1/tasks"],
    ["POST", "/v1/tasks"],
    ["GET", "/v1/tasks/task_01ARZ3NDEKTSV4RRFFQ69G5FAV"],
  ])("forwards the permitted route %s %s only after authentication", async (method, path) => {
    const { binding, durable } = namespace(() => new Response('{"ok":true}', { status: method === "POST" ? 202 : 200 }));
    const response = await worker.fetch(request(path, method, BRIDGE), {
      TERRY_BRIDGE_TOKEN: BRIDGE, TERRY_RELAY: binding,
    } as any);
    expect(response.status).toBe(method === "POST" ? 202 : 200);
    expect(durable.fetch).toHaveBeenCalledOnce();
    const forwarded = durable.fetch.mock.calls[0][0];
    expect(String(forwarded)).toBe("https://relay.internal/request");
  });

  it.each([
    ["POST", "/v1/tasks/task_01ARZ3NDEKTSV4RRFFQ69G5FAV/approve"],
    ["POST", "/v1/tasks/task_01ARZ3NDEKTSV4RRFFQ69G5FAV/reject"],
    ["POST", "/v1/tool-approvals/abc/approve"],
    ["POST", "/v1/tool-approvals/abc/reject"],
    ["POST", "/v1/wallet"],
    ["POST", "/v1/payments"],
    ["POST", "/v1/transfers"],
    ["POST", "/v1/finance"],
    ["POST", "/v1/publish"],
    ["GET", "/v1/unknown"],
  ])("blocks non-allowlisted route %s %s", async (method, path) => {
    const { binding, durable } = namespace(() => new Response("unexpected"));
    const response = await worker.fetch(request(path, method, BRIDGE), {
      TERRY_BRIDGE_TOKEN: BRIDGE, TERRY_RELAY: binding,
    } as any);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "ROUTE_NOT_ALLOWED" });
    expect(durable.fetch).not.toHaveBeenCalled();
  });

  it("blocks browser-origin requests before proxying", async () => {
    const { binding, durable } = namespace(() => new Response("unexpected"));
    const response = await worker.fetch(request("/v1/tasks", "GET", BRIDGE, { origin: "https://untrusted.example" }), {
      TERRY_BRIDGE_TOKEN: BRIDGE, TERRY_RELAY: binding,
    } as any);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "BROWSER_ORIGIN_NOT_ALLOWED" });
    expect(durable.fetch).not.toHaveBeenCalled();
  });

  it("keeps relay-generated error responses free of approval tokens and configured secrets", async () => {
    const { binding } = namespace(() => new Response("unexpected"));
    const env = { TERRY_BRIDGE_TOKEN: BRIDGE, TERRY_AGENT_CONNECTOR_TOKEN: CONNECTOR, TERRY_RELAY: binding } as any;
    const response = await worker.fetch(request("/v1/tasks", "GET", "invalid"), env);
    const body = await response.text();
    for (const secret of [BRIDGE, CONNECTOR, "TERRY_SECURE_TOKEN", "ASSISTANT_API_TOKEN", "approvalToken"]) {
      expect(body).not.toContain(secret);
    }
  });

  it("returns 503 when Agenmotor has no connected WebSocket", async () => {
    const ctx = { getWebSockets: () => [], acceptWebSocket: vi.fn() };
    const relay = new TerryRelayDurableObject(ctx as any, {} as any);
    const response = await relay.fetch(new Request("https://relay.internal/request", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "GET", path: "/v1/tasks" }),
    }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "AGENMOTOR_CONNECTOR_OFFLINE" });
  });

  it("returns 504 when the connected Agenmotor does not answer before the relay timeout", async () => {
    vi.useFakeTimers();
    const socket = { readyState: 1, send: vi.fn() };
    const ctx = { getWebSockets: () => [socket], acceptWebSocket: vi.fn() };
    const relay = new TerryRelayDurableObject(ctx as any, {} as any);
    const pending = relay.fetch(new Request("https://relay.internal/request", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "GET", path: "/v1/tasks" }),
    }));
    await vi.advanceTimersByTimeAsync(12_000);
    const response = await pending;
    expect(response.status).toBe(504);
    expect(await response.json()).toEqual({ error: "AGENMOTOR_CONNECTOR_TIMEOUT" });
    expect(socket.send).toHaveBeenCalledOnce();
  });

  it("preserves the Agenmotor 202 awaiting_approval response without changing task state", async () => {
    const payload = { taskId: "task_01ARZ3NDEKTSV4RRFFQ69G5FAV", status: "awaiting_approval", approvalToken: "server-only-one-time-token" };
    const socket = { readyState: 1, send: vi.fn() };
    const ctx = { getWebSockets: () => [socket], acceptWebSocket: vi.fn() };
    const relay = new TerryRelayDurableObject(ctx as any, {} as any);
    const pending = relay.fetch(new Request("https://relay.internal/request", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "POST", path: "/v1/tasks", body: btoa(JSON.stringify({ goalId: "g", title: "t" })) }),
    }));
    await vi.waitFor(() => expect(socket.send).toHaveBeenCalledOnce());
    const sent = JSON.parse(socket.send.mock.calls[0][0]);
    await relay.webSocketMessage(socket as any, JSON.stringify({
      type: "response", id: sent.id, status: 202, contentType: "application/json",
      body: btoa(JSON.stringify(payload)),
    }));
    const response = await pending;
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ taskId: payload.taskId, status: "awaiting_approval" });
    // The relay is server-to-server transport. Base44 must strip this token before any browser response.
  });
});
