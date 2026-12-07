import { afterEach, describe, expect, it, vi } from "vitest";
import { startTerryWorkerConnector } from "../terry/worker-connector.js";

class LifecycleSocket {
  static OPEN = 1;
  readyState = 1;
  sent: string[] = [];
  listeners = new Map<string, (event: any) => void>();
  static instances: LifecycleSocket[] = [];
  constructor(public url: string, public protocols?: string[]) { LifecycleSocket.instances.push(this); }
  addEventListener(name: string, callback: (event: any) => void) { this.listeners.set(name, callback); }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; this.listeners.get("close")?.({}); }
  emit(name: string, event: any = {}) { this.listeners.get(name)?.(event); }
}

const env = {
  TERRY_REMOTE_BRIDGE_ENABLED: "true",
  TERRY_WORKER_URL: "https://relay.example.workers.dev",
  TERRY_AGENT_CONNECTOR_TOKEN: "connector-test-secret",
  ASSISTANT_API_TOKEN: "gateway-test-secret",
};
const activeConnectors = new Set<{ stop: () => void }>();
const startConnector = () => {
  const connector = startTerryWorkerConnector(env as NodeJS.ProcessEnv)!;
  activeConnectors.add(connector);
  return connector;
};

afterEach(() => {
  for (const connector of activeConnectors) connector.stop();
  activeConnectors.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  LifecycleSocket.instances = [];
});

function decodedResponse(socket: LifecycleSocket, index: number) {
  const message = JSON.parse(socket.sent[index]);
  return { ...message, body: JSON.parse(atob(message.body)) };
}

describe("TERRY opt-in connector lifecycle integration", () => {
  it("forwards task creation and list/detail queries through the authenticated loopback gateway", async () => {
    vi.stubGlobal("WebSocket", LifecycleSocket);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/tasks" && init?.method === "POST") {
        return new Response(JSON.stringify({ taskId: "task_01ARZ3NDEKTSV4RRFFQ69G5FAV", status: "awaiting_approval", approvalToken: "server-only-approval-token-value" }), { status: 202 });
      }
      if (url.pathname === "/v1/tasks") return new Response(JSON.stringify({ tasks: [{ id: "task_01ARZ3NDEKTSV4RRFFQ69G5FAV", status: "awaiting_approval" }] }), { status: 200 });
      return new Response(JSON.stringify({ task: { id: url.pathname.split("/").at(-1), status: "awaiting_approval" } }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const connector = startConnector();
    const socket = LifecycleSocket.instances[0];
    expect(socket.url).toBe("wss://relay.example.workers.dev/agent/connect");
    expect(socket.protocols).toEqual(["terry-agent", "terry-agent.connector-test-secret"]);

    const messages = [
      { id: "create", method: "POST", path: "/v1/tasks", body: btoa(JSON.stringify({ goalId: "g", title: "Test" })) },
      { id: "list", method: "GET", path: "/v1/tasks" },
      { id: "detail", method: "GET", path: "/v1/tasks/task_01ARZ3NDEKTSV4RRFFQ69G5FAV" },
    ];
    for (const item of messages) {
      socket.emit("message", { data: JSON.stringify({ type: "request", ...item }) });
      await vi.waitFor(() => expect(socket.sent.length).toBe(messages.indexOf(item) + 1));
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchMock.mock.calls as any[]) {
      expect(init.headers.get("authorization")).toBe("Bearer gateway-test-secret");
    }
    expect(decodedResponse(socket, 0)).toMatchObject({ type: "response", id: "create", status: 202, body: { status: "awaiting_approval" } });
    expect(decodedResponse(socket, 1)).toMatchObject({ id: "list", status: 200, body: { tasks: [{ status: "awaiting_approval" }] } });
    expect(decodedResponse(socket, 2)).toMatchObject({ id: "detail", status: 200, body: { task: { status: "awaiting_approval" } } });
    connector.stop();
  });

  it("reconnects after a controlled disconnect and stops reconnecting after stop()", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", LifecycleSocket);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    const connector = startConnector();
    expect(LifecycleSocket.instances).toHaveLength(1);
    LifecycleSocket.instances[0].emit("close");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(LifecycleSocket.instances).toHaveLength(2);
    expect(LifecycleSocket.instances[1].readyState).toBe(1);
    connector.stop();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(LifecycleSocket.instances).toHaveLength(2);
  });

  it("aborts an in-flight gateway fetch on the connector timeout signal", async () => {
    vi.stubGlobal("WebSocket", LifecycleSocket);
    const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds: number) => {
      expect(milliseconds).toBe(10_000);
      // Keep a real timer-driven AbortSignal, shortened only to keep the test fast.
      return nativeTimeout(5);
    });
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      const fail = () => reject(new DOMException("The operation was aborted", "TimeoutError"));
      if (signal?.aborted) fail();
      else signal?.addEventListener("abort", fail, { once: true });
    }));
    vi.stubGlobal("fetch", fetchMock);
    startConnector();
    const socket = LifecycleSocket.instances[0];
    socket.emit("message", { data: JSON.stringify({ type: "request", id: "timeout", method: "GET", path: "/v1/tasks" }) });
    await vi.waitFor(() => expect(socket.sent).toHaveLength(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(decodedResponse(socket, 0)).toMatchObject({ id: "timeout", status: 502, body: { error: "LOCAL_GATEWAY_UNREACHABLE" } });
  });

  it("blocks an HTTP redirect returned by the local gateway", async () => {
    vi.stubGlobal("WebSocket", LifecycleSocket);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe("manual");
      return new Response(null, { status: 302, headers: { location: "https://attacker.example/collect" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    startConnector();
    const socket = LifecycleSocket.instances[0];
    socket.emit("message", { data: JSON.stringify({ type: "request", id: "redirect", method: "GET", path: "/v1/tasks" }) });
    await vi.waitFor(() => expect(socket.sent).toHaveLength(1));
    expect(decodedResponse(socket, 0)).toMatchObject({ id: "redirect", status: 502, body: { error: "LOCAL_GATEWAY_UNREACHABLE" } });
  });
});
