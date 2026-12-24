/**
 * Streaming alone is not enough for the local brain: these are the limits around it.
 *   (1) a total wall-clock limit per streamed request (TERRY_BRAIN_MAX_GENERATION_MS);
 *   (2) max_tokens on every worker turn, capped by the contract budget;
 *   (3) aborting with an AbortSignal is an error, never a "success" with the partial text
 *       (the openai SDK ends an aborted stream quietly);
 *   (4) UND_ERR_BODY_TIMEOUT (stream stalled) counts as "brain unavailable";
 *   (5) the task watchdog ends a task stuck in an endless generation: it never stays 'running'.
 *   (6) a stream cut mid-answer (socket closed, or ended with no finish_reason) is never an answer:
 *       it is "brain unavailable" and the partial text or tool call is discarded.
 * The real openai SDK talks to a loopback stub (127.0.0.1); nothing leaves the machine.
 */
import Database from "better-sqlite3";
import { createServer, type IncomingMessage, type ServerResponse, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderRegistry } from "../inference/provider-registry.js";
import {
  BrainGenerationTimeoutError,
  BrainStreamIncompleteError,
  DEFAULT_BRAIN_MAX_GENERATION_MS,
  UnifiedInferenceClient,
  resolveBrainMaxGenerationMs,
} from "../inference/inference-client.js";
import { inferenceUnavailableReason } from "../inference/availability.js";
import { DEFAULT_WORKER_MAX_TOKENS, LocalWorkerPool, MAX_INVALID_TOOL_ARGUMENTS, resolveWorkerMaxTokens } from "../orchestration/local-worker.js";
import { ensureTaskContractTables, insertTaskContract, parseTaskContract } from "../orchestration/task-contract.js";
import { MIGRATION_V9 } from "../state/schema.js";

type Mode = "endless" | "length" | "length-tool" | "done" | "cut-socket" | "cut-end" | "bad-args" | "bad-then-good";

let server: Server;
let baseUrl = "";
let mode: Mode = "done";
const bodies: Array<Record<string, unknown>> = [];
let openStreams = 0;
let closedStreams = 0;
/** bad-then-good: the first request of the run gets broken arguments, the next ones valid ones. */
let badServed = 0;

function sse(res: ServerResponse, chunk: unknown): void {
  res.write(`data: ${JSON.stringify(chunk)}\n\n`);
}

function handle(req: IncomingMessage, res: ServerResponse): void {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    const body = JSON.parse(raw || "{}") as Record<string, unknown>;
    bodies.push(body);
    res.writeHead(200, { "content-type": "text/event-stream" });
    const delta = (d: Record<string, unknown>, finish: string | null = null) => ({
      id: "x", object: "chat.completion.chunk", created: 0, model: "stub", choices: [{ index: 0, delta: d, finish_reason: finish }],
    });
    if (mode === "done") {
      sse(res, delta({ role: "assistant", content: "listo" }));
      sse(res, delta({}, "stop"));
      res.end("data: [DONE]\n\n");
      return;
    }
    if (mode === "length") {
      sse(res, delta({ role: "assistant", content: "respuesta cort" }));
      sse(res, delta({}, "length"));
      res.end("data: [DONE]\n\n");
      return;
    }
    if (mode === "length-tool") {
      // A whole task_done call, but the answer as a whole was cut by max_tokens.
      sse(res, delta({ role: "assistant", content: null }));
      sse(res, delta({ tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "task_done", arguments: '{"summary":"391"}' } }] }));
      sse(res, delta({}, "length"));
      res.end("data: [DONE]\n\n");
      return;
    }
    if (mode === "bad-args" || mode === "bad-then-good") {
      // task_done with arguments that are not valid JSON (cut string); bad-then-good corrects it.
      const bad = mode === "bad-args" || badServed === 0;
      badServed += 1;
      const args = bad ? '{"summary": "391' : '{"summary":"391"}';
      sse(res, delta({ role: "assistant", content: null }));
      sse(res, delta({ tool_calls: [{ index: 0, id: `call_${badServed}`, type: "function", function: { name: "task_done", arguments: args } }] }));
      sse(res, delta({}, "tool_calls"));
      res.end("data: [DONE]\n\n");
      return;
    }
    if (mode === "cut-socket" || mode === "cut-end") {
      // Half a tool call, no finish_reason, no [DONE]; then the server crashes or closes early.
      sse(res, delta({ role: "assistant", content: null }));
      sse(res, delta({ tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "task_done", arguments: '{"summ' } }] }));
      if (mode === "cut-socket") setTimeout(() => res.socket?.destroy(), 50);
      else res.end();
      return;
    }
    // endless: one chunk every 50 ms until the client goes away.
    openStreams += 1;
    sse(res, delta({ role: "assistant", content: "bla" }));
    const timer = setInterval(() => sse(res, delta({ content: " bla" })), 50);
    res.on("close", () => { clearInterval(timer); closedStreams += 1; });
  });
}

