/**
 * E4.3 — Evaluation step C4: TERRY compares a returned result with the acceptance criteria and decides
 * accepted / rework / escalate; the decision and its reason are recorded; rework follows the current
 * derived-task policy; budget overruns escalate and are never sent to another provider.
 */
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TaskEvaluator,
  decideFromVerdicts,
  getTaskEvaluation,
  parseBrainVerdict,
  type EvaluationBrain,
} from "../orchestration/evaluation.js";
import { ensureTaskContractTables, getTaskContract, insertTaskContract, parseTaskContract } from "../orchestration/task-contract.js";
import { InferenceUnavailableError } from "../inference/availability.js";
import { MIGRATION_V9 } from "../state/schema.js";

function makeDb(): Database.Database {
  const raw = new Database(":memory:");
  raw.exec(MIGRATION_V9);
  raw.exec("CREATE TABLE IF NOT EXISTS wake_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT DEFAULT '{}', consumed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))");
  raw.prepare("INSERT INTO goals (id,title,description,status,created_at) VALUES ('g','g','d','completed',datetime('now'))").run();
  ensureTaskContractTables(raw);
  return raw;
}

function addTask(db: Database.Database, id: string, opts: { status?: string; output?: string; success?: boolean; failureReason?: string; contract?: Record<string, unknown> | null } = {}) {
  const result = { success: opts.success ?? true, output: opts.output ?? "17 * 23 = 391", artifacts: [], costCents: 0, duration: 1,
    ...(opts.failureReason ? { failureReason: opts.failureReason } : {}),
    evidence: { checks: [], files: [], tokens: { input: 1, output: 1, total: 2 }, turns: 1, toolCalls: 1 } };
  db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, result, created_at, completed_at) VALUES (?, 'g', ?, 'calcular 17*23', ?, 'analyst', ?, datetime('now'), datetime('now'))")
    .run(id, `Task ${id}`, opts.status ?? "completed", JSON.stringify(result));
  if (opts.contract !== null) insertTaskContract(db, id, parseTaskContract(opts.contract ?? { riskClass: 1, acceptanceCriteria: ["La salida contiene el número 391"] })!);
}

function brainAnswering(content: string | (() => never)): EvaluationBrain & { chat: ReturnType<typeof vi.fn> } {
  return { chat: vi.fn(async () => (typeof content === "string" ? { content } : content())) } as any;
}

describe("parseBrainVerdict / decideFromVerdicts", () => {
  it("reads the JSON after a <think> block and maps yes/no/unknown", () => {
    const parsed = parseBrainVerdict('<think>hmm {"x":1}</think>Here: {"criteria":[{"index":1,"met":"yes"},{"index":2,"met":"no","note":"falta"}],"reason":"r"}', 3);
    expect(parsed).toEqual({ verdicts: ["yes", "no", "unknown"], notes: ["", "falta", ""], reason: "r" });
  });
  it("returns null for an unreadable answer", () => {
    expect(parseBrainVerdict("no json here", 1)).toBeNull();
    expect(parseBrainVerdict('{"criteria":"nope"}', 1)).toBeNull();
  });
  it("fixed rules: any no -> rework, else any unknown -> escalate, all yes -> accepted, none -> escalate", () => {
    expect(decideFromVerdicts(["yes", "yes"])).toBe("accepted");
    expect(decideFromVerdicts(["yes", "no", "unknown"])).toBe("rework");
    expect(decideFromVerdicts(["yes", "unknown"])).toBe("escalate");
    expect(decideFromVerdicts([])).toBe("escalate");
  });
});

