import { describe, expect, it } from "vitest";
import { buildAssistantSystemPrompt, isLoopbackUrl, AssistantGateway } from "../assistant/gateway.js";
import { authorizeToolAction, consumeToolApproval } from "../agent/tool-authorization.js";
import { createTestDb } from "./mocks.js";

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

});
