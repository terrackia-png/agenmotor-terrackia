import { afterEach, describe, expect, it, vi } from "vitest";
import { startTerryWorkerConnector, HEARTBEAT_INTERVAL_MS } from "../terry/worker-connector.js";

class MockSocket {
  static OPEN = 1;
  static last: MockSocket;
  readyState = 1; sent: string[] = []; closedWith: number | undefined;
  listeners = new Map<string, (e: any) => void>();
  constructor(public url: string) { MockSocket.last = this; }
  addEventListener(n: string, cb: (e: any) => void) { this.listeners.set(n, cb); }
  send(d: string) { this.sent.push(d); }
  close(code?: number) { this.closedWith = code; this.readyState = 3; this.listeners.get("close")?.({}); }
}
const env = { TERRY_REMOTE_BRIDGE_ENABLED: "true", TERRY_WORKER_URL: "https://relay.example.workers.dev",
  TERRY_AGENT_CONNECTOR_TOKEN: "c", ASSISTANT_API_TOKEN: "a" } as NodeJS.ProcessEnv;

describe("connector heartbeat", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it("pings every interval, stays open while pongs arrive, reconnects when a pong is missing", () => {
    vi.useFakeTimers(); vi.stubGlobal("WebSocket", MockSocket);
    const c = startTerryWorkerConnector(env, "http://127.0.0.1:8090")!;
    const first = MockSocket.last;
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(first.sent).toEqual(["ping"]);
    first.listeners.get("message")!({ data: "pong" });
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(first.sent).toEqual(["ping", "ping"]);
    expect(first.readyState).toBe(1);
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS); // no pong for the 2nd ping
    expect(first.closedWith).toBe(4001);
    vi.advanceTimersByTime(5_000);
    expect(MockSocket.last).not.toBe(first); // reconnected
    c.stop();
  });
});

describe("connector: failed handshake (e.g. untrusted TLS certificate)", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it("does not recurse when close() re-dispatches 'error' (regression: stack overflow crash)", () => {
    vi.useFakeTimers();
    class FailingSocket extends MockSocket {
      close() { this.readyState = 3; this.listeners.get("error")?.({}); this.listeners.get("close")?.({}); }
    }
    vi.stubGlobal("WebSocket", FailingSocket);
    const c = startTerryWorkerConnector(env, "http://127.0.0.1:8090")!;
    const first = MockSocket.last;
    expect(() => first.listeners.get("error")!({})).not.toThrow();
    vi.advanceTimersByTime(5_000);
    expect(MockSocket.last).not.toBe(first); // reconnect scheduled, process alive
    c.stop();
  });
});