describe("TaskEvaluator (C4)", () => {
  let db: Database.Database;
  beforeEach(() => { db = makeDb(); });
  afterEach(() => db.close());

  it("accepted: every criterion met; decision, reason and per-criterion verdicts are recorded with a wake event", async () => {
    addTask(db, "ok");
    const brain = brainAnswering('{"criteria":[{"index":1,"met":"yes","note":"dice 391"}],"reason":"correcto"}');
    const evaluation = await new TaskEvaluator({ db, brain, requireApprovalForDerivedTasks: true }).evaluateTask("ok");
    expect(evaluation).toMatchObject({ decision: "accepted", evaluator: "terry-brain", reworkTaskId: null });
    expect(evaluation!.reason).toMatch(/Cumple los 1 criterios/);
    expect(evaluation!.criteria).toEqual([{ criterion: "La salida contiene el número 391", met: "yes", note: "dice 391" }]);
    const prompt = (brain.chat.mock.calls[0][0] as any).messages[1].content as string;
    expect(prompt).toContain("1. La salida contiene el número 391");
    expect(prompt).toContain("17 * 23 = 391");
    expect(db.prepare("SELECT source, payload FROM wake_events").all()).toEqual([
      { source: "terry_evaluation", payload: JSON.stringify({ taskId: "ok", decision: "accepted", reworkTaskId: null }) },
    ]);
  });

  it("rework (supervised policy): a new task for the same goal in awaiting_approval, same contract, linked to the origin", async () => {
    addTask(db, "bad", { output: "pendiente" });
    const brain = brainAnswering('{"criteria":[{"index":1,"met":"no","note":"no aparece 391"}],"reason":"falta el número"}');
    const evaluation = await new TaskEvaluator({ db, brain, requireApprovalForDerivedTasks: true }).evaluateTask("bad");
    expect(evaluation!.decision).toBe("rework");
    expect(evaluation!.reason).toMatch(/No cumple: La salida contiene el número 391/);
    const rework = db.prepare("SELECT parent_id AS parentId, goal_id AS goalId, title, description, status, agent_role AS role FROM task_graph WHERE id = ?").get(evaluation!.reworkTaskId) as any;
    expect(rework).toMatchObject({ parentId: "bad", goalId: "g", title: "Rework: Task bad", status: "awaiting_approval", role: "analyst" });
    expect(rework.description).toContain("no aparece 391");
    expect(getTaskContract(db, evaluation!.reworkTaskId!)).toMatchObject({ reworkOf: "bad", reworkDepth: 1, idempotencyKey: "rework:bad", riskClass: 1 });
    expect((db.prepare("SELECT status FROM goals WHERE id = 'g'").get() as any).status).toBe("active");
  });

  it("rework (autonomous policy): the rework task is pending", async () => {
    addTask(db, "bad2", { output: "pendiente" });
    const brain = brainAnswering('{"criteria":[{"index":1,"met":"no"}]}');
    const evaluation = await new TaskEvaluator({ db, brain, requireApprovalForDerivedTasks: false }).evaluateTask("bad2");
    expect((db.prepare("SELECT status FROM task_graph WHERE id = ?").get(evaluation!.reworkTaskId) as any).status).toBe("pending");
  });

  it("a rework that fails again escalates instead of reworking forever (max 1 per chain)", async () => {
    addTask(db, "bad3", { output: "pendiente" });
    const brain = brainAnswering('{"criteria":[{"index":1,"met":"no"}]}');
    const evaluator = new TaskEvaluator({ db, brain, requireApprovalForDerivedTasks: false });
    const first = await evaluator.evaluateTask("bad3");
    db.prepare("UPDATE task_graph SET status = 'completed', result = ? WHERE id = ?").run(JSON.stringify({ success: true, output: "otra vez mal", artifacts: [], costCents: 0, duration: 1 }), first!.reworkTaskId);
    const second = await evaluator.evaluateTask(first!.reworkTaskId!);
    expect(second!.decision).toBe("escalate");
    expect(second!.reason).toMatch(/máximo de 1 rework/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM task_graph").get()).toEqual({ n: 2 });
  });

  it("riskClass 3 never gets an automatic rework: it escalates", async () => {
    addTask(db, "risky", { output: "pendiente", contract: { riskClass: 3, acceptanceCriteria: ["391"] } });
    const evaluation = await new TaskEvaluator({ db, brain: brainAnswering('{"criteria":[{"index":1,"met":"no"}]}'), requireApprovalForDerivedTasks: false }).evaluateTask("risky");
    expect(evaluation).toMatchObject({ decision: "escalate", reworkTaskId: null });
    expect(evaluation!.reason).toMatch(/riskClass 3/);
  });

  it("escalate: an ambiguous verdict goes to the creator, nothing new is created", async () => {
    addTask(db, "amb", { contract: { riskClass: 1, acceptanceCriteria: ["La responsable quedó conforme"] } });
    const evaluation = await new TaskEvaluator({ db, brain: brainAnswering('{"criteria":[{"index":1,"met":"unknown"}],"reason":"no hay datos"}'), requireApprovalForDerivedTasks: false }).evaluateTask("amb");
    expect(evaluation).toMatchObject({ decision: "escalate", evaluator: "terry-brain", reworkTaskId: null });
    expect(evaluation!.reason).toMatch(/^Ambiguo/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM task_graph").get()).toEqual({ n: 1 });
  });

  it("escalate: unreadable brain answer, or no acceptance criteria", async () => {
    addTask(db, "garbled");
    addTask(db, "nocriteria", { contract: { riskClass: 1 } });
    const evaluator = new TaskEvaluator({ db, brain: brainAnswering("I think it is fine"), requireApprovalForDerivedTasks: false });
    expect(await evaluator.evaluateTask("garbled")).toMatchObject({ decision: "escalate", evaluator: "rule" });
    expect(await evaluator.evaluateTask("nocriteria")).toMatchObject({ decision: "escalate", evaluator: "rule" });
  });

  it("budget exceeded: escalates by rule, the brain is not called and nothing is retried elsewhere", async () => {
    addTask(db, "budget", { status: "failed", success: false, failureReason: "budget_exceeded", output: "budget_exceeded: 500 tokens used > budget.maxTokens 100" });
    const brain = brainAnswering("{}");
    const evaluation = await new TaskEvaluator({ db, brain, requireApprovalForDerivedTasks: false }).evaluateTask("budget");
    expect(evaluation).toMatchObject({ decision: "escalate", evaluator: "rule", reworkTaskId: null });
    expect(evaluation!.reason).toMatch(/Presupuesto excedido.*No se reintenta ni se pasa a otro proveedor/);
    expect(brain.chat).not.toHaveBeenCalled();
    expect(db.prepare("SELECT COUNT(*) AS n FROM task_graph").get()).toEqual({ n: 1 });
  });

  it("brain unavailable: nothing is recorded, the task is evaluated on a later pass", async () => {
    addTask(db, "later");
    const down = brainAnswering(() => { throw new InferenceUnavailableError("connection refused"); });
    const evaluator = new TaskEvaluator({ db, brain: down, requireApprovalForDerivedTasks: false });
    expect(await evaluator.evaluateTask("later")).toBeNull();
    expect(getTaskEvaluation(db, "later")).toBeNull();
    expect(evaluator.pendingTaskIds()).toEqual(["later"]);
  });

  it("legacy tasks and unfinished tasks are not evaluated; each task is evaluated once", async () => {
    addTask(db, "legacy", { contract: null });
    addTask(db, "running", { status: "running" });
    addTask(db, "done");
    const brain = brainAnswering('{"criteria":[{"index":1,"met":"yes"}]}');
    const evaluator = new TaskEvaluator({ db, brain, requireApprovalForDerivedTasks: false });
    expect(evaluator.pendingTaskIds()).toEqual(["done"]);
    expect((await evaluator.evaluatePending()).map((e) => e.taskId)).toEqual(["done"]);
    expect(await evaluator.evaluatePending()).toEqual([]);
    expect(brain.chat).toHaveBeenCalledTimes(1);
  });

  it("kick() runs one background pass at a time", async () => {
    addTask(db, "k1");
    let release!: () => void;
    const brain = { chat: vi.fn(() => new Promise<{ content: string }>((r) => { release = () => r({ content: '{"criteria":[{"index":1,"met":"yes"}]}' }); })) };
    const evaluator = new TaskEvaluator({ db, brain, requireApprovalForDerivedTasks: false });
    evaluator.kick();
    evaluator.kick();
    await vi.waitFor(() => expect(brain.chat).toHaveBeenCalledTimes(1));
    release();
    await evaluator.idle();
    expect(getTaskEvaluation(db, "k1")?.decision).toBe("accepted");
  });
});

describe("Orchestrator and contract tasks (E4.3)", () => {
  async function setup(withContract: boolean) {
    const { createInMemoryDb } = await import("./orchestration/test-db.js");
    const { MIGRATION_V4 } = await import("../state/schema.js");
    const { Orchestrator } = await import("../orchestration/orchestrator.js");
    const { ColonyMessaging } = await import("../orchestration/messaging.js");
    const db = createInMemoryDb();
    db.exec(MIGRATION_V4);
    ensureTaskContractTables(db as any);
    db.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES ('g', 'g', 'd', 'active', datetime('now'))").run();
    const failure = JSON.stringify({ success: false, output: "budget_exceeded: 900 tokens used > budget.maxTokens 50", artifacts: [], costCents: 0, duration: 0, failureReason: "budget_exceeded" });
    db.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, result, retry_count, created_at) VALUES ('t1', 'g', 't', 'd', 'failed', 'generalist', ?, 0, datetime('now'))").run(failure);
    if (withContract) insertTaskContract(db as any, "t1", parseTaskContract({ riskClass: 1, budget: { maxTokens: 50 } })!);
    const evaluator = vi.fn();
    const automataDb = { raw: db, getIdentity: () => "0x1234", getChildren: () => [], getUnprocessedInboxMessages: () => [], markInboxMessageProcessed: () => {} } as any;
    const orc = new Orchestrator({
      db,
      agentTracker: { getIdle: () => [], getBestForTask: () => null, updateStatus: vi.fn(), register: vi.fn() } as any,
      funding: { fundChild: vi.fn(), recallCredits: vi.fn(), getBalance: vi.fn() } as any,
      messaging: new ColonyMessaging({ deliver: vi.fn(), getRecipients: () => [] } as any, automataDb),
      inference: { chat: vi.fn(async () => { throw new Error("planner not needed"); }) } as any,
      identity: { name: "t", address: "0x1234" } as any,
      isWorkerAlive: () => true,
      config: { spawnAgent: vi.fn(() => null) },
      requireApprovalForDerivedTasks: true,
      resultEvaluator: evaluator,
    });
    return { db, orc, evaluator };
  }

  it("a failed contract task (budget exceeded) is not replanned or re-queued; the evaluator hook runs every tick", async () => {
    const { db, orc, evaluator } = await setup(true);
    for (let i = 0; i < 6; i++) await orc.tick();
    const t1 = db.prepare("SELECT status, result, retry_count AS retryCount FROM task_graph WHERE id = 't1'").get() as any;
    expect(t1.status).toBe("failed");
    expect(JSON.parse(t1.result).failureReason).toBe("budget_exceeded");
    expect(db.prepare("SELECT COUNT(*) AS n FROM task_graph").get()).toEqual({ n: 1 });
    expect(evaluator).toHaveBeenCalledTimes(6);
    // Nothing left to run: the goal is closed; the escalation lives in task_evaluations.
    expect((db.prepare("SELECT status FROM goals WHERE id = 'g'").get() as any).status).toBe("completed");
  });

  it("a failed legacy task still follows the existing replanning path (unchanged)", async () => {
    const { db, orc } = await setup(false);
    for (let i = 0; i < 6; i++) await orc.tick();
    const t1 = db.prepare("SELECT status FROM task_graph WHERE id = 't1'").get() as any;
    expect(t1.status).not.toBe("failed");
  });
});
