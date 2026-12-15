/**
 * Stage 2 — AUTONOMY_MODE=autonomous: the human gate moves from the whole task to the single
 * protected action. Supervised behaviour is covered (unchanged) by the existing suites.
 */
import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { LocalWorkerPool } from "../orchestration/local-worker.js";
import { approveToolAction, consumeToolApproval, listToolApprovals, rejectToolAction } from "../agent/tool-authorization.js";
import {
  listProtectedActions,
  queueProtectedAction,
  runApprovedProtectedActions,
} from "../orchestration/protected-actions.js";
import { getReadyTasks, recoverOrphanedTasks } from "../orchestration/task-graph.js";
import { TerryBridge } from "../orchestration/terry-bridge.js";
import { decideToolAction } from "../agent/action-policy.js";
import { acquireRuntimeLease, installDbFence, isLeaseLostError } from "../runtime/lease.js";
import { MIGRATION_V9 } from "../state/schema.js";

function makeDb(file = ":memory:") {
  const raw = new Database(file);
  raw.exec(MIGRATION_V9);
  raw.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))");
  raw.exec("CREATE TABLE IF NOT EXISTS wake_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT DEFAULT '{}', consumed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))");
  raw.prepare("INSERT INTO goals (id,title,description,status,created_at) VALUES ('g','g','d','active',datetime('now'))").run();
  raw.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at) VALUES ('t1','g','origin','d','running','generalist',datetime('now'))").run();
  return raw;
}
const status = (db: Database.Database, id: string) => (db.prepare("SELECT status FROM task_graph WHERE id = ?").get(id) as { status: string } | undefined)?.status;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
// A command that is NOT on the safe list and leaves a trace we can count.
const traceCommand = (file: string) => `node -e "require('fs').appendFileSync('${file}','x')"`;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("decideToolAction (autonomous)", () => {
  const auto = { localOnly: true, mode: "autonomous" as const };
  it("internal tools run without approval; guarded tools defer to their guard", () => {
    expect(decideToolAction("remember_fact", "safe", auto)).toBe("allow");
    expect(decideToolAction("exec", "caution", auto)).toBe("guarded");
    expect(decideToolAction("write_file", "caution", auto)).toBe("guarded");
  });
  it("money, publication, system and unclassified tools still need approval", () => {
    for (const name of ["topup_credits", "register_domain", "publish_product", "git_push", "update_soul", "install_skill", "brand_new_tool", "pay_invoice"]) {
      expect(decideToolAction(name, "caution", auto), name).toBe("approval");
    }
  });
  it("local-only blocks the six Conway tools outright (E2.3); outside local-only they need approval", () => {
    for (const name of ["transfer_credits", "fund_child", "spawn_child", "x402_fetch", "edit_own_file", "install_npm_package"]) {
      expect(decideToolAction(name, "caution", auto), name).toBe("blocked_local_only");
      expect(decideToolAction(name, "caution", { localOnly: false, mode: "autonomous" }), name).toBe("approval");
    }
  });
  it("local-only still hides internal network tools", () => {
    expect(decideToolAction("discover_agents", "safe", auto)).toBe("blocked_local_only");
  });
});

describe("TerryBridge in autonomous mode", () => {
  beforeEach(() => { vi.stubEnv("TERRY_SECURE_TOKEN", "terry-secret-for-tests-0001"); });
  it("internal TERRY tasks are created pending (no task-level approval token) and reopen a completed goal", async () => {
    const db = makeDb();
    db.prepare("UPDATE goals SET status = 'completed' WHERE id = 'g'").run();
    const bridge = new TerryBridge({ db, autonomyMode: "autonomous" });
    const res = await bridge.submitTask({ token: "terry-secret-for-tests-0001", goalId: "g", title: "internal work" });
    expect(res.status).toBe("queued");
    expect(res.approvalToken).toBeUndefined();
    expect(status(db, res.taskId)).toBe("pending");
    expect((db.prepare("SELECT status FROM goals WHERE id='g'").get() as any).status).toBe("active");
    expect(db.prepare("SELECT COUNT(*) AS n FROM terry_approval_tokens").get()).toEqual({ n: 0 });
  });
  it("supervised (default) keeps the task-level approval", async () => {
    const db = makeDb();
    const bridge = new TerryBridge({ db });
    const res = await bridge.submitTask({ token: "terry-secret-for-tests-0001", goalId: "g", title: "needs approval" });
    expect(res.status).toBe("awaiting_approval");
    expect(res.approvalToken).toMatch(/^[a-f0-9]{64}$/);
    expect(status(db, res.taskId)).toBe("awaiting_approval");
  });
});

