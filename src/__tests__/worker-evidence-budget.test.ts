/**
 * E4.2 (C3: evidence and failureReason) and the E4.1 budget / executionScope as the worker applies them.
 */
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalWorkerPool, SCOPE_TOOLS } from "../orchestration/local-worker.js";
import { ensureTaskContractTables, insertTaskContract, parseTaskContract } from "../orchestration/task-contract.js";
import { normalizeTaskResult } from "../orchestration/task-graph.js";
import { MIGRATION_V9 } from "../state/schema.js";

type Step = { tool?: string; args?: Record<string, unknown>; content?: string; tokens?: number; delayMs?: number; throws?: Error };

function makeDb(): Database.Database {
  const raw = new Database(":memory:");
  raw.exec(MIGRATION_V9);
  raw.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))");
  raw.exec("CREATE TABLE IF NOT EXISTS wake_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT DEFAULT '{}', consumed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))");
  raw.prepare("INSERT INTO goals (id,title,description,status,created_at) VALUES ('g','g','d','active',datetime('now'))").run();
  ensureTaskContractTables(raw);
  return raw;
}

function scripted(steps: Step[]) {
  const calls: Array<{ tools: string[] }> = [];
  return {
    calls,
    client: {
      chat: vi.fn(async (params: { tools?: Array<{ function: { name: string } }> }) => {
        calls.push({ tools: (params.tools ?? []).map((t) => t.function.name) });
        const step = steps[Math.min(calls.length - 1, steps.length - 1)];
        if (step.delayMs) await new Promise((r) => setTimeout(r, step.delayMs));
        if (step.throws) throw step.throws;
        const usage = { inputTokens: Math.floor((step.tokens ?? 10) * 0.8), outputTokens: Math.ceil((step.tokens ?? 10) * 0.2), totalTokens: step.tokens ?? 10 };
        if (step.tool) {
          return { content: "", usage, toolCalls: [{ id: `c${calls.length}`, type: "function", function: { name: step.tool, arguments: JSON.stringify(step.args ?? {}) } }] };
        }
        return { content: step.content ?? "done", usage };
      }),
    },
  };
}

async function run(db: Database.Database, id: string, steps: Step[], contract: Record<string, unknown> | null) {
  db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at) VALUES (?, 'g', ?, 'd', 'assigned', 'generalist', datetime('now'))").run(id, id);
  if (contract) insertTaskContract(db, id, parseTaskContract(contract)!);
  const model = scripted(steps);
  const pool = new LocalWorkerPool({ db: db as any, inference: model.client as any, conway: {} as any, workerId: "ev", autonomyMode: "autonomous" } as any);
  pool.spawn({ id, title: id, description: "d", goalId: "g", agentRole: "generalist", status: "assigned", dependencies: [], metadata: {} } as any);
  await pool.waitForIdle();
  const row = db.prepare("SELECT status, result, retry_count AS retryCount FROM task_graph WHERE id = ?").get(id) as { status: string; result: string; retryCount: number };
  return { row, result: JSON.parse(row.result), model };
}

