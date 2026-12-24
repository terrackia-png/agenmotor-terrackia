#!/usr/bin/env node
/**
 * Two-goal vertical slice in AUTONOMY_MODE=autonomous with a scripted loopback model (no LLM, no
 * cloud, no spend, TERRACKIA_LOCAL_ONLY=true). Same runtime as qwen-slice.mjs (qwen-slice-runtime.ts).
 *
 *   TERRY (relay emulator) -> connector -> gateway/TerryBridge -> multi-goal Orchestrator
 *     -> LocalWorkerPool -> ProviderRegistry -> HTTP stub on 127.0.0.1 -> SQLite -> TERRY
 *
 * Proves: internal tasks run without task-level approval; a protected action waits as its own node
 * while the rest of its goal and another goal progress; restart resumes both goals; the lease stays
 * exclusive; the relay cannot approve; only the local approval channel releases the action, which
 * then runs exactly once with the approved arguments. Always removes its temp dir; exit 0 only if
 * every assertion holds.
 */
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:https";
import { createServer as createHttpServer } from "node:http";
import { replyChat } from "./stub-openai.mjs";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(join(root, "package.json"));
const wsDir = readdirSync(join(root, "node_modules/.pnpm")).find((d) => d.startsWith("ws@8."));
if (!wsDir) throw new Error("ws@8.x not found in node_modules/.pnpm (run pnpm install)");
const { WebSocketServer } = createRequire(join(root, "node_modules/.pnpm", wsDir, "node_modules/ws/"))("ws");
const Database = require("better-sqlite3");
const tsxLoader = import.meta.resolve("tsx");

const MODEL = "e2e-stub-model";
const TASK_TIMEOUT_MS = Number(process.env.E2E_TASK_TIMEOUT_MS || 60_000);
const TRACE = "approved-trace.txt";
const PROTECTED_COMMAND = `node -e "require('fs').appendFileSync('${TRACE}','x')"`;

const dir = mkdtempSync(join(tmpdir(), "terrackia-multigoal-"));
const workspace = join(dir, "workspace"); mkdirSync(workspace);
const T = { connector: "connector-" + randomUUID(), api: "api-" + randomUUID(), approval: "approval-" + randomUUID(), secure: "secure-" + randomUUID() };
const assertions = []; const timings = {};
const check = (name, ok, detail) => { assertions.push({ name, ok: Boolean(ok) }); console.log(`${ok ? "PASS" : "FAIL"}: ${name}${detail !== undefined ? " :: " + JSON.stringify(detail) : ""}`); if (!ok) throw new Error("ASSERTION FAILED: " + name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, what) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("timeout waiting for " + what); await sleep(200); } };
const t0 = Date.now();

// ---- scripted model: keyed on the task title; continues after a queued protected action
const stubRequests = [];
const completion = (message, finish) => ({ id: "chatcmpl-" + randomUUID(), object: "chat.completion", created: Math.floor(Date.now() / 1000), model: MODEL,
  choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: finish }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
const toolCall = (name, args) => completion({ content: null, tool_calls: [{ id: "call-" + randomUUID(), type: "function", function: { name, arguments: JSON.stringify(args) } }] }, "tool_calls");
const stub = createHttpServer((req, res) => {
  let raw = ""; req.on("data", (c) => { raw += c; }); req.on("end", () => {
    const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.method === "GET" && req.url === "/v1/models") return send(200, { object: "list", data: [{ id: MODEL, object: "model" }] });
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") return send(404, { error: "not found" });
    const body = JSON.parse(raw);
    const reply = (status, payload) => replyChat(res, status, payload, body);
    const msgs = body.messages || [];
    const title = (msgs.map((m) => String(m.content ?? "")).join("\n").match(/\*\*Title:\*\* (.*)/) || [])[1]?.trim() || "(probe)";
    const queuedBefore = msgs.some((m) => m.role === "tool" && String(m.content).startsWith("PROTECTED_ACTION_QUEUED"));
    stubRequests.push({ title, temperature: body.temperature ?? null });
    if (title === "G1 protected") return reply(200, queuedBefore ? toolCall("task_done", { summary: "protected action queued for approval; independent work done" }) : toolCall("exec", { command: PROTECTED_COMMAND }));
    if (title !== "(probe)") return reply(200, toolCall("task_done", { summary: `done: ${title}` }));
    return reply(200, completion({ content: "pong" }, "stop"));
  });
});