describe("worker in autonomous mode: block the action, not the task", () => {
  let dir: string;
  let db: Database.Database;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "protected-actions-"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    db = makeDb();
  });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
  const exists = (f: string) => access(join(dir, f)).then(() => true, () => false);
  const toolsFor = (taskId = "t1") => {
    const pool: any = new LocalWorkerPool({ db: db as any, inference: {} as any, conway: {} as any, workerId: "w", autonomyMode: "autonomous" });
    const tools = pool.buildWorkerTools("worker-1", taskId, new AbortController().signal);
    return { pool, run: (name: string, args: Record<string, unknown>) => tools.find((t: any) => t.name === name).execute(args) as Promise<string> };
  };

  it("a workspace write is internal: written without any approval", async () => {
    const { run } = toolsFor();
    expect(await run("write_file", { path: "notes/a.txt", content: "hello" })).toMatch(/^File written/);
    expect(await readFile(join(dir, "notes/a.txt"), "utf8")).toBe("hello");
    expect(listToolApprovals(db, "pending")).toHaveLength(0);
    expect(status(db, "t1")).toBe("running");
  });

  it("protected paths stay blocked in autonomous mode", async () => {
    const { run } = toolsFor();
    expect(await run("write_file", { path: ".env", content: "X=1" })).toMatch(/^Blocked:/);
    expect(await run("write_file", { path: "../escape.txt", content: "x" })).toMatch(/^Blocked:/);
  });

  it("a protected action becomes its own awaiting_approval node; the origin task keeps running; nothing executes", async () => {
    const { run } = toolsFor();
    const out = await run("exec", { command: traceCommand("trace.txt") });
    expect(out).toMatch(/^PROTECTED_ACTION_QUEUED:/);
    expect(await exists("trace.txt")).toBe(false);
    expect(status(db, "t1")).toBe("running");
    const [action] = listProtectedActions(db);
    expect(action).toMatchObject({ toolName: "exec", originTaskId: "t1", status: "awaiting_approval" });
    expect(status(db, action.nodeTaskId)).toBe("awaiting_approval");
    const [approval] = listToolApprovals(db, "pending");
    expect(approval.taskId).toBe(action.nodeTaskId);
    expect(approval.protectedAction).toMatchObject({ originTaskId: "t1", nodeTaskId: action.nodeTaskId });
    // The model retrying the same proposal does not create duplicates.
    await run("exec", { command: traceCommand("trace.txt") });
    expect(listProtectedActions(db)).toHaveLength(1);
  });

  it("the orchestrator never sees a protected-action node as ready work", async () => {
    const { run } = toolsFor();
    await run("exec", { command: traceCommand("trace.txt") });
    const [action] = listProtectedActions(db);
    approveToolAction(db, action.approvalId);
    expect(status(db, action.nodeTaskId)).toBe("awaiting_approval"); // approval does not hand it to a worker
    expect(getReadyTasks(db as any).map((t) => t.id)).not.toContain(action.nodeTaskId);
  });

  it("defence in depth: even if another path set a node to pending, it is never ready work", async () => {
    const { run } = toolsFor();
    await run("exec", { command: traceCommand("trace.txt") });
    const [action] = listProtectedActions(db);
    db.prepare("UPDATE task_graph SET status = 'pending' WHERE id = ?").run(action.nodeTaskId);
    expect(getReadyTasks(db as any).map((t) => t.id)).not.toContain(action.nodeTaskId);
  });

  describe("deterministic executor", () => {
    const setup = async () => {
      const { run, pool } = toolsFor();
      await run("exec", { command: traceCommand("trace.txt") });
      const [action] = listProtectedActions(db);
      const executors = pool.deterministicExecutors();
      return { action, executors };
    };

    it("after approval runs the EXACT approved arguments once, without the model", async () => {
      const { action, executors } = await setup();
      const spy = vi.fn(executors.exec);
      approveToolAction(db, action.approvalId);
      const r = await runApprovedProtectedActions(db, { exec: spy });
      expect(r.executed).toEqual([action.id]);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0]).toEqual({ command: traceCommand("trace.txt") });
      expect(await readFile(join(dir, "trace.txt"), "utf8")).toBe("x");
      expect(status(db, action.nodeTaskId)).toBe("completed");
      expect(listProtectedActions(db)[0].status).toBe("executed");
      // Reusing the approval fails: a second pass executes nothing, the one-use approval is gone.
      const again = await runApprovedProtectedActions(db, { exec: spy });
      expect(again.executed).toEqual([]);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(consumeToolApproval(db, "exec", { command: traceCommand("trace.txt") }, action.nodeTaskId)).toBe(false);
      expect(await readFile(join(dir, "trace.txt"), "utf8")).toBe("x");
    });

    it("altered arguments are refused (hash no longer matches the approval)", async () => {
      const { action, executors } = await setup();
      approveToolAction(db, action.approvalId);
      db.prepare("UPDATE protected_actions SET args_json = ? WHERE id = ?").run(JSON.stringify({ command: traceCommand("evil.txt") }), action.id);
      const r = await runApprovedProtectedActions(db, executors);
      expect(r.executed).toEqual([]);
      expect(r.refused).toEqual([action.id]);
      expect(await exists("evil.txt")).toBe(false);
      expect(await exists("trace.txt")).toBe(false);
      expect(status(db, action.nodeTaskId)).toBe("failed");
    });

    it("a rejected action never executes", async () => {
      const { action, executors } = await setup();
      rejectToolAction(db, action.approvalId);
      const r = await runApprovedProtectedActions(db, executors);
      expect(r.executed).toEqual([]);
      expect(await exists("trace.txt")).toBe(false);
      expect(status(db, action.nodeTaskId)).toBe("cancelled");
      expect(listProtectedActions(db)[0].status).toBe("rejected");
    });

    it("an expired approval never executes", async () => {
      const { action, executors } = await setup();
      approveToolAction(db, action.approvalId);
      db.prepare("UPDATE tool_action_approvals SET expires_at = ? WHERE id = ?").run(Date.now() - 1, action.approvalId);
      const r = await runApprovedProtectedActions(db, executors);
      expect(r.executed).toEqual([]);
      expect(await exists("trace.txt")).toBe(false);
      expect(listProtectedActions(db)[0].status).toBe("expired");
      expect(status(db, action.nodeTaskId)).toBe("cancelled");
    });

    it("without approval nothing runs", async () => {
      const { executors } = await setup();
      const r = await runApprovedProtectedActions(db, executors);
      expect(r.executed).toEqual([]);
      expect(await exists("trace.txt")).toBe(false);
    });

    it("an action interrupted by a restart is failed, never re-run nor handed to a worker", async () => {
      const { action } = await setup();
      approveToolAction(db, action.approvalId);
      db.prepare("UPDATE protected_actions SET status = 'executing' WHERE id = ?").run(action.id);
      db.prepare("UPDATE task_graph SET status = 'running' WHERE id = ?").run(action.nodeTaskId);
      const rec = recoverOrphanedTasks(db as any);
      expect(rec.retried).not.toContain(action.nodeTaskId);
      expect(status(db, action.nodeTaskId)).toBe("failed");
      expect(listProtectedActions(db)[0].status).toBe("failed");
      expect(getReadyTasks(db as any).map((t) => t.id)).not.toContain(action.nodeTaskId);
    });
  });

  it("only dependents of the protected action wait; they become ready once it executes", async () => {
    const { run, pool } = toolsFor();
    await run("exec", { command: traceCommand("trace.txt") });
    const [action] = listProtectedActions(db);
    db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, dependencies, created_at) VALUES ('dep','g','needs action','d','pending','generalist',?,datetime('now'))").run(JSON.stringify([action.nodeTaskId]));
    db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at) VALUES ('free','g','independent','d','pending','generalist',datetime('now'))").run();
    expect(getReadyTasks(db as any).map((t) => t.id)).toEqual(["free"]);
    approveToolAction(db, action.approvalId);
    await runApprovedProtectedActions(db, pool.deterministicExecutors());
    expect(getReadyTasks(db as any).map((t) => t.id).sort()).toEqual(["dep", "free"]);
  });
});

