import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AssistantGateway } from "../assistant/gateway.js";
import { TerryBridge } from "../orchestration/terry-bridge.js";
import type { AutomatonDatabase } from "../types.js";
import type { UnifiedInferenceClient } from "../inference/inference-client.js";
import worker from "../../cloudflare/terry-bridge/src/index.ts";

describe("TERRY task approval isolation with temporary SQLite", () => {
  let gateway: AssistantGateway | undefined;
  let raw: any;
  let directory: string | undefined;
  const apiToken = "terry-temp-sqlite-api-token";
  const secureToken = "terry-temp-sqlite-secure-token";
  const bridgeToken = "terry-temp-sqlite-bridge-token";

  afterEach(async () => {
    await gateway?.stop();
    raw?.close();
    if (directory) await rm(directory, { recursive: true, force: true });
    vi.unstubAllEnvs();
    gateway = undefined;
    raw = undefined;
    directory = undefined;
  });

  it("creates a 202 awaiting_approval task and leaves its SQLite row unchanged without human approval", async () => {
    directory = await mkdtemp(join(tmpdir(), "terry-approval-isolated-"));
    const Database = (await import("better-sqlite3")).default;
    const { MIGRATION_V9 } = await import("../state/schema.js");
    raw = new Database(join(directory, "terry-test.sqlite"));
    raw.exec(MIGRATION_V9);
    raw.exec(`
      CREATE TABLE IF NOT EXISTS wake_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT NOT NULL,
        reason TEXT NOT NULL,
        payload TEXT DEFAULT '{}',
        consumed_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
    raw.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES (?, ?, ?, ?, datetime('now'))")
      .run("goal-temp-approval", "Temporary approval test", "Isolated test only", "active");
    vi.stubEnv("TERRY_SECURE_TOKEN", secureToken);

    gateway = new AssistantGateway({
      inference: { chat: vi.fn() } as unknown as UnifiedInferenceClient,
      db: { raw, getAgentState: () => "idle" } as unknown as AutomatonDatabase,
      host: "127.0.0.1", port: 0, token: apiToken,
      terryBridge: new TerryBridge({ db: raw }),
      onWake: () => { throw new Error("No wake is allowed before human approval"); },
    });
    const status = await gateway.start();
    const base = `http://127.0.0.1:${status.port}`;
    const headers = { "content-type": "application/json", authorization: `Bearer ${apiToken}` };

    const created = await fetch(`${base}/v1/tasks`, {
      method: "POST", headers,
      body: JSON.stringify({ goalId: "goal-temp-approval", title: "Hold until human approval" }),
    });
    const payload = await created.json() as { taskId: string; status: string; approvalToken?: string };
    expect(created.status).toBe(202);
    expect(payload.status).toBe("awaiting_approval");
    expect(payload.taskId).toMatch(/^task_/);
    expect(payload.approvalToken).toBeTruthy();

    const select = raw.prepare("SELECT * FROM task_graph WHERE id = ?");
    const before = select.get(payload.taskId);
    expect(before.status).toBe("awaiting_approval");
    const wakeCountBefore = (raw.prepare("SELECT COUNT(*) AS count FROM wake_events").get() as { count: number }).count;

    await new Promise((resolve) => setTimeout(resolve, 30));

    const after = select.get(payload.taskId);
    const wakeCountAfter = (raw.prepare("SELECT COUNT(*) AS count FROM wake_events").get() as { count: number }).count;
    expect(after).toEqual(before);
    expect(after.status).toBe("awaiting_approval");
    expect(wakeCountAfter).toBe(wakeCountBefore);

    const detail = await fetch(`${base}/v1/tasks/${payload.taskId}`, { headers: { authorization: `Bearer ${apiToken}` } });
    expect(detail.status).toBe(200);
    expect((await detail.json() as any).task.status).toBe("awaiting_approval");

    const list = await fetch(`${base}/v1/tasks`, { headers: { authorization: `Bearer ${apiToken}` } });
    expect(list.status).toBe(200);
    expect((await list.json() as any).tasks.some((task: any) => task.id === payload.taskId && task.status === "awaiting_approval")).toBe(true);

    const namespace = { idFromName: vi.fn(() => "relay-id"), get: vi.fn() };
    const env = { TERRY_BRIDGE_TOKEN: bridgeToken, TERRY_RELAY: namespace } as any;
    for (const action of ["approve", "reject"]) {
      const blocked = await worker.fetch(new Request(`https://relay.example/v1/tasks/${payload.taskId}/${action}`, {
        method: "POST",
        headers: { authorization: `Bearer ${bridgeToken}`, "content-type": "application/json" },
        body: JSON.stringify({ approvalToken: payload.approvalToken }),
      }), env);
      expect(blocked.status).toBe(404);
    }
    for (const path of ["/v1/wallet", "/v1/payments", "/v1/transfers", "/v1/finance"]) {
      const blocked = await worker.fetch(new Request(`https://relay.example${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${bridgeToken}`, "content-type": "application/json" },
        body: "{}",
      }), env);
      expect(blocked.status).toBe(404);
    }
    expect(namespace.get).not.toHaveBeenCalled();
    expect(select.get(payload.taskId).status).toBe("awaiting_approval");
  });
});
