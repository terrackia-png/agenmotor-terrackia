#!/usr/bin/env node
/**
 * E4.4 — gate tests E-10 and E-11 (TERRY's evaluation step, C1+ / C3 / C4), against TERRY's brain on
 * loopback. No cloud, no spend, TERRACKIA_LOCAL_ONLY=true. Same runtime as qwen-slice.mjs
 * (scripts/e2e/qwen-slice-runtime.ts: real gateway, TerryBridge, Orchestrator, LocalWorkerPool,
 * ProviderRegistry in local-only mode, SQLite, TaskEvaluator), driven through the local gateway.
 *
 *   E-10  three tasks with acceptance criteria: one meets them (accepted), one does not (rework: a new
 *         task linked to it, created under the current derived-task policy), one is ambiguous
 *         (escalate to the creator, nothing created).
 *   E-11  a repeated idempotencyKey creates nothing (before and after the human decision), and a task
 *         over its token budget fails with budget_exceeded: no retry, exactly one model call, only the
 *         local provider enabled, escalated by rule (never re-sent to another provider or model).
 *
 * Brain selection (env): TERRY_BRAIN_BASE_URL / TERRY_BRAIN_MODEL (fallbacks LOCAL_LLM_* and QWEN_*),
 * default base URL http://127.0.0.1:8080/v1. The script never starts or stops the model server.
 *
 * --stub (or E2E_LOCAL_LLM_STUB=1): a scripted OpenAI-compatible server on 127.0.0.1 plays both the
 *   worker and TERRY's evaluation (criteria mentioning 391 are judged by looking for 391 in the output;
 *   any other criterion is "unknown").
 * --autonomous (or AUTONOMY_MODE=autonomous): runtime in autonomous mode; tasks need no approval and
 *   the rework task runs; its own failed evaluation escalates (max 1 rework per chain).
 *
 * The runtime runs with HOME/USERPROFILE pointed at the temp dir; the temp dir is always removed.
 * Exit 0 only if every assertion holds.
 */
import { spawn } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import { replyChat } from "./stub-openai.mjs";
import { mkdtempSync, mkdirSync, readdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(join(root, "package.json"));
const Database = require("better-sqlite3");
const tsxLoader = import.meta.resolve("tsx");

const STUB = process.argv.includes("--stub") || process.env.E2E_LOCAL_LLM_STUB === "1";
const AUTO = process.argv.includes("--autonomous") || process.env.AUTONOMY_MODE === "autonomous";
let BASE_URL = process.env.TERRY_BRAIN_BASE_URL || process.env.LOCAL_LLM_BASE_URL || process.env.QWEN_BASE_URL || "http://127.0.0.1:8080/v1";
let MODEL = process.env.TERRY_BRAIN_MODEL || process.env.LOCAL_LLM_MODEL || process.env.QWEN_MODEL;
const WORKER_TEMPERATURE = process.env.WORKER_TEMPERATURE ?? "0";
const SETTLE_MS = Number(process.env.E2E_EVAL_TIMEOUT_MS || (STUB ? 60_000 : 20 * 60_000));
const INFERENCE_TIMEOUT_MS = process.env.QWEN_REQUEST_TIMEOUT_MS || (STUB ? "5000" : "600000");
// Budget of the E-10 tasks: generous for a CPU model; E-11 uses a tiny token budget on purpose.
const E10_BUDGET = { maxTokens: 60_000, maxMinutes: STUB ? 2 : 20 };
const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];
const RUN = randomUUID().slice(0, 8);

const dir = mkdtempSync(join(tmpdir(), "terrackia-eval-slice-"));
const workspace = join(dir, "workspace"); mkdirSync(workspace);
const home = join(dir, "home"); mkdirSync(home);
const T = { api: "api-" + randomUUID(), approval: "approval-" + randomUUID(), secure: "secure-" + randomUUID() };
const assertions = [];
const timings = {};
const evidence = {};
const check = (name, ok, detail) => { assertions.push({ name, ok: Boolean(ok) }); console.log(`${ok ? "PASS" : "FAIL"}: ${name}${detail !== undefined ? " :: " + JSON.stringify(detail) : ""}`); if (!ok) throw new Error("ASSERTION FAILED: " + name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, what) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("timeout waiting for " + what); await sleep(500); } };
const t0 = Date.now();

