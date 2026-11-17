import { describe, expect, it, vi } from "vitest";
import { createSupabaseSharedMemoryStore } from "../../memory/shared-memory.js";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("Supabase shared memory adapter", () => {
  it("writes project-scoped records without leaking credentials into the URL", async () => {
    const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response([{
      id: "memory-1",
      project_id: "terrackia",
      agent_id: "qwen-builder",
      kind: "decision",
      memory_key: "approval-gate",
      content: "External actions require human approval.",
      source: "project-policy",
      confidence: 1,
      metadata: {},
      created_at: "2026-11-17T00:00:00.000Z",
      expires_at: null,
    }]));
    const store = createSupabaseSharedMemoryStore({
      url: "https://example.supabase.co",
      serviceRoleKey: "test-secret",
      fetcher,
    });

    const saved = await store.write({
      projectId: "terrackia",
      agentId: "qwen-builder",
      kind: "decision",
      key: "approval-gate",
      content: "External actions require human approval.",
      source: "project-policy",
    });

    expect(saved.projectId).toBe("terrackia");
    expect(saved.agentId).toBe("qwen-builder");
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toContain("/rest/v1/agent_memory");
    expect(String(url)).not.toContain("test-secret");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-secret");
    expect(String(init?.body)).toContain('"project_id":"terrackia"');
  });

  it("searches only within the requested project namespace", async () => {
    const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response([]));
    const store = createSupabaseSharedMemoryStore({
      url: "https://example.supabase.co",
      serviceRoleKey: "test-secret",
      fetcher,
    });

    await store.search("terrackia", "approval gate", 7);
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toContain("/rest/v1/rpc/search_agent_memory");
    expect(String(init?.body)).toContain('"p_project_id":"terrackia"');
    expect(String(init?.body)).toContain('"p_limit":7');
  });

  it("rejects insecure remote endpoints and invalid writes before network access", async () => {
    expect(() => createSupabaseSharedMemoryStore({
      url: "http://remote.example",
      serviceRoleKey: "test-secret",
    })).toThrow(/HTTPS/);

    const fetcher = vi.fn(async () => response([]));
    const store = createSupabaseSharedMemoryStore({
      url: "https://example.supabase.co",
      serviceRoleKey: "test-secret",
      fetcher,
    });
    await expect(store.write({
      projectId: "terrackia",
      agentId: "worker",
      kind: "fact",
      key: "empty",
      content: "   ",
      source: "test",
    })).rejects.toThrow(/cannot be empty/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not expose remote response bodies in errors", async () => {
    const fetcher = vi.fn(async () => new Response("sensitive provider echo", { status: 403 }));
    const store = createSupabaseSharedMemoryStore({
      url: "https://example.supabase.co",
      serviceRoleKey: "test-secret",
      fetcher,
    });
    let message = "";
    try {
      await store.search("terrackia", "private text");
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("HTTP 403");
    expect(message).not.toContain("sensitive provider echo");
  });
});
