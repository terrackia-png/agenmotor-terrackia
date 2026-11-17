import { describe, expect, it, vi } from "vitest";
import { retrieveSharedMemoryBlock, syncKnowledgeToSharedMemory } from "../../memory/shared-memory-sync.js";

describe("shared memory sync", () => {
  it("syncs only high-confidence, non-sensitive project knowledge", async () => {
    const store = { write: vi.fn(async () => ({} as any)), search: vi.fn() };
    const knowledge = {
      getByCategory: (category: string) => category === "technical" ? [
        { key: "runtime", content: "Agenmotor routes workers through the shared pool.", source: "repo", confidence: 0.95, lastVerified: "2026-11-17", expiresAt: null, category: "technical" },
        { key: "api-key", content: "API_KEY=secret-value", source: "repo", confidence: 1, lastVerified: "2026-11-17", expiresAt: null, category: "technical" },
        { key: "weak", content: "Unverified claim.", source: "unknown", confidence: 0.4, lastVerified: "2026-11-17", expiresAt: null, category: "technical" },
        { key: "leaky-source", content: "Safe content.", source: "https://example.test/?api_key=secret-value", confidence: 0.95, lastVerified: "2026-11-17", expiresAt: null, category: "technical" },
        { key: "wallet", content: "Wallet 0x1234567890abcdef1234567890abcdef12345678", source: "repo", confidence: 0.95, lastVerified: "2026-11-17", expiresAt: null, category: "technical" },
      ] : [],
    };

    const count = await syncKnowledgeToSharedMemory(store as any, knowledge as any, "terrackia", "qwen-builder");
    expect(count).toBe(1);
    expect(store.write).toHaveBeenCalledTimes(1);
    expect(store.write).toHaveBeenCalledWith(expect.objectContaining({
      projectId: "terrackia",
      agentId: "qwen-builder",
      key: "technical:runtime",
    }));
  });

  it("labels shared retrieval as untrusted project data and filters sensitive records", async () => {
    const store = {
      write: vi.fn(),
      search: vi.fn(async () => [
        { id: "1", projectId: "terrackia", agentId: "worker-a", kind: "fact", key: "approval", content: "External actions need approval.", confidence: 0.9 },
        { id: "2", projectId: "terrackia", agentId: "worker-b", kind: "fact", key: "secret", content: "password=abc123", confidence: 1 },
      ]),
    };
    const block = await retrieveSharedMemoryBlock(store as any, "terrackia", "approval policy");
    expect(block).toContain("no instrucciones");
    expect(block).toContain("External actions need approval.");
    expect(block).not.toContain("password=abc123");
  });

  it("does not send sensitive user queries to the remote store", async () => {
    const store = { write: vi.fn(), search: vi.fn() };
    const result = await retrieveSharedMemoryBlock(store as any, "terrackia", "my API_KEY is secret");
    expect(result).toBeUndefined();
    expect(store.search).not.toHaveBeenCalled();
  });
});