describe("money and publication bindings", () => {
  it("an approval shows amount, recipient and provenance; the executor receives exactly what was approved", async () => {
    const db = makeDb();
    const args = { amount_cents: 500, to_address: "0x" + "ab".repeat(20), note: "invoice 7" };
    const queued = queueProtectedAction(db, { toolName: "transfer_credits", args, originTaskId: "t1", actor: "worker-1" });
    const [approval] = listToolApprovals(db, "pending");
    expect(approval.protectedAction).toMatchObject({
      actionClass: "protegida_dinero",
      binding: { amount: 500, recipient: args.to_address },
      provenance: { originTaskId: "t1", originTaskTitle: "origin", actor: "worker-1", source: "model_tool_call" },
    });
    approveToolAction(db, queued.approvalId);
    const pay = vi.fn(async () => "paid");
    await runApprovedProtectedActions(db, { transfer_credits: pay });
    expect(pay).toHaveBeenCalledWith(args);
  });

  it("publication: the approval carries the content hash; publishing different content is refused", async () => {
    const db = makeDb();
    const content = "Launch post v1";
    const queued = queueProtectedAction(db, { toolName: "publish_content", args: { channel: "blog", content }, originTaskId: "t1", actor: "worker-1" });
    expect(listToolApprovals(db, "pending")[0].protectedAction?.binding.contentHash).toBe(sha256(content));
    approveToolAction(db, queued.approvalId);
    db.prepare("UPDATE protected_actions SET args_json = ? WHERE id = ?").run(JSON.stringify({ channel: "blog", content: "Launch post v2" }), queued.actionId);
    const publish = vi.fn(async () => "published");
    const r = await runApprovedProtectedActions(db, { publish_content: publish });
    expect(publish).not.toHaveBeenCalled();
    expect(r.refused).toEqual([queued.actionId]);
  });

  it("no deterministic executor for the tool => the action fails closed and the approval is spent", async () => {
    const db = makeDb();
    const queued = queueProtectedAction(db, { toolName: "post_social", args: { text: "hi" }, originTaskId: "t1", actor: "w" });
    approveToolAction(db, queued.approvalId);
    const r = await runApprovedProtectedActions(db, {});
    expect(r.executed).toEqual([]);
    expect(status(db, queued.nodeTaskId)).toBe("failed");
    expect(consumeToolApproval(db, "post_social", { text: "hi" }, queued.nodeTaskId)).toBe(false);
  });
});

