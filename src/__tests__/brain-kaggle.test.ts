/**
 * E3.4: brain-kaggle profile (tests and evaluation only). No real network: fetch is replaced by a mock.
 *   - one remote provider, cost 0, nothing else enabled and no local fallback;
 *   - when Kaggle does not answer, the task goes back to pending with inference_unavailable (E3.3);
 *   - the key goes only to the remote host as a Bearer header and never appears in logs or errors.
 */
import type BetterSqlite3 from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkBrainModel, resolveBrainConfig } from "../inference/brain-config.js";
import { UnifiedInferenceClient } from "../inference/inference-client.js";
import { registerLocalFallbacks } from "../inference/local-fallback.js";
import { KAGGLE_BRAIN_PROVIDER_ID, ProviderRegistry } from "../inference/provider-registry.js";
import { LocalWorkerPool } from "../orchestration/local-worker.js";
import { MIGRATION_V4 } from "../state/schema.js";
import { createInMemoryDb as createBaseDb } from "./orchestration/test-db.js";

const MODEL = "terry-brain";
const REMOTE_HOST = "qwen-test.example.org";
const KEY = "kaggle-test-key-not-real-1234";
/** The real closed list is empty (task 6): tests inject the test host. */
const ALLOW = { allowedRemoteHosts: [REMOTE_HOST] };
const KAGGLE_ENV = {
  TERRY_BRAIN_PROFILE: "kaggle",
  TERRY_BRAIN_MODEL: MODEL,
  TERRY_BRAIN_REMOTE_URL: `https://${REMOTE_HOST}`,
  TERRY_BRAIN_REMOTE_API_KEY: KEY,
};

