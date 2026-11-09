import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAssistantSystemPrompt, isLoopbackUrl, AssistantGateway } from "../assistant/gateway.js";
import { authorizeToolAction, consumeToolApproval } from "../agent/tool-authorization.js";
import { createTestDb } from "./mocks.js";
import { consumePerceptionContext } from "../assistant/perception.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("local assistant gateway foundations", () => {
  it("instructs the assistant to answer in the user's latest language", () => {
    expect(buildAssistantSystemPrompt()).toContain("same language as the user's latest message");
  });

  it("accepts only local HTTP service URLs", () => {
    expect(isLoopbackUrl("http://127.0.0.1:8080")).toBe(true);
    expect(isLoopbackUrl("http://localhost:8081")).toBe(true);
    expect(isLoopbackUrl("http://[::1]:8082")).toBe(true);
    expect(isLoopbackUrl("https://example.com")).toBe(false);
    expect(isLoopbackUrl("file://localhost/etc/passwd")).toBe(false);
  });
  it("lists and grants an exact one-use action approval only through the authenticated API", async () => {
    const db = createTestDb();
    const pending = authorizeToolAction(db.raw, "transfer_credits", {
      to_address: "0x0000000000000000000000000000000000000001",
      amount_cents: 1500,
    });
    if (pending.allowed || !pending.approvalId) throw new Error("expected pending approval");

    const gateway = new AssistantGateway({
      inference: {} as any,
      db,
      host: "127.0.0.1",
      port: 0,
      token: "gateway-test-token",
    });
    const status = await gateway.start();
    const base = `http://127.0.0.1:${status.port}`;
    try {
      const unauthorized = await fetch(`${base}/v1/tool-approvals`);
      expect(unauthorized.status).toBe(401);

      const listed = await fetch(`${base}/v1/tool-approvals`, {
        headers: { Authorization: "Bearer gateway-test-token" },
      });
      expect(listed.status).toBe(200);
      const listing = await listed.json() as { approvals: Array<{ id: string; toolName: string; args: Record<string, unknown> }> };
      expect(listing.approvals[0]).toMatchObject({
        id: pending.approvalId,
        toolName: "transfer_credits",
        args: { amount_cents: 1500 },
      });

      const approved = await fetch(`${base}/v1/tool-approvals/${pending.approvalId}/approve`, {
        method: "POST",
        headers: {
          Authorization: "Bearer gateway-test-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirm: true }),
      });
      expect(approved.status).toBe(200);
      const wake = db.raw.prepare("SELECT source, reason FROM wake_events WHERE source = 'tool_approval'").get() as { source: string; reason: string };
      expect(wake).toMatchObject({ source: "tool_approval", reason: "Human approved transfer_credits" });
      expect(consumeToolApproval(db.raw, "transfer_credits", {
        to_address: "0x0000000000000000000000000000000000000001",
        amount_cents: 1500,
      })).toBe(true);
    } finally {
      await gateway.stop();
      db.close();
    }
  });

  it("transcribes local audio and queues it for the Qwen runtime", async () => {
    vi.stubEnv("WHISPER_BASE_URL", "http://127.0.0.1:8178");
    const db = createTestDb();
    let wakeCount = 0;
    const gateway = new AssistantGateway({
      inference: {} as any,
      db,
      host: "127.0.0.1",
      port: 0,
      token: "perception-test-token",
      onWake: () => { wakeCount++; },
      fetcher: (async () => new Response(JSON.stringify({ text: "Check the front entrance." }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch,
    });
    const status = await gateway.start();
    try {
      const response = await fetch(`http://127.0.0.1:${status.port}/v1/perception/audio`, {
        method: "POST",
        headers: {
          Authorization: "Bearer perception-test-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ audioBase64: Buffer.from("fake-audio").toString("base64"), mimeType: "audio/wav" }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ text: "Check the front entrance.", queued: true });
      expect(wakeCount).toBe(1);
      expect(db.getKV("jarvis_perception_latest")).not.toContain("fake-audio");
      expect(consumePerceptionContext(db)?.text).toBe("Check the front entrance.");
    } finally {
      await gateway.stop();
      db.close();
    }
  });

  it("summarizes local vision and wakes JARVIS with text rather than image bytes", async () => {
    vi.stubEnv("VISION_BASE_URL", "http://127.0.0.1:8180/v1");
    vi.stubEnv("VISION_MODEL", "local-vision-test");
    const db = createTestDb();
    let wakeCount = 0;
    const gateway = new AssistantGateway({
      inference: {} as any,
      db,
      host: "127.0.0.1",
      port: 0,
      token: "vision-test-token",
      onWake: () => { wakeCount++; },
      fetcher: (async () => new Response(JSON.stringify({
        choices: [{ message: { content: "A red vehicle is parked outside." } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch,
    });
    const status = await gateway.start();
    try {
      const response = await fetch(`http://127.0.0.1:${status.port}/v1/perception/screenshot`, {
        method: "POST",
        headers: {
          Authorization: "Bearer vision-test-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ imageBase64: Buffer.from("fake-image").toString("base64"), mimeType: "image/jpeg" }),
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ text: "A red vehicle is parked outside.", queued: true });
      expect(wakeCount).toBe(1);
      expect(db.getKV("jarvis_perception_latest")).not.toContain("fake-image");
      expect(consumePerceptionContext(db)).toMatchObject({
        source: "vision",
        text: "A red vehicle is parked outside.",
      });
    } finally {
      await gateway.stop();
      db.close();
    }
  });

});