describe("lease fencing still applies to the executor", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "protected-fence-")); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it("a superseded runtime cannot execute an approved protected action", async () => {
    const file = join(dir, "db.sqlite");
    const open = () => { const d = new Database(file); d.pragma("journal_mode = WAL"); d.pragma("busy_timeout = 2000"); return d; };
    const setup = open();
    setup.exec(MIGRATION_V9);
    setup.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))");
    setup.prepare("INSERT INTO goals (id,title,description,status,created_at) VALUES ('g','g','d','active',datetime('now'))").run();
    setup.prepare("INSERT INTO task_graph (id,goal_id,title,description,status,agent_role,created_at) VALUES ('t1','g','origin','d','running','generalist',datetime('now'))").run();
    setup.close();

    const a = open(), b = open();
    installDbFence(a, acquireRuntimeLease(a, { pid: 1, owner: "A", now: 1000 }).handle!);
    const queued = queueProtectedAction(a, { toolName: "transfer_credits", args: { amount_cents: 1, to_address: "0x" + "cd".repeat(20) }, originTaskId: "t1", actor: "w" });
    approveToolAction(a, queued.approvalId);
    installDbFence(b, acquireRuntimeLease(b, { pid: 2, owner: "B", now: 1000 + 31_000, isPidAlive: () => true }).handle!);

    const pay = vi.fn(async () => "paid");
    let error: unknown;
    try { await runApprovedProtectedActions(a, { transfer_credits: pay }); } catch (e) { error = e; }
    expect(isLeaseLostError(error)).toBe(true);
    expect(pay).not.toHaveBeenCalled();
    expect((b.prepare("SELECT status FROM tool_action_approvals WHERE id = ?").get(queued.approvalId) as any).status).toBe("approved");
    a.close(); b.close();
  });
});