/** Everything written to stdout/stderr during a test (the logger writes JSON lines to stdout). */
let written: string[] = [];
beforeEach(() => {
  written = [];
  const capture = (chunk: unknown) => { written.push(String(chunk)); return true; };
  vi.spyOn(process.stdout, "write").mockImplementation(capture as any);
  vi.spyOn(process.stderr, "write").mockImplementation(capture as any);
  vi.stubEnv("TERRY_BRAIN_REMOTE_API_KEY", KEY); // the OpenAI client reads the key from process.env
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function kaggleRegistry(): ProviderRegistry {
  const registry = ProviderRegistry.fromConfig("does-not-exist.json");
  expect(registry.configureBrain(KAGGLE_ENV, ALLOW)).toBe("kaggle");
  return registry;
}

describe("brain-kaggle: a single remote provider, no fallback", () => {
  it("routes every tier to the one Kaggle provider at cost 0; local and paid providers stay disabled", () => {
    const registry = kaggleRegistry();
    expect(registry.listConfiguredProviders()).toEqual([
      { id: KAGGLE_BRAIN_PROVIDER_ID, baseUrl: `https://${REMOTE_HOST}/v1`, modelId: MODEL },
    ]);
    for (const tier of ["reasoning", "fast", "cheap"] as const) {
      const candidates = registry.resolveCandidates(tier);
      expect(candidates.map((c) => c.provider.id)).toEqual([KAGGLE_BRAIN_PROVIDER_ID]);
      expect([candidates[0].model.costPerInputToken, candidates[0].model.costPerOutputToken]).toEqual([0, 0]);
    }
  });

  it("refuses local fallbacks (LOCAL_LLM_FALLBACKS has no effect on brain-kaggle)", () => {
    const registry = kaggleRegistry();
    expect(registry.isLocalOnly()).toBe(false);
    expect(() => registry.addLocalFallbackProvider("local-fallback-1", "http://127.0.0.1:8081/v1", MODEL)).toThrow(/local-only/);
    expect(() => registerLocalFallbacks(registry, [{ baseUrl: "http://127.0.0.1:8081/v1", model: MODEL }])).toThrow(/local-only/);
  });

  it("the default profile is still brain-local (kaggle is off unless TERRY_BRAIN_PROFILE=kaggle)", () => {
    const registry = ProviderRegistry.fromConfig("does-not-exist.json");
    const { TERRY_BRAIN_PROFILE: _off, ...withoutProfile } = KAGGLE_ENV;
    expect(registry.configureBrain(withoutProfile)).toBe("local");
    expect(registry.listConfiguredProviders().map((p) => p.id)).toEqual(["local"]);
  });
});

describe("brain-kaggle: the key only travels to the remote host", () => {
  it("startup model check sends the Bearer key to <remote>/v1/models and nowhere else", async () => {
    const calls: Array<{ url: string; auth: string | undefined }> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push({ url, auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
      if (url.endsWith("/v1/models")) return new Response(JSON.stringify({ data: [{ id: MODEL }] }), { status: 200 });
      return new Response("{}", { status: 404 });
    }) as unknown as typeof fetch;
    const check = await checkBrainModel(resolveBrainConfig(KAGGLE_ENV, ALLOW), { fetchImpl, env: KAGGLE_ENV });
    expect(check.status).toBe("ok");
    expect(calls.map((c) => c.url)).toEqual([`https://${REMOTE_HOST}/v1/models`, `https://${REMOTE_HOST}/props`]);
    expect(calls.every((c) => c.auth === `Bearer ${KEY}`)).toBe(true);
  });

  it("inference requests go to the remote host with the Bearer key", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: any, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.url;
      seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
      return new Response(JSON.stringify({
        id: "x", object: "chat.completion", created: 0, model: MODEL,
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const client = new UnifiedInferenceClient(kaggleRegistry());
    const result = await client.chat({ tier: "fast", messages: [{ role: "user", content: "hola" }] } as any);
    expect(result.content).toBe("ok");
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe(`https://${REMOTE_HOST}/v1/chat/completions`);
    expect(seen[0].auth).toBe(`Bearer ${KEY}`);
  });
});

function createInMemoryDb(): BetterSqlite3.Database {
  const db = createBaseDb();
  db.exec(MIGRATION_V4);
  return db;
}

describe("brain-kaggle unreachable: the task waits (E3.3), never falls back", () => {
  it("fetch failed on every attempt => task back to pending with inference_unavailable, no retry consumed", async () => {
    const fetchMock = vi.fn(async () => { throw new TypeError("fetch failed"); });
    vi.stubGlobal("fetch", fetchMock);
    const unified = new UnifiedInferenceClient(kaggleRegistry());
    const db = createInMemoryDb();
    db.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES ('g', 'g', 'd', 'active', datetime('now'))").run();
    db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at) VALUES ('t1', 'g', 't', 'd', 'assigned', 'generalist', datetime('now'))").run();
    const pool = new LocalWorkerPool({
      db, inference: unified as any, conway: {} as any, workerId: "w", autonomyMode: "supervised", brainCooldownMs: 0,
    });
    pool.spawn({ id: "t1", title: "t", description: "d", goalId: "g", agentRole: "generalist", dependencies: [], metadata: { timeoutMs: 30_000 } } as any);
    await pool.waitForIdle();

    const row = db.prepare("SELECT status, retry_count AS retryCount, result FROM task_graph WHERE id = 't1'").get() as
      { status: string; retryCount: number; result: string };
    expect(row.status).toBe("pending");
    expect(row.retryCount).toBe(0);
    expect(JSON.parse(row.result).output).toMatch(/^inference_unavailable: /);
    // Only the Kaggle host was tried (one request plus the client's single retry); never loopback.
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(2);
    for (const [input] of fetchMock.mock.calls as any[]) {
      const url = typeof input === "string" ? input : input.url;
      expect(new URL(url).hostname).toBe(REMOTE_HOST);
    }
    // The key never appears in the task row or in anything logged.
    expect(JSON.stringify(row)).not.toContain(KEY);
    expect(written.join("")).toContain("inference_unavailable"); // the capture really saw the worker's logs
    expect(written.join("")).not.toContain(KEY);
  }, 20_000);
});