function localClient(): UnifiedInferenceClient {
  vi.stubEnv("QWEN_BASE_URL", baseUrl);
  vi.stubEnv("QWEN_MODEL", "stub");
  vi.stubEnv("QWEN_REQUEST_TIMEOUT_MS", "5000");
  const registry = ProviderRegistry.fromConfig("does-not-exist.json");
  registry.configureQwenLocalOnly();
  return new UnifiedInferenceClient(registry);
}

const ask = (client: UnifiedInferenceClient, signal?: AbortSignal) =>
  client.chat({ tier: "fast", messages: [{ role: "user", content: "hola" }], ...(signal ? { signal } : {}) });

beforeAll(async () => {
  server = createServer(handle);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});
beforeEach(() => {
  bodies.length = 0;
  mode = "done";
  badServed = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("(1) total generation limit per request", () => {
  it("cuts an endless stream at TERRY_BRAIN_MAX_GENERATION_MS with BrainGenerationTimeoutError and closes the connection", async () => {
    mode = "endless";
    const closedBefore = closedStreams;
    const client = localClient();
    vi.stubEnv("TERRY_BRAIN_MAX_GENERATION_MS", "1000");
    const started = Date.now();
    const error = await ask(client).catch((e: unknown) => e);
    const elapsed = Date.now() - started;
    expect(error).toBeInstanceOf(BrainGenerationTimeoutError);
    expect((error as BrainGenerationTimeoutError).code).toBe("TERRY_BRAIN_GENERATION_TIMEOUT");
    expect(elapsed).toBeGreaterThanOrEqual(950);
    expect(elapsed).toBeLessThan(5_000);
    await vi.waitFor(() => expect(closedStreams).toBeGreaterThan(closedBefore));
    // A runaway answer is not "brain unavailable": the task fails instead of waiting for ever.
    expect(inferenceUnavailableReason(error)).toBeNull();
  });

  it("defaults to 15 min, accepts 1 s .. 60 min and ignores invalid values", () => {
    expect(resolveBrainMaxGenerationMs({})).toBe(DEFAULT_BRAIN_MAX_GENERATION_MS);
    expect(DEFAULT_BRAIN_MAX_GENERATION_MS).toBe(15 * 60_000);
    expect(resolveBrainMaxGenerationMs({ TERRY_BRAIN_MAX_GENERATION_MS: "120000" })).toBe(120_000);
    expect(resolveBrainMaxGenerationMs({ TERRY_BRAIN_MAX_GENERATION_MS: "99999999" })).toBe(60 * 60_000);
    expect(resolveBrainMaxGenerationMs({ TERRY_BRAIN_MAX_GENERATION_MS: "10" })).toBe(DEFAULT_BRAIN_MAX_GENERATION_MS);
    expect(resolveBrainMaxGenerationMs({ TERRY_BRAIN_MAX_GENERATION_MS: "x" })).toBe(DEFAULT_BRAIN_MAX_GENERATION_MS);
  });
});

describe("(3) aborting is an error, not a truncated success", () => {
  it("an AbortSignal fired mid-stream rejects with AbortError and returns no partial text", async () => {
    mode = "endless";
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 300);
    const result = await ask(localClient(), controller.signal).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    expect(result.ok).toBe(false);
    expect((result as { error: Error }).error.name).toBe("AbortError");
  });

  it("a normal stream still completes and reports finish_reason", async () => {
    const result = await ask(localClient());
    expect(result.content).toBe("listo");
    expect(result.metadata.finishReason).toBe("stop");
  });
});

describe("(4) a stalled stream (UND_ERR_BODY_TIMEOUT) is brain unavailable", () => {
  it("classifies undici's 'terminated' with cause UND_ERR_BODY_TIMEOUT, also wrapped by the client", () => {
    // Shape measured on 20/12 after 303.7 s of silence: TypeError "terminated", cause.code UND_ERR_BODY_TIMEOUT.
    const stalled = Object.assign(new TypeError("terminated"), {
      cause: Object.assign(new Error("Body Timeout Error"), { code: "UND_ERR_BODY_TIMEOUT" }),
    });
    expect(inferenceUnavailableReason(stalled)).toBe("timeout (UND_ERR_BODY_TIMEOUT)");
    const wrapped = new Error("All providers failed for tier 'fast'", { cause: stalled });
    expect(inferenceUnavailableReason(wrapped)).toBe("timeout (UND_ERR_BODY_TIMEOUT)");
  });
});

describe("(6) a stream cut mid-answer is brain unavailable, never a partial answer", () => {
  it("server closes the socket mid tool-call: rejects, classified as stream cut (UND_ERR_SOCKET)", async () => {
    mode = "cut-socket";
    const error = await ask(localClient()).then(() => null, (e: unknown) => e);
    expect(error).not.toBeNull();
    expect(inferenceUnavailableReason(error)).toBe("stream cut (UND_ERR_SOCKET)");
  });

  it("stream ends cleanly without finish_reason: rejects with BrainStreamIncompleteError, no partial tool call", async () => {
    mode = "cut-end";
    const error = await ask(localClient()).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(BrainStreamIncompleteError);
    expect(inferenceUnavailableReason(error)).toBe("stream cut (TERRY_BRAIN_STREAM_INCOMPLETE)");
    expect(inferenceUnavailableReason(new Error("All providers failed for tier 'fast'", { cause: error }))).toBe("stream cut (TERRY_BRAIN_STREAM_INCOMPLETE)");
  });
});

// ─── Worker side ─────────────────────────────────────────────────

function makeDb(): Database.Database {
  const raw = new Database(":memory:");
  raw.exec(MIGRATION_V9);
  raw.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))");
  raw.exec("CREATE TABLE IF NOT EXISTS wake_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT DEFAULT '{}', consumed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))");
  raw.prepare("INSERT INTO goals (id,title,description,status,created_at) VALUES ('g','g','d','active',datetime('now'))").run();
  ensureTaskContractTables(raw);
  return raw;
}