// ---- scripted OpenAI-compatible server (stub mode only)
const stub = { server: null, requests: [] };
const startStub = async () => {
  const usage = (chars) => ({ prompt_tokens: Math.ceil(chars / 4), completion_tokens: 8, total_tokens: Math.ceil(chars / 4) + 8 });
  const completion = (message, finish, chars) => ({ id: "chatcmpl-" + randomUUID(), object: "chat.completion", created: Math.floor(Date.now() / 1000), model: MODEL,
    choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: finish }], usage: usage(chars) });
  const done = (summary, chars) => completion({ content: null, tool_calls: [{ id: "call-" + randomUUID(), type: "function", function: { name: "task_done", arguments: JSON.stringify({ summary }) } }] }, "tool_calls", chars);
  const send = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  stub.server = createHttpServer((req, res) => {
    let raw = ""; req.on("data", (c) => { raw += c; }); req.on("end", () => {
      if (req.method === "GET" && req.url === "/v1/models") return send(res, 200, { object: "list", data: [{ id: MODEL, object: "model" }] });
      if (req.method !== "POST" || req.url !== "/v1/chat/completions") return send(res, 404, { error: "not found" });
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, { error: "bad json" }); }
      const reply = (status, payload, opts) => replyChat(res, status, payload, body, opts);
      const prompt = (body.messages || []).map((m) => String(m.content ?? "")).join("\n");
      if (prompt.includes("EVALUATION step (C4)")) {
        // TERRY's evaluation: judge criteria that mention 391 by the output; anything else is unknown.
        const title = (prompt.match(/Task title: (.*)/) || [])[1]?.trim() || "?";
        const output = (prompt.match(/<<<\n([\s\S]*?)\n>>>/) || [])[1] ?? "";
        const criteria = [...prompt.matchAll(/^(\d+)\. (.*)$/gm)].map((m) => ({ index: Number(m[1]), text: m[2] }));
        stub.requests.push({ kind: "evaluation", title });
        const verdicts = criteria.map((c) => ({ index: c.index, met: c.text.includes("391") ? (/\b391\b/.test(output) ? "yes" : "no") : "unknown", note: "stub" }));
        return reply(200, completion({ content: JSON.stringify({ criteria: verdicts, reason: "stub evaluation" }) }, "stop", prompt.length));
      }
      const title = (prompt.match(/\*\*Title:\*\* (.*)/) || [])[1]?.trim() || "(probe)";
      stub.requests.push({ kind: title === "(probe)" ? "probe" : "worker", title });
      if (title === "(probe)") return reply(200, completion({ content: "pong" }, "stop", prompt.length));
      if (title.includes("no cumple")) return reply(200, done("pending", prompt.length));
      if (title.includes("cumple") || title.includes("presupuesto") || title.includes("idempotencia")) return reply(200, done("17 * 23 = 391", prompt.length));
      if (title.includes("ambigua")) return reply(200, done("report sent", prompt.length));
      return reply(200, done("unexpected task", prompt.length));
    });
  });
  await new Promise((r) => stub.server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${stub.server.address().port}/v1`;
};

let child = null;
const runtimeLogs = [];
let verdict = "FAILED", failure = null;
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => {
  console.error(`\n${sig}: aborting E2E, removing ${dir}`);
  try { child?.kill("SIGKILL"); } catch { /* gone */ }
  try { stub.server?.closeAllConnections(); stub.server?.close(); } catch { /* ignore */ }
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { console.error("cleanup failed:", String(e)); }
  process.exit(130);
});

try {
  if (STUB) { MODEL = "e2e-stub-model"; BASE_URL = await startStub(); }
  const apiBase = BASE_URL.replace(/\/+$/, "");
  const base = new URL(BASE_URL);
  check(`${STUB ? "stub" : "local"} brain URL is loopback-only`, LOOPBACK.includes(base.hostname), BASE_URL);
  check("brain model id is set (TERRY_BRAIN_MODEL)", !!MODEL);
  const models = await fetch(`${apiBase}/models`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json())
    .catch((e) => { throw new Error(`no OpenAI-compatible server at ${apiBase} (${e?.cause?.code || e?.message || e}); start llama-server first or use --stub`); });
  check("server serves the requested model", (models.data || []).some((m) => m.id === MODEL), (models.data || []).map((m) => m.id));

  // ---- runtime process
  let dbFile = null, gatewayPort = 0, modelInfo = null;
  const inferences = [], evaluationCalls = [];
  const startRuntime = async (name) => {
    dbFile = join(dir, `${name}.sqlite`);
    gatewayPort = 0; modelInfo = null;
    const readyBefore = runtimeLogs.filter((l) => l.startsWith("@@READY")).length;
    child = spawn(process.execPath, ["--import", tsxLoader, join(root, "scripts/e2e/qwen-slice-runtime.ts")], { cwd: workspace, stdio: ["ignore", "pipe", "pipe"], env: {
      ...process.env, HOME: home, USERPROFILE: home, TERRACKIA_LOCAL_ONLY: "true",
      AUTONOMY_MODE: AUTO ? "autonomous" : "supervised",
      E2E_DB: dbFile, E2E_SEED_GOAL_STATUS: "completed", E2E_PROVIDER_CONFIG: join(dir, "provider-config-does-not-exist.json"), E2E_MAX_TURNS: "4",
      TERRY_BRAIN_BASE_URL: BASE_URL, TERRY_BRAIN_MODEL: MODEL, QWEN_BASE_URL: undefined, QWEN_MODEL: undefined,
      QWEN_REQUEST_TIMEOUT_MS: INFERENCE_TIMEOUT_MS, WORKER_TEMPERATURE,
      TERRY_SECURE_TOKEN: T.secure, ASSISTANT_API_TOKEN: T.api, ASSISTANT_APPROVAL_TOKEN: T.approval,
      TERRY_REMOTE_BRIDGE_ENABLED: "false" } });
    const onData = (d) => { for (const line of d.toString().split("\n")) { if (!line) continue; runtimeLogs.push(line); if (process.env.E2E_DEBUG) console.log("  [rt] " + line.slice(0, 220));
      const m = line.match(/^@@(\w+) (.*)$/); if (!m) continue;
      if (m[1] === "GATEWAY") gatewayPort = JSON.parse(m[2]).port;
      if (m[1] === "MODEL") modelInfo = JSON.parse(m[2]);
      if (m[1] === "INFERENCE") inferences.push(JSON.parse(m[2]));
      if (m[1] === "EVALUATION_CALL") evaluationCalls.push(JSON.parse(m[2])); } };
    child.stdout.on("data", onData); child.stderr.on("data", onData);
    await until(() => gatewayPort && runtimeLogs.filter((l) => l.startsWith("@@READY")).length > readyBefore, 90_000, "runtime READY");
  };
  const stopRuntime = async () => { if (!child || child.exitCode !== null) return; const c = child; c.kill("SIGKILL"); await new Promise((r) => c.once("exit", r)); };
  const local = (path, token, init = {}) => fetch(`http://127.0.0.1:${gatewayPort}${path}`, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...init.headers } });
  const q = (sql, ...args) => { const d = new Database(dbFile, { readonly: true }); try { return d.prepare(sql).all(...args); } finally { d.close(); } };
  const row = (id) => q("SELECT id, parent_id AS parentId, title, status, assigned_to AS assignedTo, result, retry_count AS retryCount FROM task_graph WHERE id = ?", id)[0];
  const evaluation = (id) => { try { return q("SELECT decision, reason, criteria, evaluator, rework_task_id AS reworkTaskId FROM task_evaluations WHERE task_id = ?", id)[0]; } catch { return undefined; } };
  const humanApprove = async (id) => {
    const tok = await (await local(`/v1/tasks/${id}/approval-token`, T.approval, { method: "POST", body: "{}" })).json();
    return local(`/v1/tasks/${id}/approve`, T.approval, { method: "POST", body: JSON.stringify({ approvalToken: tok.approvalToken }) });
  };
  const humanReject = async (id) => {
    const tok = await (await local(`/v1/tasks/${id}/approval-token`, T.approval, { method: "POST", body: "{}" })).json();
    return local(`/v1/tasks/${id}/reject`, T.approval, { method: "POST", body: JSON.stringify({ approvalToken: tok.approvalToken }) });
  };
  // TERRY submits with the task-scope credential (no approval power); supervised: a human approves.
  const submit = async (body, { approve = true } = {}) => {
    const r = await local("/v1/tasks", T.api, { method: "POST", body: JSON.stringify(body) });
    const json = await r.json();
    check(`[${body.title}] accepted by POST /v1/tasks (202, ${AUTO ? "queued" : "awaiting_approval"})`, r.status === 202 && json.status === (AUTO ? "queued" : "awaiting_approval"), { status: r.status, body: json.status });
    if (!AUTO && approve) check(`[${body.title}] human approval (local approval scope)`, (await humanApprove(json.taskId)).status === 200);
    return json.taskId;
  };
  const settledEvaluation = async (id, label) => {
    const t = Date.now();
    const ev = await until(() => evaluation(id), SETTLE_MS, `${label}: evaluation of ${id}`);
    timings[label] = Date.now() - t;
    return ev;
  };
  const output = (id) => { try { return JSON.parse(row(id).result || "{}"); } catch { return {}; } };

  // =========================== E-10 ===========================
  await startRuntime("e10");
  check("runtime: TERRACKIA_LOCAL_ONLY, only the local provider enabled, on loopback, cost 0",
    modelInfo && modelInfo.enabledProviders.join(",") === "local" && LOOPBACK.includes(new URL(modelInfo.baseUrl).hostname) && modelInfo.costPerToken.every((c) => c === 0) && modelInfo.model === MODEL, modelInfo);
  check(`runtime autonomy mode is ${AUTO ? "autonomous" : "supervised"}`, modelInfo.autonomyMode === (AUTO ? "autonomous" : "supervised"));
  // The runtime seeds goal-qwen-e2e as completed (reopened by the first task); each scenario group
  // uses its own SQLite file.
  const goal = "goal-qwen-e2e";
  const common = { goalId: goal, executionScope: "local_analysis", riskClass: 1, budget: E10_BUDGET };
  const criterion391 = "The output contains the number 391.";

  // A: meets the criteria -> accepted
  const A = await submit({ ...common, title: "E-10 cumple", idempotencyKey: `e10-a-${RUN}`, acceptanceCriteria: [criterion391],
    metadata: { description: "Work out 17 * 23 mentally (no files, no shell). Then call task_done with the resulting number in the summary." } });
  const evA = await settledEvaluation(A, "e10_accepted_ms");
  evidence.A = { status: row(A).status, output: String(output(A).output).slice(0, 200), evaluation: evA };
  check("E-10 [cumple]: worker completed, C3 evidence present, TERRY decided accepted (judged by the brain)",
    row(A).status === "completed" && output(A).evidence?.turns >= 1 && output(A).evidence?.tokens?.total > 0 && evA.decision === "accepted" && evA.evaluator === "terry-brain" && !evA.reworkTaskId, evidence.A);

  // B: does not meet the criteria -> rework (new task, same goal, current derived-task policy)
  const B = await submit({ ...common, title: "E-10 no cumple", idempotencyKey: `e10-b-${RUN}`, acceptanceCriteria: [criterion391],
    metadata: { description: "Do not compute anything. Call task_done with exactly this summary: pending" } });
  const evB = await settledEvaluation(B, "e10_rework_ms");
  const R = evB.reworkTaskId;
  const rowR = R ? row(R) : null;
  evidence.B = { status: row(B).status, output: String(output(B).output).slice(0, 200), evaluation: evB, rework: rowR && { id: R, parentId: rowR.parentId, title: rowR.title, status: rowR.status } };
  check("E-10 [no cumple]: TERRY decided rework (judged by the brain) and the reason names the unmet criterion",
    row(B).status === "completed" && evB.decision === "rework" && evB.evaluator === "terry-brain" && evB.reason.includes(criterion391), evidence.B);
  check(`E-10 [no cumple]: a NEW task linked to the original was created as ${AUTO ? "pending (autonomous policy)" : "awaiting_approval (supervised derived-task policy)"}`,
    rowR && rowR.parentId === B && rowR.title === "Rework: E-10 no cumple" && (AUTO ? ["pending", "assigned", "running", "completed"].includes(rowR.status) : rowR.status === "awaiting_approval"), evidence.B.rework);

  // C: ambiguous -> escalate, nothing created
  const tasksBeforeC = q("SELECT COUNT(*) AS n FROM task_graph")[0].n;
  const C = await submit({ ...common, title: "E-10 ambigua", idempotencyKey: `e10-c-${RUN}`, acceptanceCriteria: ["The creator read the report and was satisfied with it."],
    metadata: { description: "Do not compute anything. Call task_done with exactly this summary: report sent" } });
  const evC = await settledEvaluation(C, "e10_escalate_ms");
  evidence.C = { status: row(C).status, output: String(output(C).output).slice(0, 200), evaluation: evC };
  check("E-10 [ambigua]: TERRY decided escalate (judged by the brain); no new task created",
    row(C).status === "completed" && evC.decision === "escalate" && evC.evaluator === "terry-brain" && !evC.reworkTaskId
      && q("SELECT COUNT(*) AS n FROM task_graph")[0].n === tasksBeforeC + 1, evidence.C);

  if (!AUTO) {
    await sleep(STUB ? 3000 : 5000);
    check("E-10: the rework task was NOT run without a human (still awaiting_approval, never assigned)", row(R).status === "awaiting_approval" && !row(R).assignedTo, { status: row(R).status });
  } else {
    const evR = await settledEvaluation(R, "e10_rework_chain_ms");
    evidence.R = { status: row(R).status, evaluation: evR };
    check("E-10 [autonomous]: the rework ran; if it fails again TERRY escalates (max 1 rework per chain)", evR.decision === "accepted" || (evR.decision === "escalate" && /máximo de 1 rework/.test(evR.reason)), evidence.R);
  }
  const detail = await (await local(`/v1/tasks/${B}`, T.api)).json();
  check("E-10: GET /v1/tasks/:id shows contract and evaluation (decision + reason)", detail.task?.contract?.acceptanceCriteria?.[0] === criterion391 && detail.task?.evaluation?.decision === "rework");
  const wake = q("SELECT COUNT(*) AS n FROM wake_events WHERE source = 'terry_evaluation'")[0].n;
  check("E-10: each decision left a terry_evaluation wake event", wake >= 3, { wake });

  // =========================== E-11 ===========================
  await stopRuntime();
  await startRuntime("e11");
  const callsAtE11 = inferences.length;
  // Count only the E-11 tasks and anything derived from them: in autonomous mode the orchestrator may
  // also plan the seeded goal on its own, which is unrelated to idempotency or budget.
  const e11Count = () => q("SELECT COUNT(*) AS n FROM task_graph WHERE title LIKE 'E-11%' OR title LIKE 'Rework: E-11%'")[0].n;
  const allTitles = () => q("SELECT title, status FROM task_graph").map((t) => `${t.title} [${t.status}]`);
  const idemBody = { goalId: "goal-qwen-e2e", title: "E-11 idempotencia", idempotencyKey: `e11-idem-${RUN}`, executionScope: "local_analysis", riskClass: 1,
    acceptanceCriteria: [criterion391], budget: E10_BUDGET, metadata: { description: "Work out 17 * 23 mentally, then call task_done with the number." } };
  const first = await local("/v1/tasks", T.api, { method: "POST", body: JSON.stringify(idemBody) });
  const firstJson = await first.json();
  const second = await local("/v1/tasks", T.api, { method: "POST", body: JSON.stringify({ ...idemBody, title: "E-11 idempotencia (otro título)" }) });
  const secondJson = await second.json();
  evidence.idem = { first: { status: first.status, taskId: firstJson.taskId }, second: { status: second.status, taskId: secondJson.taskId, duplicate: secondJson.duplicate }, e11Tasks: e11Count(), allTasks: allTitles() };
  check("E-11 [idempotencia]: the repeated idempotencyKey returns the same task (200, duplicate) and creates nothing",
    first.status === 202 && second.status === 200 && secondJson.duplicate === true && secondJson.taskId === firstJson.taskId && !("approvalToken" in secondJson)
      && e11Count() === 1, evidence.idem);
  let third;
  if (!AUTO) {
    // The human rejects it; the key still maps to that task and a replay never re-opens or re-runs it.
    check("E-11 [idempotencia]: a human rejects the task", (await humanReject(firstJson.taskId)).status === 200);
    third = await (await local("/v1/tasks", T.api, { method: "POST", body: JSON.stringify(idemBody) })).json();
    check("E-11 [idempotencia]: replay after the human decision: same task, still cancelled, nothing new, no model call",
      third.duplicate === true && third.taskId === firstJson.taskId && third.taskStatus === "cancelled" && e11Count() === 1 && inferences.length === callsAtE11, third);
  } else {
    await until(() => evaluation(firstJson.taskId), SETTLE_MS, "idempotent task evaluation");
    const callsBefore = inferences.length;
    third = await (await local("/v1/tasks", T.api, { method: "POST", body: JSON.stringify(idemBody) })).json();
    await sleep(2000);
    check("E-11 [idempotencia]: replay after completion: same task, nothing new, no new model call",
      third.duplicate === true && third.taskId === firstJson.taskId && e11Count() === 1 && inferences.length === callsBefore, third);
  }

  // Budget: 50 tokens is less than any real prompt -> the first model call already exceeds it.
  const infBefore = inferences.length;
  const P = await submit({ goalId: "goal-qwen-e2e", title: "E-11 presupuesto", idempotencyKey: `e11-budget-${RUN}`, executionScope: "local_analysis", riskClass: 1,
    acceptanceCriteria: [criterion391], budget: { maxTokens: 50, maxMinutes: E10_BUDGET.maxMinutes },
    metadata: { description: "Work out 17 * 23 mentally, then call task_done with the number." } });
  const evP = await settledEvaluation(P, "e11_budget_ms");
  const resP = output(P);
  evidence.budget = { status: row(P).status, retryCount: row(P).retryCount, failureReason: resP.failureReason, output: String(resP.output).slice(0, 200), tokens: resP.evidence?.tokens, modelCalls: inferences.length - infBefore, evaluation: evP };
  check("E-11 [presupuesto]: the task failed with budget_exceeded, no retry",
    row(P).status === "failed" && row(P).retryCount === 0 && resP.failureReason === "budget_exceeded" && /^budget_exceeded: \d+ tokens used > budget\.maxTokens 50/.test(resP.output), evidence.budget);
  check("E-11 [presupuesto]: exactly one model call, only the local provider enabled (never another provider)",
    inferences.length - infBefore === 1 && modelInfo.enabledProviders.join(",") === "local" && (!STUB || stub.requests.filter((r) => r.title === "E-11 presupuesto").length === 1), { calls: inferences.length - infBefore, providers: modelInfo.enabledProviders });
  check("E-11 [presupuesto]: TERRY escalated by rule (no brain call, no rework, nothing re-sent)",
    evP.decision === "escalate" && evP.evaluator === "rule" && !evP.reworkTaskId && /otro proveedor/.test(evP.reason)
      && e11Count() === 2, evP);

  const callsAfterBudget = inferences.length;
  await sleep(STUB ? 3000 : 10000);
  check("E-11 [presupuesto]: it stays failed (the orchestrator does not replan or re-queue it) and the model is not called again",
    row(P).status === "failed" && inferences.length === callsAfterBudget && e11Count() === 2, { status: row(P).status });

  check("no file was written in the worker workspace", readdirSync(workspace).length === 0, readdirSync(workspace));
  timings.modelCalls = inferences.length;
  timings.evaluationCalls = evaluationCalls.length;
  timings.inferenceMs = inferences.map((i) => i.ms);
  timings.evaluationMs = evaluationCalls.map((i) => i.ms);
  verdict = "PASSED";
} catch (e) {
  failure = String(e?.message || e);
  console.error("E2E FAILED:", failure);
  const tail = runtimeLogs.filter((l) => !l.startsWith("@@TICK")).slice(-25)
    .map((l) => { try { const j = JSON.parse(l); return `${j.level} ${j.module}: ${j.message}`; } catch { return l; } });
  console.error("--- runtime log tail ---");
  for (const l of tail) console.error("  " + l.slice(0, 400));
} finally {
  try { if (child && child.exitCode === null) { const c = child; c.kill("SIGKILL"); await new Promise((r) => { c.once("exit", r); setTimeout(r, 5000); }); } } catch { /* gone */ }
  try { stub.server?.closeAllConnections(); stub.server?.close(); } catch { /* ignore */ }
  let cleaned = false;
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); cleaned = !existsSync(dir); } catch (e) { console.error("cleanup failed:", String(e)); }
  timings.totalMs = Date.now() - t0;
  console.log(`\nevidence: ${JSON.stringify(evidence, null, 2)}`);
  console.log(`mode: ${STUB ? "stub" : `local brain ${MODEL} at ${BASE_URL}`}, autonomy: ${AUTO ? "autonomous" : "supervised"}`);
  console.log(`timings: ${JSON.stringify(timings)}`);
  console.log(`temp dir removed: ${cleaned}`);
  console.log(`${assertions.filter((a) => a.ok).length}/${assertions.length} assertions passed\nE2E_EVALUATION_SLICE_${verdict}`);
  process.exit(verdict === "PASSED" && cleaned ? 0 : 1);
}
