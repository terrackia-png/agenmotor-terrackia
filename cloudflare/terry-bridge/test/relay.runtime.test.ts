import { env, exports } from "cloudflare:workers";
import { evictDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const BRIDGE_TOKEN = "bridge-test-token";
const CONNECTOR_TOKEN = "connector-test-token";
const worker = exports.default as {
  fetch(request: Request): Promise<Response>;
};

describe("TERRY relay in the real Workers runtime", () => {
  it("completes a Worker → Durable Object → WebSocket → Durable Object round trip", async () => {
    const handshake = await worker.fetch(new Request("https://relay.example/agent/connect", {
      headers: {
        upgrade: "websocket",
        "sec-websocket-protocol": `terry-agent, terry-agent.${CONNECTOR_TOKEN}`,
      },
    }));

    expect(handshake.status).toBe(101);
    expect(handshake.headers.get("sec-websocket-protocol")).toBe("terry-agent");
    const socket = handshake.webSocket;
    if (!socket) throw new Error("Expected the Durable Object to return a WebSocket");
    socket.accept();

    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as { type?: string; id?: string };
      if (message.type !== "request" || !message.id) return;
      socket.send(JSON.stringify({
        type: "response",
        id: message.id,
        status: 200,
        contentType: "application/json",
        body: btoa(JSON.stringify({ tasks: [{ id: "task-runtime-test", status: "pending" }] })),
      }));
    });

    try {
      const response = await worker.fetch(new Request("https://relay.example/v1/tasks", {
        headers: { authorization: `Bearer ${BRIDGE_TOKEN}` },
      }));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        tasks: [{ id: "task-runtime-test", status: "pending" }],
      });
    } finally {
      socket.close(1000, "integration test complete");
    }
  });

  it("keeps the Agenmotor connector alive across Durable Object hibernation", async () => {
    const handshake = await worker.fetch(new Request("https://relay.example/agent/connect", {
      headers: {
        upgrade: "websocket",
        "sec-websocket-protocol": `terry-agent, terry-agent.${CONNECTOR_TOKEN}`,
      },
    }));
    expect(handshake.status).toBe(101);
    const socket = handshake.webSocket;
    if (!socket) throw new Error("Expected the Durable Object to return a WebSocket");
    socket.accept();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as { type?: string; id?: string };
      if (message.type !== "request" || !message.id) return;
      socket.send(JSON.stringify({
        type: "response",
        id: message.id,
        status: 200,
        contentType: "application/json",
        body: btoa(JSON.stringify({ tasks: [{ id: "task-after-eviction", status: "pending" }] })),
      }));
    });

    try {
      const id = env.TERRY_RELAY.idFromName("terry-single-agent");
      const stub = env.TERRY_RELAY.get(id);
      await evictDurableObject(stub);

      const response = await worker.fetch(new Request("https://relay.example/v1/tasks", {
        headers: { authorization: `Bearer ${BRIDGE_TOKEN}` },
      }));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        tasks: [{ id: "task-after-eviction", status: "pending" }],
      });
    } finally {
      socket.close(1000, "hibernation test complete");
    }
  });

  it("rejects a connector without the exact subprotocol credential", async () => {
    const response = await worker.fetch(new Request("https://relay.example/agent/connect", {
      headers: {
        upgrade: "websocket",
        "sec-websocket-protocol": "terry-agent, terry-agent.invalid",
      },
    }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "CONNECTOR_UNAUTHORIZED" });
  });

  async function connect(): Promise<WebSocket> {
    const handshake = await worker.fetch(new Request("https://relay.example/agent/connect", {
      headers: { upgrade: "websocket", "sec-websocket-protocol": `terry-agent, terry-agent.${CONNECTOR_TOKEN}` },
    }));
    expect(handshake.status).toBe(101);
    const ws = handshake.webSocket;
    if (!ws) throw new Error("no websocket");
    ws.accept();
    return ws;
  }
  const listTasks = () => worker.fetch(new Request("https://relay.example/v1/tasks", {
    headers: { authorization: `Bearer ${BRIDGE_TOKEN}` },
  }));

  describe("resilience", () => {
    it("answers ping with pong via auto-response, also after eviction", async () => {
      const ws = await connect();
      try {
        const pongs: string[] = [];
        ws.addEventListener("message", (e) => { if (String(e.data) === "pong") pongs.push("pong"); });
        ws.send("ping");
        await new Promise((r) => setTimeout(r, 100));
        expect(pongs).toHaveLength(1);
        await evictDurableObject(env.TERRY_RELAY.get(env.TERRY_RELAY.idFromName("terry-single-agent")));
        ws.send("ping");
        await new Promise((r) => setTimeout(r, 100));
        expect(pongs).toHaveLength(2);
      } finally { ws.close(1000, "done"); }
    });

    it("retires the previous socket (code 4000) when a new connector connects", async () => {
      const first = await connect();
      const closed = new Promise<number>((resolve) => first.addEventListener("close", (e) => resolve(e.code)));
      const second = await connect();
      try {
        expect(await closed).toBe(4000);
        second.addEventListener("message", (event) => {
          const m = JSON.parse(String(event.data)) as { type?: string; id?: string };
          if (m.type === "request" && m.id) second.send(JSON.stringify({ type: "response", id: m.id, status: 200, contentType: "application/json", body: btoa("{\"ok\":true}") }));
        });
        const r = await listTasks();
        expect(r.status).toBe(200);
      } finally { second.close(1000, "done"); }
    });

    it("fails pending requests fast (<4s, not 12s) when the connector disconnects", async () => {
      const ws = await connect();
      ws.addEventListener("message", (event) => {
        const m = JSON.parse(String(event.data)) as { type?: string };
        if (m.type === "request") ws.close(1001, "going away");
      });
      const t0 = Date.now();
      const r = await listTasks();
      expect(Date.now() - t0).toBeLessThan(4000);
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ error: "AGENMOTOR_CONNECTOR_OFFLINE" });
    });

    it.each([[99], [100], [199], [600], [1000]])("rejects out-of-range connector status %i with 502", async (status) => {
      const ws = await connect();
      ws.addEventListener("message", (event) => {
        const m = JSON.parse(String(event.data)) as { type?: string; id?: string };
        if (m.type === "request" && m.id) ws.send(JSON.stringify({ type: "response", id: m.id, status, contentType: "application/json", body: btoa("{}") }));
      });
      try {
        const r = await listTasks();
        expect(r.status).toBe(502);
        expect(await r.json()).toEqual({ error: "INVALID_CONNECTOR_RESPONSE" });
      } finally { ws.close(1000, "done"); }
    });

    it("returns 204 without a body", async () => {
      const ws = await connect();
      ws.addEventListener("message", (event) => {
        const m = JSON.parse(String(event.data)) as { type?: string; id?: string };
        if (m.type === "request" && m.id) ws.send(JSON.stringify({ type: "response", id: m.id, status: 204, contentType: "application/json", body: btoa("x") }));
      });
      try {
        const r = await listTasks();
        expect(r.status).toBe(204);
        expect(await r.text()).toBe("");
      } finally { ws.close(1000, "done"); }
    });
  });
});
