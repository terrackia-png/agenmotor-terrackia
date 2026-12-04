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
});