describe("orchestrator tick runs the protected-action executor", () => {
  const makeOrchestrator = async (db: Database.Database, runner: () => Promise<unknown>) => {
    const { Orchestrator } = await import("../orchestration/orchestrator.js");
    return new Orchestrator({
      db: db as any, agentTracker: {} as any, funding: {} as any, messaging: {} as any,
      inference: {} as any, identity: { address: "0x0" } as any, config: {},
      protectedActionRunner: runner,
    });
  };
  const fullDb = async () => (await import("./orchestration/test-db.js")).createInMemoryDb() as unknown as Database.Database;
  it("calls the runner once per tick", async () => {
    const db = await fullDb();
    const runner = vi.fn(async () => undefined);
    const orc = await makeOrchestrator(db, runner);
    await orc.tick();
    await orc.tick();
    expect(runner).toHaveBeenCalledTimes(2);
  });
  it("a lost lease inside the runner stops the tick instead of being swallowed", async () => {
    const db = await fullDb();
    const orc = await makeOrchestrator(db, async () => { throw new Error("LEASE_LOST: runtime lease taken over; write refused"); });
    await expect(orc.tick()).rejects.toThrow(/LEASE_LOST/);
  });
});

describe("gateway in autonomous mode: the relay credential can never approve a protected action", () => {
  const TOKEN = "t".repeat(24), APPROVAL = "a".repeat(24), SECURE = "s".repeat(24);
  it("task scope gets 202 queued (no token) and 403 on approve; only the local approval scope approves", async () => {
    vi.stubEnv("TERRY_SECURE_TOKEN", SECURE);
    const { AssistantGateway } = await import("../assistant/gateway.js");
    const db = makeDb();
    const gateway = new AssistantGateway({
      inference: { chat: vi.fn() } as any,
      db: { raw: db, getAgentState: () => "idle" } as any,
      host: "127.0.0.1", port: 0, token: TOKEN, approvalToken: APPROVAL,
      terryBridge: new TerryBridge({ db, autonomyMode: "autonomous" }),
    });
    const base = `http://127.0.0.1:${(await gateway.start()).port}`;
    const call = (path: string, token: string, body?: unknown) => fetch(base + path, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body ?? {}),
    });
    try {
      const created = await call("/v1/tasks", TOKEN, { goalId: "g", title: "internal work" });
      expect(created.status).toBe(202);
      const body = await created.json() as any;
      expect(body.status).toBe("queued");
      expect(JSON.stringify(body)).not.toMatch(/approvalToken|[a-f0-9]{64}/);
      expect(status(db, body.taskId)).toBe("pending");

      const queued = queueProtectedAction(db, { toolName: "transfer_credits", args: { amount_cents: 5, to_address: "0x" + "ef".repeat(20) }, originTaskId: "t1", actor: "w" });
      const denied = await call(`/v1/tool-approvals/${queued.approvalId}/approve`, TOKEN, { confirm: true });
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: "APPROVAL_SCOPE_REQUIRED" });
      expect(listToolApprovals(db, "pending").map((a) => a.id)).toContain(queued.approvalId);

      const ok = await call(`/v1/tool-approvals/${queued.approvalId}/approve`, APPROVAL, { confirm: true });
      expect(ok.status).toBe(200);
      expect(status(db, queued.nodeTaskId)).toBe("awaiting_approval"); // executed by the runner, never by a worker
    } finally {
      await gateway.stop();
    }
  });
});

describe("protected-action class shown to the approver", () => {
  it("a guarded internal tool that failed its guard is shown as protegida_sistema", () => {
    const db = makeDb();
    queueProtectedAction(db, { toolName: "exec", args: { command: "npm install left-pad" }, originTaskId: "t1", actor: "w" });
    expect(listToolApprovals(db, "pending")[0].protectedAction?.actionClass).toBe("protegida_sistema");
  });
});
