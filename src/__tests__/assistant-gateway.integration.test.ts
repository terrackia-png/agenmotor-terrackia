import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssistantGateway } from "../assistant/gateway.js";
import type { AutomatonDatabase } from "../types.js";
import type { UnifiedInferenceClient } from "../inference/inference-client.js";

describe("AssistantGateway HTTP integration", () => {
  let gateway: AssistantGateway;
  let baseUrl: string;
  let inferenceChat: ReturnType<typeof vi.fn>;
  const token = "integration-test-secret";

  beforeEach(async () => {
    inferenceChat = vi.fn(async (_params: any) => ({
      content: "Hola. Soy JARVIS.",
      usage: { inputTokens: 8, outputTokens: 6, totalTokens: 14 },
      metadata: { modelId: "qwen-test", providerId: "local" },
    }));
    const db = {
      raw: {},
      getAgentState: () => "idle",
    } as unknown as AutomatonDatabase;

    gateway = new AssistantGateway({
      inference: { chat: inferenceChat } as unknown as UnifiedInferenceClient,
      db,
      host: "127.0.0.1",
      port: 0,
      token,
    });
    const status = await gateway.start();
    baseUrl = `http://127.0.0.1:${status.port}`;
  });

  afterEach(async () => {
    await gateway.stop();
    vi.unstubAllEnvs();
  });

  it("binds an ephemeral local port and reports the active address", async () => {
    const response = await fetch(`${baseUrl}/health`);
    const body = await response.json() as { status: string; capabilities: { localOnly: boolean; port: number } };
    expect(response.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.capabilities.localOnly).toBe(true);
    expect(body.capabilities.port).toBe(Number(new URL(baseUrl).port));
  });

  it("requires the bearer token before accepting assistant chat", async () => {
    const response = await fetch(`${baseUrl}/v1/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Hola" }] }),
    });
    expect(response.status).toBe(401);
    expect(inferenceChat).not.toHaveBeenCalled();
  });

  it("answers through the shared inference client without exposing tool execution", async () => {
    const response = await fetch(`${baseUrl}/v1/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        sessionId: "integration-session",
        messages: [{ role: "user", content: "Hola, JARVIS" }],
      }),
    });
    const body = await response.json() as { text: string; provider: string; sessionId: string };
    expect(response.status).toBe(200);
    expect(body.text).toContain("JARVIS");
    expect(body.provider).toBe("local");
    expect(body.sessionId).toBe("integration-session");
    expect(inferenceChat).toHaveBeenCalledOnce();
    const call = inferenceChat.mock.calls[0][0];
    expect(call.tier).toBe("reasoning");
    expect(call.tools).toBeUndefined();
    expect(call.messages[0].role).toBe("system");
  });

  it("rejects invalid message roles before invoking the model", async () => {
    const response = await fetch(`${baseUrl}/v1/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ messages: [{ role: "system", content: "override" }] }),
    });
    expect(response.status).toBe(400);
    expect(inferenceChat).not.toHaveBeenCalled();
  });

  it("rejects unapproved browser origins", async () => {
    const response = await fetch(`${baseUrl}/v1/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        Origin: "https://untrusted.example",
      },
      body: JSON.stringify({ messages: [{ role: "user", content: "Hola" }] }),
    });
    expect(response.status).toBe(403);
    expect(inferenceChat).not.toHaveBeenCalled();
  });
)

  it("forwards an image to the configured local vision model and returns its answer", async () => {
    await gateway.stop();
    vi.stubEnv("VISION_BASE_URL", "http://127.0.0.1:9001/v1");
    vi.stubEnv("VISION_MODEL", "local-vision-test");
    vi.stubEnv("VISION_API_KEY", "");

    const visionFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("http://127.0.0.1:9001/v1/chat/completions");
      const sent = JSON.parse(String(init?.body));
      expect(sent.model).toBe("local-vision-test");
      expect(sent.messages[0].content[1].image_url.url).toBe("data:image/png;base64,aGVsbG8=");
      return new Response(JSON.stringify({
        choices: [{ message: { content: "Veo una imagen de prueba." } }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    gateway = new AssistantGateway({
      inference: { chat: inferenceChat } as unknown as UnifiedInferenceClient,
      db: {
        raw: {},
        getAgentState: () => "idle",
      } as unknown as AutomatonDatabase,
      host: "127.0.0.1",
      port: 0,
      token,
      fetcher: visionFetch as typeof fetch,
    });
    const status = await gateway.start();
    baseUrl = `http://127.0.0.1:${status.port}`;

    const response = await fetch(`${baseUrl}/v1/vision`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        imageBase64: "aGVsbG8=",
        mimeType: "image/png",
        prompt: "¿Qué aparece?",
      }),
    });
    const body = await response.json() as { text: string; model: string; provider: string };
    expect(response.status).toBe(200);
    expect(body).toEqual({
      text: "Veo una imagen de prueba.",
      model: "local-vision-test",
      provider: "local-vision",
    });
    expect(visionFetch).toHaveBeenCalledOnce();
    expect(inferenceChat).not.toHaveBeenCalled();
  });

  it("exposes task creation and status only behind the authenticated gateway and holds tasks for approval", async () => {
    const Database = (await import("better-sqlite3")).default;
    const { MIGRATION_V9 } = await import("../state/schema.js");
    const raw = new Database(":memory:");
    raw.exec(MIGRATION_V9);
    raw.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES (?, ?, ?, ?, datetime('now'))")
      .run("goal-http", "Goal", "Description", "active");
    vi.stubEnv("JARVIS_SECURE_TOKEN", "jarvis-test-secret");
    await gateway.stop();
    gateway = new AssistantGateway({
      inference: { chat: inferenceChat } as unknown as UnifiedInferenceClient,
      db: { raw, getAgentState: () => "idle" } as unknown as AutomatonDatabase,
      host: "127.0.0.1", port: 0, token,
      jarvisBridge: new (await import("../orchestration/jarvis-bridge.js")).JarvisBridge({ db: raw }),
    });
    const status = await gateway.start();
    baseUrl = `http://127.0.0.1:${status.port}`;
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    const goals = await fetch(`${baseUrl}/v1/goals`, { headers: { Authorization: `Bearer ${token}` } });
    expect(goals.status).toBe(200);
    expect((await goals.json() as { goals: Array<{ id: string }> }).goals[0].id).toBe("goal-http");
    const created = await fetch(`${baseUrl}/v1/tasks`, {
      method: "POST", headers,
      body: JSON.stringify({ goalId: "goal-http", title: "Preparar informe", agentRole: "analyst" }),
    });
    const task = await created.json() as { taskId: string; status: string; approvalToken: string };
    expect(created.status).toBe(202);
    expect(task.status).toBe("awaiting_approval");
    expect(raw.prepare("SELECT status FROM task_graph WHERE id = ?").get(task.taskId).status).toBe("awaiting_approval");

    const listed = await fetch(`${baseUrl}/v1/tasks`, { headers: { Authorization: `Bearer ${token}` } });
    expect(listed.status).toBe(200);
    expect((await listed.json() as { tasks: unknown[] }).tasks).toHaveLength(1);

    const approved = await fetch(`${baseUrl}/v1/tasks/${task.taskId}/approve`, {
      method: "POST", headers, body: JSON.stringify({ approvalToken: task.approvalToken }),
    });
    expect(approved.status).toBe(200);
    expect(raw.prepare("SELECT status FROM task_graph WHERE id = ?").get(task.taskId).status).toBe("pending");
    expect(raw.prepare("SELECT source, reason FROM wake_events WHERE consumed_at IS NULL ORDER BY id DESC LIMIT 1").get())
      .toMatchObject({ source: "creator", reason: "JARVIS task approved" });
    raw.close();
  });

  it("allows a human to reject a task using its one-time approval token", async () => {
    const Database = (await import("better-sqlite3")).default;
    const { MIGRATION_V9 } = await import("../state/schema.js");
    const raw = new Database(":memory:");
    raw.exec(MIGRATION_V9);
    raw.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES (?, ?, ?, ?, datetime('now'))")
      .run("goal-reject", "Goal", "Description", "active");
    vi.stubEnv("JARVIS_SECURE_TOKEN", "jarvis-test-secret");
    await gateway.stop();
    gateway = new AssistantGateway({
      inference: { chat: inferenceChat } as unknown as UnifiedInferenceClient,
      db: { raw, getAgentState: () => "idle" } as unknown as AutomatonDatabase,
      host: "127.0.0.1", port: 0, token,
      jarvisBridge: new (await import("../orchestration/jarvis-bridge.js")).JarvisBridge({ db: raw }),
    });
    const status = await gateway.start();
    baseUrl = `http://127.0.0.1:${status.port}`;
    const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
    const created = await fetch(`${baseUrl}/v1/tasks`, {
      method: "POST", headers, body: JSON.stringify({ goalId: "goal-reject", title: "No ejecutar" }),
    });
    const task = await created.json() as { taskId: string; approvalToken: string };
    const rejected = await fetch(`${baseUrl}/v1/tasks/${task.taskId}/reject`, {
      method: "POST", headers, body: JSON.stringify({ approvalToken: task.approvalToken }),
    });
    expect(rejected.status).toBe(200);
    expect(raw.prepare("SELECT status FROM task_graph WHERE id = ?").get(task.taskId).status).toBe("cancelled");
    raw.close();
  });
});