describe("worker evidence (C3) and budget (C1+)", () => {
  let dir: string;
  let db: Database.Database;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "worker-evidence-"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    db = makeDb();
  });
  afterEach(async () => {
    db.close();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it("records the sha256 of every file written, the tokens and the turns", async () => {
    const { row, result } = await run(db, "write-ok", [
      { tool: "write_file", args: { path: "notes.txt", content: "hola terry" }, tokens: 30 },
      { tool: "task_done", args: { summary: "notes.txt escrito" }, tokens: 12 },
    ], { executionScope: "local_write", riskClass: 1, acceptanceCriteria: ["existe notes.txt"] });
    expect(row.status).toBe("completed");
    expect(await readFile(join(dir, "notes.txt"), "utf8")).toBe("hola terry");
    expect(result.evidence.files).toEqual([{ path: "notes.txt", sha256: createHash("sha256").update("hola terry").digest("hex"), bytes: 10 }]);
    expect(result.evidence.tokens.total).toBe(42);
    expect(result.evidence.turns).toBe(2);
    expect(result.evidence.toolCalls).toBe(2);
    expect(result.failureReason).toBeUndefined();
  });

  it("records each command run as a check with its exit code, and commands that did not run", async () => {
    const list = process.platform === "win32" ? "dir" : "ls";
    const { result } = await run(db, "exec-check", [
      { tool: "exec", args: { command: list } },
      { tool: "exec", args: { command: "git status" } }, // the temp dir is not a repository: non-zero exit
      { tool: "exec", args: { command: "curl http://example.invalid" } }, // not allowed: queued, never run
      { tool: "task_done", args: { summary: "ok" } },
    ], { executionScope: "local_write", riskClass: 1 });
    const [listed, status, blocked] = result.evidence.checks;
    expect(listed).toEqual({ tool: "exec", target: list, ok: true, detail: "exit 0" });
    expect(status).toMatchObject({ tool: "exec", target: "git status", ok: false });
    expect(status.detail).toMatch(/^exit [1-9]\d*$/);
    expect(blocked).toEqual({ tool: "exec", target: "curl http://example.invalid", ok: false, detail: "not run: needs approval" });
  });

  it("local_analysis (default scope) offers no file or shell tool; a call to one is refused and writes nothing", async () => {
    const { row, model } = await run(db, "analysis-only", [
      { tool: "write_file", args: { path: "x.txt", content: "no" } },
      { tool: "task_done", args: { summary: "listo" } },
    ], { acceptanceCriteria: ["algo"] });
    expect(model.calls[0].tools.sort()).toEqual([...SCOPE_TOOLS.local_analysis].sort());
    expect(row.status).toBe("completed");
    expect(await readdir(dir)).toEqual([]);
  });

  it("local_read adds read_file only", async () => {
    const { model } = await run(db, "read-only", [{ tool: "task_done", args: { summary: "ok" } }], { executionScope: "local_read" });
    expect(model.calls[0].tools).toContain("read_file");
    expect(model.calls[0].tools).not.toContain("write_file");
    expect(model.calls[0].tools).not.toContain("exec");
  });

  it("token budget exceeded: the task fails with budget_exceeded, no retry, no further model call, answer not used", async () => {
    const { row, result, model } = await run(db, "over-tokens", [
      { tool: "task_done", args: { summary: "391" }, tokens: 500 },
    ], { riskClass: 1, acceptanceCriteria: ["391"], budget: { maxTokens: 100 } });
    expect(row.status).toBe("failed");
    expect(row.retryCount).toBe(0);
    expect(result.failureReason).toBe("budget_exceeded");
    expect(result.output).toMatch(/^budget_exceeded: 500 tokens used > budget.maxTokens 100/);
    expect(result.evidence.tokens.total).toBe(500);
    expect(model.client.chat).toHaveBeenCalledTimes(1);
  });

  it("time budget exceeded: the task fails with budget_exceeded and no retry", async () => {
    const { row, result } = await run(db, "over-time", [
      { tool: "task_done", args: { summary: "late" }, delayMs: 120 },
    ], { budget: { maxMinutes: 0.0005 } });
    expect(row.status).toBe("failed");
    expect(row.retryCount).toBe(0);
    expect(result.failureReason).toBe("budget_exceeded");
    expect(result.output).toMatch(/budget.maxMinutes 0.0005/);
  });

  it("a legacy task (no contract) keeps every tool, has no budget and still gets evidence", async () => {
    const { row, result, model } = await run(db, "legacy", [{ tool: "task_done", args: { summary: "ok" }, tokens: 999_999 }], null);
    expect(row.status).toBe("completed");
    expect(model.calls[0].tools).toEqual(expect.arrayContaining(["exec", "write_file", "read_file", "task_done"]));
    expect(result.evidence.tokens.total).toBe(999_999);
  });

  it("an inference error is retried and the stored attempt says inference_error", async () => {
    const { row, result } = await run(db, "inference-error", [{ throws: new Error("bad request 400") }], { riskClass: 1 });
    expect(row.status).toBe("pending");
    expect(row.retryCount).toBe(1);
    expect(result.failureReason).toBe("inference_error");
  });
});

describe("normalizeTaskResult keeps C3 fields", () => {
  it("keeps evidence and a known failureReason, drops malformed entries", () => {
    const normalized = normalizeTaskResult({
      success: false, output: "x", artifacts: [], costCents: 0, duration: 1,
      failureReason: "budget_exceeded",
      evidence: { checks: [{ tool: "exec", target: "ls", ok: true }, { bad: 1 }], files: [{ path: "a", sha256: "f".repeat(64), bytes: 1 }], tokens: { input: 1, output: 2, total: 3 }, turns: 1, toolCalls: 1 },
    });
    expect(normalized?.failureReason).toBe("budget_exceeded");
    expect(normalized?.evidence?.checks).toHaveLength(1);
    expect(normalized?.evidence?.files).toHaveLength(1);
    expect(normalizeTaskResult({ success: true, output: "x", failureReason: "made_up" })?.failureReason).toBeUndefined();
  });
});