let server = null, wss = null, child = null, rival = null;
const runtimeLogs = [];
let verdict = "FAILED";
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => {
  try { child?.kill("SIGKILL"); rival?.kill("SIGKILL"); } catch { /* gone */ }
  try { stub.closeAllConnections(); stub.close(); } catch { /* ignore */ }
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* ignore */ }
  process.exit(130);
});
try {
  await new Promise((r) => stub.listen(0, "127.0.0.1", r));
  const BASE_URL = `http://127.0.0.1:${stub.address().port}/v1`;

  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  const frames = []; let agent = null; const pending = new Map();
  server = createServer({ key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) }, (req, res) => { res.writeHead(404); res.end(); });
  wss = new WebSocketServer({ noServer: true, handleProtocols: () => "terry-agent" });
  server.on("upgrade", (req, socket, head) => {
    const offered = String(req.headers["sec-websocket-protocol"] || "").split(",").map((s) => s.trim());
    if (req.url !== "/agent/connect" || !offered.includes(`terry-agent.${T.connector}`)) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      agent = ws;
      ws.on("message", (data) => { const s = data.toString(); if (s === "ping") { ws.send("pong"); return; } if (s === "pong") return; frames.push(s); try { const m = JSON.parse(s); pending.get(m.id)?.(m); } catch { /* ignore */ } });
      ws.on("close", () => { if (agent === ws) agent = null; });
    });
  });
  const relay = async (method, path, body = "") => {
    if (!agent) return { status: 503, text: '{"error":"AGENMOTOR_CONNECTOR_OFFLINE"}' };
    const id = randomUUID();
    const frame = JSON.stringify({ type: "request", id, method, path, body: body ? Buffer.from(body).toString("base64") : "" });
    frames.push(frame);
    const reply = await new Promise((r) => { const t = setTimeout(() => { pending.delete(id); r(null); }, 15000); pending.set(id, (m) => { clearTimeout(t); pending.delete(id); r(m); }); agent.send(frame); });
    if (!reply) return { status: 504, text: '{"error":"AGENMOTOR_CONNECTOR_TIMEOUT"}' };
    return { status: reply.status, text: Buffer.from(reply.body, "base64").toString() };
  };
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const relayPort = server.address().port;

  const dbFile = join(dir, "multigoal.sqlite");
  let gatewayPort = 0, recovered = null, modelInfo = null;
  const runtimeEnv = () => ({ ...process.env, TERRACKIA_LOCAL_ONLY: "true", AUTONOMY_MODE: "autonomous", NODE_TLS_REJECT_UNAUTHORIZED: undefined, NODE_EXTRA_CA_CERTS: join(dir, "c.pem"),
    E2E_DB: dbFile, E2E_PROVIDER_CONFIG: join(dir, "provider-config-does-not-exist.json"),
    QWEN_BASE_URL: BASE_URL, QWEN_MODEL: MODEL, QWEN_REQUEST_TIMEOUT_MS: "5000", WORKER_TEMPERATURE: "0",
    TERRY_SECURE_TOKEN: T.secure, ASSISTANT_API_TOKEN: T.api, ASSISTANT_APPROVAL_TOKEN: T.approval,
    TERRY_REMOTE_BRIDGE_ENABLED: "true", TERRY_WORKER_URL: `https://127.0.0.1:${relayPort}`, TERRY_AGENT_CONNECTOR_TOKEN: T.connector });
  const startRuntime = async () => {
    gatewayPort = 0; recovered = null; modelInfo = null;
    const readyBefore = runtimeLogs.filter((l) => l.startsWith("@@READY")).length;
    child = spawn(process.execPath, ["--import", tsxLoader, join(root, "scripts/e2e/qwen-slice-runtime.ts")], { cwd: workspace, stdio: ["ignore", "pipe", "pipe"], env: runtimeEnv() });
    const onData = (d) => { for (const line of d.toString().split("\n")) { if (!line) continue; runtimeLogs.push(line); if (process.env.E2E_DEBUG) console.log("  [rt] " + line.slice(0, 220));
      const m = line.match(/^@@(\w+) (.*)$/); if (!m) continue;
      if (m[1] === "RECOVERED") recovered = JSON.parse(m[2]);
      if (m[1] === "GATEWAY") gatewayPort = JSON.parse(m[2]).port;
      if (m[1] === "MODEL") modelInfo = JSON.parse(m[2]); } };
    child.stdout.on("data", onData); child.stderr.on("data", onData);
    await until(() => gatewayPort && runtimeLogs.filter((l) => l.startsWith("@@READY")).length > readyBefore, 90000, "runtime READY");
    await until(() => agent, 20000, "connector to connect to the relay");
  };
  const stopRuntime = async () => { if (!child || child.exitCode !== null) return; const c = child; c.kill("SIGKILL"); await new Promise((r) => c.once("exit", r)); agent = null; };
  const local = (path, token, init = {}) => fetch(`http://127.0.0.1:${gatewayPort}${path}`, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...init.headers } });
  const q = (sql, ...p) => { const d = new Database(dbFile, { readonly: true }); try { return d.prepare(sql).all(...p); } finally { d.close(); } };
  const taskStatus = (id) => q("SELECT status FROM task_graph WHERE id = ?", id)[0]?.status;
  const goalStatus = (id) => q("SELECT status FROM goals WHERE id = ?", id)[0]?.status;
  const actions = () => { try { return q("SELECT id, node_task_id AS node, approval_id AS approval, status, tool_name AS tool FROM protected_actions"); } catch { return []; } };
  const submit = async (goalId, title) => {
    const r = await relay("POST", "/v1/tasks", JSON.stringify({ goalId, title, metadata: { description: title } }));
    const body = JSON.parse(r.text);
    check(`[${title}] TERRY -> relay: 202 queued, no approval token, no task-level approval needed`, r.status === 202 && body.status === "queued" && !/approvalToken|[a-f0-9]{64}/.test(r.text), { status: r.status, taskStatus: body.status });
    return body.taskId;
  };

  let t = Date.now();
  await startRuntime();
  timings.runtimeStartMs = Date.now() - t;
  check("runtime in AUTONOMY_MODE=autonomous, local-only, loopback stub model, cost 0", modelInfo?.autonomyMode === "autonomous" && modelInfo.enabledProviders.join(",") === "local" && modelInfo.costPerToken.every((c) => c === 0), modelInfo);
  { const d = new Database(dbFile, { timeout: 5000 }); try { d.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES ('goal-b','Goal B','second goal','completed',datetime('now'))").run(); } finally { d.close(); } }

  // ---- three internal tasks across two goals, no task-level approval
  t = Date.now();
  const P = await submit("goal-qwen-e2e", "G1 protected");
  const I1 = await submit("goal-qwen-e2e", "G1 independent");
  const G2 = await submit("goal-b", "G2 work");
  await until(() => [P, I1, G2].every((id) => taskStatus(id) === "completed") && actions().length === 1, TASK_TIMEOUT_MS, "both goals to progress");
  timings.twoGoals_ms = Date.now() - t;
  const [action] = actions();
  check("the protected command became its own awaiting_approval node; nothing executed", action.tool === "exec" && action.status === "awaiting_approval" && taskStatus(action.node) === "awaiting_approval" && !existsSync(join(workspace, TRACE)), action);
  check("the origin task continued and completed while its protected action waits", taskStatus(P) === "completed");
  check("another task of the SAME goal completed while the action waits", taskStatus(I1) === "completed");
  check("ANOTHER goal progressed and completed (reopened on submit)", taskStatus(G2) === "completed" && goalStatus("goal-b") === "completed");
  check("goal with the pending action stays active (not complete until the action resolves)", goalStatus("goal-qwen-e2e") === "active");

  // ---- the relay can never approve
  const viaRelay = await relay("POST", `/v1/tool-approvals/${action.approval}/approve`, JSON.stringify({ confirm: true }));
  check("relay cannot approve the protected action (route refused, still awaiting)", viaRelay.status !== 200 && actions()[0].status === "awaiting_approval" && !existsSync(join(workspace, TRACE)), { status: viaRelay.status });

  // ---- restart resumes both goals
  await stopRuntime();
  await startRuntime();
  check("restart recovers nothing and the action node is still awaiting approval", recovered && recovered.retried.length === 0 && recovered.failed.length === 0 && actions()[0].status === "awaiting_approval", recovered);
  const goalsKv = JSON.parse(q("SELECT value FROM kv WHERE key = 'orchestrator.goals'")[0]?.value || "{}");
  check("per-goal orchestrator state persisted under the fenced kv key orchestrator.goals", Object.keys(goalsKv).includes("goal-qwen-e2e"), Object.keys(goalsKv));
  t = Date.now();
  const R1 = await submit("goal-qwen-e2e", "G1 after restart");
  const R2 = await submit("goal-b", "G2 after restart");
  await until(() => taskStatus(R1) === "completed" && taskStatus(R2) === "completed", TASK_TIMEOUT_MS, "both goals after restart");
  timings.afterRestart_ms = Date.now() - t;
  check("after restart both goals progress again", taskStatus(R1) === "completed" && taskStatus(R2) === "completed" && goalStatus("goal-b") === "completed");

  // ---- the lease stays exclusive: a second runtime on the same DB must not start
  const rivalLogs = [];
  rival = spawn(process.execPath, ["--import", tsxLoader, join(root, "scripts/e2e/qwen-slice-runtime.ts")], { cwd: workspace, stdio: ["ignore", "pipe", "pipe"], env: { ...runtimeEnv(), TERRY_REMOTE_BRIDGE_ENABLED: "false" } });
  rival.stdout.on("data", (d) => rivalLogs.push(d.toString())); rival.stderr.on("data", (d) => rivalLogs.push(d.toString()));
  const rivalExit = await new Promise((r) => { const tm = setTimeout(() => r("timeout"), 60000); rival.once("exit", (code) => { clearTimeout(tm); r(code); }); });
  check("lease is exclusive: a second runtime on the same DB exits without becoming READY", rivalExit !== 0 && rivalExit !== "timeout" && !rivalLogs.join("").includes("@@READY"), { exit: rivalExit });
  rival = null;

  // ---- only the local approval channel releases the action; it runs once with the approved args
  const listed = await (await local("/v1/tool-approvals", T.approval)).json();
  const shown = listed.approvals.find((a) => a.id === action.approval);
  check("approver sees the exact command, its protected class and provenance",
    !!shown && shown.args.command === PROTECTED_COMMAND && shown.protectedAction?.actionClass === "protegida_sistema"
      && shown.protectedAction?.provenance?.originTaskId === P && shown.protectedAction?.provenance?.source === "model_tool_call", shown?.protectedAction);
  t = Date.now();
  const approved = await local(`/v1/tool-approvals/${action.approval}/approve`, T.approval, { method: "POST", body: JSON.stringify({ confirm: true }) });
  check("local approval channel approves (approval scope)", approved.status === 200);
  await until(() => actions()[0].status === "executed", TASK_TIMEOUT_MS, "protected action to execute");
  timings.approvedExecution_ms = Date.now() - t;
  await sleep(1500);
  check("approved action ran exactly once with the approved arguments", readFileSync(join(workspace, TRACE), "utf8") === "x" && taskStatus(action.node) === "completed", { trace: readFileSync(join(workspace, TRACE), "utf8") });
  check("the one-use approval is consumed", q("SELECT status FROM tool_action_approvals WHERE id = ?", action.approval)[0].status === "consumed");
  await until(() => goalStatus("goal-qwen-e2e") === "completed", TASK_TIMEOUT_MS, "goal 1 to complete");
  check("goal 1 completes once its protected action resolved", goalStatus("goal-qwen-e2e") === "completed");

  const all = frames.join("\n");
  check("no approval token / 64-hex secret crossed the relay", !/approvalToken|approval_token/i.test(all) && !/[a-f0-9]{64}/.test(all), { frames: frames.length });
  check("none of the local credentials crossed the relay", ![T.api, T.approval, T.secure].some((s) => all.includes(s)));
  check("every worker inference carried WORKER_TEMPERATURE=0", stubRequests.filter((r) => r.title !== "(probe)").every((r) => r.temperature === 0), stubRequests.length);
  verdict = "PASSED";
} catch (e) {
  console.error("E2E FAILED:", String(e?.message || e));
  const tail = runtimeLogs.filter((l) => !l.startsWith("@@TICK")).slice(-25).map((l) => { try { const j = JSON.parse(l); return `${j.level} ${j.module}: ${j.message}`; } catch { return l; } });
  console.error("--- runtime log tail ---"); for (const l of tail) console.error("  " + l.slice(0, 400));
} finally {
  for (const c of [child, rival]) { try { if (c && c.exitCode === null) { c.kill("SIGKILL"); await new Promise((r) => { c.once("exit", r); setTimeout(r, 5000); }); } } catch { /* gone */ } }
  try { wss?.close(); } catch { /* ignore */ }
  try { server?.close(); } catch { /* ignore */ }
  try { stub.closeAllConnections(); stub.close(); } catch { /* ignore */ }
  let cleaned = false;
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); cleaned = !existsSync(dir); } catch (e) { console.error("cleanup failed:", String(e)); }
  timings.totalMs = Date.now() - t0;
  console.log(`\ntimings: ${JSON.stringify(timings)}`);
  console.log(`temp dir removed: ${cleaned}`);
  console.log(`${assertions.filter((a) => a.ok).length}/${assertions.length} assertions passed\nE2E_MULTI_GOAL_${verdict}`);
  process.exit(verdict === "PASSED" && cleaned ? 0 : 1);
}