describe("worker: (2) max_tokens, (5) watchdog and cancellation", () => {
  let dir: string;
  let db: Database.Database;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "brain-limits-"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    db = makeDb();
  });
  afterEach(async () => {
    db.close();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  const start = (id: string, opts: { contract?: Record<string, unknown>; timeoutMs?: number } = {}) => {
    db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at) VALUES (?, 'g', ?, 'd', 'assigned', 'generalist', datetime('now'))").run(id, id);
    if (opts.contract) insertTaskContract(db, id, parseTaskContract(opts.contract)!);
    const pool = new LocalWorkerPool({ db: db as any, inference: localClient() as any, conway: {} as any, workerId: "lim" } as any);
    pool.spawn({ id, title: id, description: "d", goalId: "g", agentRole: "generalist", status: "assigned", dependencies: [],
      metadata: opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {} } as any);
    return pool;
  };
  const row = (id: string) => {
    const r = db.prepare("SELECT status, result FROM task_graph WHERE id = ?").get(id) as { status: string; result: string | null };
    return { status: r.status, result: r.result ? JSON.parse(r.result) : null };
  };

  it("(2) sends max_tokens on every worker turn: default 4096, env override, capped by the contract budget", async () => {
    await start("mt-default").waitForIdle();
    expect(bodies.at(-1)?.max_tokens).toBe(DEFAULT_WORKER_MAX_TOKENS);
    expect(DEFAULT_WORKER_MAX_TOKENS).toBe(4096);

    vi.stubEnv("TERRY_WORKER_MAX_TOKENS", "1024");
    await start("mt-env").waitForIdle();
    expect(bodies.at(-1)?.max_tokens).toBe(1024);

    vi.stubEnv("TERRY_WORKER_MAX_TOKENS", "");
    await start("mt-contract", { contract: { budget: { maxTokens: 700, maxMinutes: 5 } } }).waitForIdle();
    expect(bodies.at(-1)?.max_tokens).toBe(700);

    expect(resolveWorkerMaxTokens({ TERRY_WORKER_MAX_TOKENS: "10" })).toBe(4096);
    expect(resolveWorkerMaxTokens({ TERRY_WORKER_MAX_TOKENS: "999999" })).toBe(32_768);
  });

  it("(2) an answer cut by max_tokens (finish_reason length) is never stored as the result", async () => {
    mode = "length";
    await start("cut").waitForIdle();
    const { status, result } = row("cut");
    expect(status).not.toBe("completed");
    expect(result.success).toBe(false);
    expect(result.failureReason).toBe("inference_error");
    expect(result.output).toMatch(/cut by max_tokens/);
  });

  it("(2) a cut answer's task_done never runs; each cut spends a retry and, used up, the task ends failed", async () => {
    mode = "length-tool";
    const pool = start("cut-retries");
    await pool.waitForIdle();
    const maxRetries = (db.prepare("SELECT max_retries AS m FROM task_graph WHERE id = 'cut-retries'").get() as { m: number }).m;
    const requestsBefore = bodies.length;
    // Every new attempt the scheduler would make: back to 'assigned' and spawned again.
    for (let attempt = 1; attempt <= maxRetries && row("cut-retries").status === "pending"; attempt++) {
      db.prepare("UPDATE task_graph SET status = 'assigned' WHERE id = 'cut-retries'").run();
      pool.spawn({ id: "cut-retries", title: "cut-retries", description: "d", goalId: "g", agentRole: "generalist", status: "assigned", dependencies: [], metadata: {} } as any);
      await pool.waitForIdle();
    }
    const { status, result } = row("cut-retries");
    const retryCount = (db.prepare("SELECT retry_count AS r FROM task_graph WHERE id = 'cut-retries'").get() as { r: number }).r;
    expect(status).toBe("failed");
    expect(retryCount).toBe(maxRetries);
    expect(result.success).toBe(false);
    expect(result.failureReason).toBe("inference_error");
    expect(result.output).toMatch(/cut by max_tokens/);
    expect(JSON.stringify(result)).not.toContain("391");
    // One request per attempt: no loop inside an attempt, nothing after the last one.
    expect(bodies.length - requestsBefore).toBe(maxRetries);
  });

  it("invalid tool arguments: not executed, the model gets the error and its corrected call completes the task", async () => {
    mode = "bad-then-good";
    await start("bad-then-good").waitForIdle();
    const { status, result } = row("bad-then-good");
    expect(status).toBe("completed");
    expect(result.output).toContain("391");
    // The second request carried the rejection as the tool result of the first call.
    const second = JSON.stringify(bodies.at(-1)?.messages ?? []);
    expect(second).toContain("INVALID_TOOL_ARGUMENTS");
    expect(second).toContain("NOT executed");
  });

  it("invalid tool arguments: each one spends a correction; used up, the task ends failed with the reason", async () => {
    mode = "bad-args";
    const requestsBefore = bodies.length;
    await start("bad-args").waitForIdle();
    const { status, result } = row("bad-args");
    expect(status).toBe("failed");
    expect(result.success).toBe(false);
    expect(result.failureReason).toBe("inference_error");
    expect(result.output).toMatch(new RegExp(`^invalid_tool_arguments: task_done .* ${MAX_INVALID_TOOL_ARGUMENTS} times \\(limit ${MAX_INVALID_TOOL_ARGUMENTS}\\)`));
    expect(JSON.stringify(result)).not.toContain('"391"');
    // Exactly one request per allowed attempt: no loop.
    expect(bodies.length - requestsBefore).toBe(MAX_INVALID_TOOL_ARGUMENTS);
  });

  it("(5) legacy task in an endless generation: the watchdog ends it at its timeout, mid-turn, not left 'running'", async () => {
    mode = "endless";
    const closedBefore = closedStreams;
    const started = Date.now();
    const pool = start("stuck-legacy", { timeoutMs: 800 });
    await pool.waitForIdle();
    const elapsed = Date.now() - started;
    const { status, result } = row("stuck-legacy");
    expect(status).not.toBe("running");
    expect(["pending", "failed"]).toContain(status); // legacy timeout keeps its retry, as before
    expect(result.failureReason).toBe("timeout");
    expect(result.output).toMatch(/watchdog, during inference/);
    expect(elapsed).toBeLessThan(5_000);
    await vi.waitFor(() => expect(closedStreams).toBeGreaterThan(closedBefore));
  });

  it("(5) contract task in an endless generation: budget.maxMinutes ends it as budget_exceeded, no retry", async () => {
    mode = "endless";
    const pool = start("stuck-contract", { contract: { budget: { maxTokens: 50_000, maxMinutes: 0.02 } } }); // 1.2 s
    await pool.waitForIdle();
    const { status, result } = row("stuck-contract");
    expect(status).toBe("failed");
    expect(result.failureReason).toBe("budget_exceeded");
    expect(result.output).toMatch(/watchdog/);
  });

  it("(5) cancelTask stops a running task mid-generation: failed as aborted, no retry", async () => {
    mode = "endless";
    const pool = start("cancel-me");
    await vi.waitFor(() => expect(row("cancel-me").status).toBe("running"));
    await vi.waitFor(() => expect(bodies.length).toBeGreaterThan(0));
    expect(pool.cancelTask("cancel-me")).toBe(1);
    await pool.waitForIdle();
    const { status, result } = row("cancel-me");
    expect(status).toBe("failed");
    expect(result.failureReason).toBe("aborted");
  });
});
