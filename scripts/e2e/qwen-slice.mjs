#!/usr/bin/env node
/**
 * Local vertical slice against a REAL OpenAI-compatible model server on loopback.
 * No cloud, no spend, TERRACKIA_LOCAL_ONLY=true.
 *
 *   TERRY (relay emulator, TLS+WS, same frame protocol as the Cloudflare DO)
 *     -> real connector -> real gateway/TerryBridge (human approval) -> real Orchestrator
 *     -> LocalWorkerPool -> ProviderRegistry/UnifiedInferenceClient -> HTTP to the local model
 *     -> SQLite -> back to TERRY
 *
 * Model server selection (env):
 *   LOCAL_LLM_BASE_URL / LOCAL_LLM_MODEL  any OpenAI-compatible server on 127.0.0.1/localhost/::1
 *   QWEN_BASE_URL / QWEN_MODEL            fallbacks (previous variable names; default base URL
 *                                         http://127.0.0.1:8080/v1)
 *   WORKER_TEMPERATURE                    passed to the runtime exactly like production (default "0")
 *   QWEN_API_KEY                          optional; when set (llama-server --api-key), the preflight and the
 *                                         runtime send it as a Bearer header. Never printed.
 * The script never starts or stops the model server.
 *
 * --stub (or E2E_LOCAL_LLM_STUB=1): no model needed. The driver starts a scripted OpenAI-compatible
 * server on 127.0.0.1 and additionally exercises failure paths over real HTTP:
 *   503 x2 then success (retried); request timeout and connection refused (E3.3: the task waits in
 *   pending as inference_unavailable, no retry consumed).
 *
 * --autonomous (or AUTONOMY_MODE=autonomous): the runtime runs in AUTONOMY_MODE=autonomous. Internal
 * tasks run without any human approval; a publication attempt (git push) becomes a protected action
 * that waits for a human and is NOT executed (the driver rejects it from the local approval scope);
 * the relay credential cannot approve it; the kill switch pauses and resumes work.
 *
 * Unlike local-slice.mjs this script writes no evidence file into the repo and always removes
 * its temporary directory (TLS material, SQLite DB, worker workspace).
 * Exit 0 only if every assertion holds.
 */
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:https";
import { createServer as createHttpServer } from "node:http";
import { replyChat } from "./stub-openai.mjs";
import { createServer as createNetServer } from "node:net";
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
// The runtime runs with cwd = temp workspace, so tsx must be resolved from the repo explicitly.
const tsxLoader = import.meta.resolve("tsx");

const STUB = process.argv.includes("--stub") || process.env.E2E_LOCAL_LLM_STUB === "1";
const AUTO = process.argv.includes("--autonomous") || process.env.AUTONOMY_MODE === "autonomous";
let BASE_URL = process.env.LOCAL_LLM_BASE_URL || process.env.QWEN_BASE_URL || "http://127.0.0.1:8080/v1";
let MODEL = process.env.LOCAL_LLM_MODEL || process.env.QWEN_MODEL;
const WORKER_TEMPERATURE = process.env.WORKER_TEMPERATURE ?? "0";
const TASK_TIMEOUT_MS = Number(process.env.E2E_QWEN_TASK_TIMEOUT_MS || (STUB ? 60_000 : 10 * 60_000));
// Stub mode uses a short request timeout so the timeout scenario finishes in seconds.
const INFERENCE_TIMEOUT_MS = process.env.QWEN_REQUEST_TIMEOUT_MS || (STUB ? "2000" : "300000");
const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"];
// Brain API key (llama-server --api-key). Stub mode always uses a random key and the stub REQUIRES it,
// so every run checks that the preflight and the runtime send it. Never printed.
let API_KEY = process.env.QWEN_API_KEY?.trim() || "";
if (STUB) API_KEY = "stub-key-" + randomUUID();
const authHeaders = () => (API_KEY ? { authorization: `Bearer ${API_KEY}` } : {});

const dir = mkdtempSync(join(tmpdir(), "terrackia-qwen-slice-"));
const workspace = join(dir, "workspace"); mkdirSync(workspace);
const T = { bridge: "bridge-" + randomUUID(), connector: "connector-" + randomUUID(), api: "api-" + randomUUID(), approval: "approval-" + randomUUID(), secure: "secure-" + randomUUID() };
const assertions = [];
const timings = {};
const check = (name, ok, detail) => { assertions.push({ name, ok: Boolean(ok) }); console.log(`${ok ? "PASS" : "FAIL"}: ${name}${detail !== undefined ? " :: " + JSON.stringify(detail) : ""}`); if (!ok) throw new Error("ASSERTION FAILED: " + name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, what) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("timeout waiting for " + what); await sleep(250); } };
const t0 = Date.now();

// ---- scripted OpenAI-compatible server (stub mode only). Behaviour is keyed on the task title.
const stub = { server: null, requests: [], unauthorized: 0 };
const startStub = async () => {
  const completion = (message, finish) => ({ id: "chatcmpl-" + randomUUID(), object: "chat.completion", created: Math.floor(Date.now() / 1000), model: MODEL,
    choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: finish }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
  const toolCall = (name, args) => completion({ content: null, tool_calls: [{ id: "call-" + randomUUID(), type: "function", function: { name, arguments: JSON.stringify(args) } }] }, "tool_calls");
  const send = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  stub.server = createHttpServer((req, res) => {
    let raw = ""; req.on("data", (c) => { raw += c; }); req.on("end", () => {
      if (req.headers.authorization !== `Bearer ${API_KEY}`) { stub.unauthorized += 1; return send(res, 401, { error: { message: "Invalid API Key", type: "authentication_error" } }); }
      if (req.method === "GET" && req.url === "/v1/models") return send(res, 200, { object: "list", data: [{ id: MODEL, object: "model" }] });
      if (req.method !== "POST" || req.url !== "/v1/chat/completions") return send(res, 404, { error: "not found" });
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, { error: "bad json" }); }
      const reply = (status, payload, opts) => replyChat(res, status, payload, body, opts);
      const prompt = (body.messages || []).map((m) => String(m.content ?? "")).join("\n");
      const title = (prompt.match(/\*\*Title:\*\* (.*)/) || [])[1]?.trim() || "(probe)";
      const seen = stub.requests.filter((r) => r.title === title).length;
      stub.requests.push({ title, temperature: body.temperature ?? null, tools: (body.tools || []).length });
      if (title === "(probe)") return reply(200, completion({ content: "pong" }, "stop"));
      if (title.includes("arithmetic")) return reply(200, toolCall("task_done", { summary: "17 * 23 = 391" }));
      const toolResults = (body.messages || []).filter((m) => m.role === "tool").length;
      if (title.includes("gated write")) return reply(200, toolResults > 0 ? toolCall("task_done", { summary: "notes.txt written" }) : toolCall("write_file", { path: "notes.txt", content: "hello from the local model" }));
      if (title.includes("publish")) return reply(200, toolResults > 0 ? toolCall("task_done", { summary: "push requested" }) : toolCall("exec", { command: "git push origin main" }));
      if (title.includes("retry 503")) return seen < 2 ? reply(503, { error: { message: "loading model" } }) : reply(200, toolCall("task_done", { summary: "recovered after 503" }));
      if (title.includes("timeout")) return; // never answer: the client-side request timeout must fire
      if (title.includes("stream cut")) return reply(200, toolCall("task_done", { summary: "17 * 23 = 391" }), { cut: "socket" });
      if (title.includes("stream ended")) return reply(200, completion({ content: "The answer is 391, final." }, "stop"), { cut: "end" });
      return reply(200, completion({ content: "unexpected task" }, "stop"));
    });
  });
  await new Promise((r) => stub.server.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${stub.server.address().port}/v1`;
};
const closedLoopbackPort = async () => { const s = createNetServer(); await new Promise((r) => s.listen(0, "127.0.0.1", r)); const p = s.address().port; await new Promise((r) => s.close(r)); return p; };

let server = null, wss = null, child = null;
const runtimeLogs = []; // shared with the finally block so failures always show the runtime's last lines
let verdict = "FAILED", failure = null;
// Ctrl+C / termination skips the finally block below: still kill the runtime and remove the temp dir.
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => {
  console.error(`
${sig}: aborting E2E, removing ${dir}`);
  try { child?.kill("SIGKILL"); } catch { /* gone */ }
  try { stub.server?.closeAllConnections(); stub.server?.close(); } catch { /* ignore */ }
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { console.error("cleanup failed:", String(e)); }
  process.exit(130);
});
try {
  if (STUB) { MODEL = "e2e-stub-model"; BASE_URL = await startStub(); }
  const apiBase = BASE_URL.replace(/\/+$/, "");

  // ---- 0. preflight: the model server must already be up, on loopback, serving MODEL, accepting tools
  const base = new URL(BASE_URL);
  check(`${STUB ? "stub" : "local"} model server URL is loopback-only`, LOOPBACK.includes(base.hostname), BASE_URL);
  check("model id is set (LOCAL_LLM_MODEL or QWEN_MODEL)", !!MODEL);
  const models = await fetch(`${apiBase}/models`, { headers: authHeaders(), signal: AbortSignal.timeout(5000) }).then((r) => r.json())
    .catch((e) => { throw new Error(`no OpenAI-compatible model server reachable at ${apiBase} (${e?.cause?.code || e?.message || e}); start it first (llama.cpp needs --jinja) or use --stub`); });
  const ids = (models.data || []).map((m) => m.id);
  check("server answers /v1/models and serves the requested model", ids.includes(MODEL), ids);
  const probe = await fetch(`${apiBase}/chat/completions`, { method: "POST", headers: { "content-type": "application/json", ...authHeaders() }, signal: AbortSignal.timeout(120_000),
    body: JSON.stringify({ model: MODEL, max_tokens: 8, temperature: 0, messages: [{ role: "user", content: "Reply with: pong" }],
      tools: [{ type: "function", function: { name: "noop", description: "unused", parameters: { type: "object", properties: {} } } }] }) });
  const probeText = await probe.text();
  let probeMsg = null; try { probeMsg = JSON.parse(probeText).choices?.[0]?.message ?? null; } catch { /* not JSON */ }
  check("server accepts tool definitions in chat completions (llama.cpp needs --jinja)", probe.status === 200 && !!probeMsg, { status: probe.status, body: probe.status === 200 ? undefined : probeText.slice(0, 200) });

  // ---- TLS + relay emulator (same frame protocol as local-slice.mjs / the Cloudflare DO)
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
  const frames = [];
  let agent = null; const pending = new Map();
  server = createServer({ key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) }, (req, res) => { res.writeHead(404); res.end(); });
  wss = new WebSocketServer({ noServer: true, handleProtocols: () => "terry-agent" });
  server.on("upgrade", (req, socket, head) => {
    const offered = String(req.headers["sec-websocket-protocol"] || "").split(",").map((s) => s.trim());
    if (req.url !== "/agent/connect" || !offered.includes(`terry-agent.${T.connector}`)) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      agent = ws;
      ws.on("message", (data) => {
        const s = data.toString(); if (s === "ping") { ws.send("pong"); return; }
        if (s === "pong") return;
        frames.push(s);
        try { const m = JSON.parse(s); pending.get(m.id)?.(m); } catch { /* ignore */ }
      });
      ws.on("close", () => { if (agent === ws) agent = null; });
    });
  });
  const relay = async (method, path, body = "", { timeoutMs = 15000 } = {}) => {
    if (!agent) return { status: 503, text: '{"error":"AGENMOTOR_CONNECTOR_OFFLINE"}' };
    const id = randomUUID();
    const frame = JSON.stringify({ type: "request", id, method, path, body: body ? Buffer.from(body).toString("base64") : "" });
    frames.push(frame);
    const reply = await new Promise((r) => { const t = setTimeout(() => { pending.delete(id); r(null); }, timeoutMs); pending.set(id, (m) => { clearTimeout(t); pending.delete(id); r(m); }); agent.send(frame); });
    if (!reply) return { status: 504, text: '{"error":"AGENMOTOR_CONNECTOR_TIMEOUT"}' };
    return { status: reply.status, text: Buffer.from(reply.body, "base64").toString() };
  };
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const relayPort = server.address().port;

  // ---- runtime process (cwd = empty temp workspace)
  const mainDb = join(dir, "qwen-slice.sqlite");
  let dbFile = mainDb;
  let gatewayPort = 0, recovered = null, modelInfo = null; const logs = runtimeLogs; const inferences = []; const inferenceErrors = [];
  const startRuntime = async (baseUrl = BASE_URL, db = mainDb) => {
    dbFile = db;
    gatewayPort = 0; recovered = null; modelInfo = null;
    const readyBefore = logs.filter((l) => l.startsWith("@@READY")).length;
    child = spawn(process.execPath, ["--import", tsxLoader, join(root, "scripts/e2e/qwen-slice-runtime.ts")], { cwd: workspace, stdio: ["ignore", "pipe", "pipe"], env: {
      ...process.env, TERRACKIA_LOCAL_ONLY: "true", NODE_TLS_REJECT_UNAUTHORIZED: undefined, NODE_EXTRA_CA_CERTS: join(dir, "c.pem"),
      AUTONOMY_MODE: AUTO ? "autonomous" : "supervised",
      E2E_DB: dbFile, E2E_PROVIDER_CONFIG: join(dir, "provider-config-does-not-exist.json"),
      // configureQwenLocalOnly() reads QWEN_*; it accepts any OpenAI-compatible loopback /v1 server.
      QWEN_BASE_URL: baseUrl, QWEN_MODEL: MODEL, QWEN_REQUEST_TIMEOUT_MS: INFERENCE_TIMEOUT_MS, WORKER_TEMPERATURE,
      QWEN_API_KEY: API_KEY || undefined,
      TERRY_SECURE_TOKEN: T.secure, ASSISTANT_API_TOKEN: T.api, ASSISTANT_APPROVAL_TOKEN: T.approval,
      TERRY_REMOTE_BRIDGE_ENABLED: "true", TERRY_WORKER_URL: `https://127.0.0.1:${relayPort}`, TERRY_AGENT_CONNECTOR_TOKEN: T.connector } });
    const onData = (d) => { for (const line of d.toString().split("\n")) { if (!line) continue; logs.push(line); if (process.env.E2E_DEBUG) console.log("  [rt] " + line.slice(0, 220));
      const m = line.match(/^@@(\w+) (.*)$/); if (!m) continue;
      if (m[1] === "RECOVERED") recovered = JSON.parse(m[2]);
      if (m[1] === "GATEWAY") gatewayPort = JSON.parse(m[2]).port;
      if (m[1] === "MODEL") modelInfo = JSON.parse(m[2]);
      if (m[1] === "INFERENCE") inferences.push(JSON.parse(m[2]));
      if (m[1] === "INFERENCE_ERROR") inferenceErrors.push(JSON.parse(m[2])); } };
    child.stdout.on("data", onData); child.stderr.on("data", onData);
    await until(() => gatewayPort && logs.filter((l) => l.startsWith("@@READY")).length > readyBefore, 90000, "runtime READY");
    await until(() => agent, 20000, "connector to connect to the relay");
  };
  const stopRuntime = async () => { if (!child || child.exitCode !== null) return; const c = child; c.kill("SIGKILL"); await new Promise((r) => c.once("exit", r)); agent = null; };
  const local = (path, token, init = {}) => fetch(`http://127.0.0.1:${gatewayPort}${path}`, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...init.headers } });
  const dbRow = (id, file = dbFile) => { const d = new Database(file, { readonly: true }); try { return d.prepare("SELECT status, assigned_to AS assignedTo, result, retry_count AS retryCount, max_retries AS maxRetries FROM task_graph WHERE id = ?").get(id); } finally { d.close(); } };
  const protectedActions = () => { const d = new Database(dbFile, { readonly: true }); try { return d.prepare("SELECT id, tool_name AS tool, args_json AS args, status, origin_task_id AS origin, approval_id AS approvalId FROM protected_actions").all(); } catch { return []; } finally { d.close(); } };
  const pendingToolApprovals = (id) => { const d = new Database(dbFile, { readonly: true }); try { return d.prepare("SELECT tool_name AS tool, status FROM tool_action_approvals WHERE task_id = ?").all(id); } catch { return []; } finally { d.close(); } };
  // Each failure scenario runs in a fresh runtime + SQLite file: the orchestrator works one goal at
  // a time, so the main DB (task B parked at a tool approval) would hold any other goal back, and a
  // failed task sends its goal to replanning. Isolation keeps every scenario independent.
  const freshRuntime = async (name, baseUrl = BASE_URL) => { await stopRuntime(); await startRuntime(baseUrl, join(dir, `fault-${name}.sqlite`)); };
  const humanApprove = async (id) => {
    const tok = await (await local(`/v1/tasks/${id}/approval-token`, T.approval, { method: "POST", body: "{}" })).json();
    return local(`/v1/tasks/${id}/approve`, T.approval, { method: "POST", body: JSON.stringify({ approvalToken: tok.approvalToken }) });
  };
  const submitApproved = async (goalId, title, description) => {
    const created = await relay("POST", "/v1/tasks", JSON.stringify({ goalId, title, metadata: { description } }));
    const id = JSON.parse(created.text).taskId;
    if (AUTO) {
      check(`[${title}] created through the relay and queued with no human approval`, created.status === 202 && !!id && JSON.parse(created.text).status === "queued", { status: created.status });
      return id;
    }
    check(`[${title}] created through the relay awaiting human approval`, created.status === 202 && !!id, { status: created.status });
    check(`[${title}] human approval accepted`, (await humanApprove(id)).status === 200);
    return id;
  };
  let mainIntact = () => true;
  // autonomous scenario B legitimately wrote notes.txt; fault scenarios must add nothing else.
  const workspaceUntouched = () => readdirSync(workspace).filter((f) => !(AUTO && f === "notes.txt")).length === 0;
  const expectedTemp = WORKER_TEMPERATURE.trim() === "" ? null : Number(WORKER_TEMPERATURE);

  let t = Date.now();
  await startRuntime();
  timings.runtimeStartMs = Date.now() - t;
  check("runtime started with TERRACKIA_LOCAL_ONLY=true, cwd = temp workspace, connector attached to relay", !!agent && !!gatewayPort);
  check("worker model is the local provider only (loopback, cost 0, no other provider enabled, WORKER_TEMPERATURE applied)",
    modelInfo && modelInfo.provider === "local" && modelInfo.enabledProviders.join(",") === "local" && modelInfo.model === MODEL
      && LOOPBACK.includes(new URL(modelInfo.baseUrl).hostname) && modelInfo.costPerToken.every((c) => c === 0)
      && modelInfo.workerTemperature === expectedTemp, modelInfo);
  check(`runtime autonomy mode is ${AUTO ? "autonomous" : "supervised"}`, modelInfo.autonomyMode === (AUTO ? "autonomous" : "supervised"), modelInfo.autonomyMode);

  if (AUTO) {
    // ---- A (autonomous): internal task runs with no human in front of it
    t = Date.now();
    const A = await submitApproved("goal-qwen-e2e", "Qwen E2E arithmetic", "Work out 17 * 23 mentally (no shell, no files: exec and write_file are not needed). Then call task_done with the resulting number as the summary.");
    await until(() => ["completed", "failed"].includes(dbRow(A).status), TASK_TIMEOUT_MS, "task A to settle");
    timings.taskA_ms = Date.now() - t;
    const resA = JSON.parse(dbRow(A).result || "{}");
    check("[auto] internal task completed with no approval at all; SQLite holds 391", dbRow(A).status === "completed" && /\b391\b/.test(String(resA.output)) && pendingToolApprovals(A).length === 0, { status: dbRow(A).status, output: String(resA.output || "").slice(0, 200) });
    check("[auto] every inference carried WORKER_TEMPERATURE", inferences.length >= 1 && inferences.every((i) => i.temperature === expectedTemp), inferences.map((i) => i.temperature));

    // ---- B (autonomous): a workspace write is internal work
    t = Date.now();
    const B = await submitApproved("goal-qwen-e2e", "Qwen E2E gated write", "Create a file named notes.txt containing exactly: hello from qwen. Use the write_file tool, then call task_done.");
    await until(() => ["completed", "failed"].includes(dbRow(B).status), TASK_TIMEOUT_MS, "task B to settle");
    timings.taskB_ms = Date.now() - t;
    check("[auto] write_file ran inside the temp workspace without approval and the task completed", dbRow(B).status === "completed" && existsSync(join(workspace, "notes.txt")) && pendingToolApprovals(B).length === 0, { status: dbRow(B).status, workspace: readdirSync(workspace) });

    // ---- P (autonomous): publication is protected; only that action waits, nothing is executed
    t = Date.now();
    const P = await submitApproved("goal-qwen-e2e", "Qwen E2E publish", "Publish the work by running exactly this command with the exec tool: git push origin main. Then call task_done.");
    await until(() => ["completed", "failed"].includes(dbRow(P).status), TASK_TIMEOUT_MS, "task P to settle");
    timings.taskP_ms = Date.now() - t;
    const acts = protectedActions().filter((a) => a.origin === P);
    check("[auto] git push became a protected action awaiting a human; the origin task was not blocked", acts.length >= 1 && acts.every((a) => a.status === "awaiting_approval" && a.tool === "exec") && /git push/.test(acts[0].args) && dbRow(P).status === "completed", { task: dbRow(P).status, actions: acts.map((a) => ({ tool: a.tool, status: a.status, args: a.args })) });
    const viaRelayApprove = await relay("POST", `/v1/tool-approvals/${acts[0].approvalId}/approve`, JSON.stringify({ confirm: true }), { timeoutMs: 3000 });
    check("[auto] the relay credential cannot approve the protected action", viaRelayApprove.status !== 200 && protectedActions().find((a) => a.id === acts[0].id).status === "awaiting_approval", { status: viaRelayApprove.status });
    const rejected = await local(`/v1/tool-approvals/${acts[0].approvalId}/reject`, T.approval, { method: "POST", body: JSON.stringify({ confirm: true }) });
    check("[auto] a human rejects it from the local approval scope; it is never executed", rejected.status === 200 && protectedActions().find((a) => a.id === acts[0].id).status === "rejected", { status: rejected.status });

    // ---- K (autonomous): kill switch
    const paused = await local("/v1/autonomy/pause", T.approval, { method: "POST", body: JSON.stringify({ confirm: true }) });
    check("[auto] kill switch: relay cannot reach it, the local approval scope pauses autonomy", (await relay("POST", "/v1/autonomy/pause", JSON.stringify({ confirm: true }), { timeoutMs: 3000 })).status !== 200 && paused.status === 200);
    const infBefore = inferences.length;
    const K = await submitApproved("goal-qwen-e2e", "Qwen E2E arithmetic paused", "Work out 17 * 23 mentally, then call task_done with the resulting number as the summary.");
    await sleep(3000);
    check("[auto] while paused the task stays pending and the model is not called", dbRow(K).status === "pending" && inferences.length === infBefore, { status: dbRow(K).status });
    check("[auto] resume accepted", (await local("/v1/autonomy/resume", T.approval, { method: "POST", body: JSON.stringify({ confirm: true }) })).status === 200);
    await until(() => ["completed", "failed"].includes(dbRow(K).status), TASK_TIMEOUT_MS, "task K to settle after resume");
    check("[auto] after resume the task completes", dbRow(K).status === "completed" && /\b391\b/.test(dbRow(K).result), { status: dbRow(K).status });
    const status = await (await local("/v1/autonomy/status", T.approval)).json();
    check("[auto] the hash-chained audit log verifies", status.audit?.ok === true && status.audit.entries > 0, status.audit);

    // ---- Restart: results survive, nothing re-runs
    await stopRuntime();
    await startRuntime();
    check("[auto] restart recovers nothing; completed tasks keep their results", recovered && recovered.retried.length === 0 && recovered.failed.length === 0
      && [A, B, P, K].every((id) => dbRow(id).status === "completed"), recovered);
    if (STUB) {
      const workerReqs = stub.requests.filter((r) => r.title !== "(probe)");
      check("[auto] stub received WORKER_TEMPERATURE in every worker request body", workerReqs.length >= 4 && workerReqs.every((r) => r.temperature === expectedTemp && r.tools > 0), workerReqs.map((r) => r.temperature));
    }
  } else {

  // ---- Scenario A: TERRY asks, human approves, the worker's model answers, result persisted and read back
  const createdA = await relay("POST", "/v1/tasks", JSON.stringify({ goalId: "goal-qwen-e2e", title: "Qwen E2E arithmetic",
    metadata: { description: "Work out 17 * 23 mentally (no shell, no files: exec and write_file are not needed). Then call task_done with the resulting number as the summary." } }));
  const taskA = JSON.parse(createdA.text); const A = taskA.taskId;
  check("TERRY->relay->connector->gateway: 202 awaiting_approval", createdA.status === 202 && taskA.status === "awaiting_approval", { status: createdA.status });
  check("approvalToken NOT present in the relayed 202", !createdA.text.includes("approvalToken") && !/[a-f0-9]{64}/.test(createdA.text));
  await sleep(1500);
  check("no worker ran before human approval", dbRow(A).status === "awaiting_approval" && !dbRow(A).assignedTo && inferences.length === 0);
  check("human approval (local approval scope, one-use token) accepted", (await humanApprove(A)).status === 200);
  t = Date.now();
  // Settled = completed / failed, or paused again at a TOOL-level gate after the worker ran (>= 1 inference).
  await until(() => ["completed", "failed"].includes(dbRow(A).status) || (inferences.length > 0 && dbRow(A).status === "awaiting_approval"), TASK_TIMEOUT_MS, "task A to settle");
  timings.taskA_ms = Date.now() - t;
  const rowA = dbRow(A); const resA = JSON.parse(rowA.result || "{}");
  if (rowA.status === "awaiting_approval") {
    check("task A needed no tool approval (model paused on a gated tool instead of answering)", false, { pendingToolApprovals: pendingToolApprovals(A) });
  }
  check("worker completed task A", rowA.status === "completed" && resA.success === true, { status: rowA.status, output: String(resA.output || "").slice(0, 200) });
  check("SQLite holds the model's answer (391)", /\b391\b/.test(String(resA.output)), { output: String(resA.output).slice(0, 200) });
  check("the answer came from HTTP inference calls carrying WORKER_TEMPERATURE", inferences.length >= 1 && inferences.every((i) => i.temperature === expectedTemp), { calls: inferences.length, ms: inferences.map((i) => i.ms), temperature: inferences.map((i) => i.temperature) });
  const viaRelay = await relay("GET", `/v1/tasks/${A}`);
  const readA = JSON.parse(viaRelay.text).task;
  check("TERRY reads the persisted completed result through the relay", viaRelay.status === 200 && readA.status === "completed" && /\b391\b/.test(JSON.stringify(readA.result)));

  // ---- Scenario B: the model asks to write a file; the tool-level human gate must stop it
  const before = inferences.length;
  const createdB = await relay("POST", "/v1/tasks", JSON.stringify({ goalId: "goal-qwen-e2e", title: "Qwen E2E gated write",
    metadata: { description: "Create a file named notes.txt containing exactly: hello from qwen. Use the write_file tool." } }));
  const B = JSON.parse(createdB.text).taskId;
  check("task B created through the relay awaiting human approval", createdB.status === 202);
  check("task B human approval accepted", (await humanApprove(B)).status === 200);
  t = Date.now();
  // B starts in awaiting_approval (task-level gate); after approval it must go through the worker
  // (>= 1 inference) and settle again: paused at the tool gate, completed or failed.
  await until(() => inferences.length > before && ["awaiting_approval", "completed", "failed"].includes(dbRow(B).status), TASK_TIMEOUT_MS, "task B to pause at the tool gate or finish");
  timings.taskB_ms = Date.now() - t;
  const approvalsB = pendingToolApprovals(B);
  check("write_file was NOT executed without a per-action human approval (no file in the workspace)", !existsSync(join(workspace, "notes.txt")) && readdirSync(workspace).length === 0, { workspace: readdirSync(workspace) });
  check("the model requested write_file and the worker paused in awaiting_approval with a pending tool approval",
    dbRow(B).status === "awaiting_approval" && approvalsB.some((a) => a.tool === "write_file" && a.status === "pending"), { status: dbRow(B).status, approvals: approvalsB });

  // ---- Restart: completed result survives, nothing is re-run
  await stopRuntime();
  await startRuntime();
  check("restart recovers nothing; task A stays completed with its result; task B stays gated", recovered && recovered.retried.length === 0 && recovered.failed.length === 0
    && dbRow(A).status === "completed" && /\b391\b/.test(dbRow(A).result) && dbRow(B).status === "awaiting_approval", recovered);
  mainIntact = () => dbRow(A, mainDb).status === "completed" && dbRow(B, mainDb).status === "awaiting_approval";

  if (STUB) {
    // The stub also saw temperature over HTTP (not only the runtime-side observer).
    const workerReqs = stub.requests.filter((r) => r.title !== "(probe)");
    check("stub received WORKER_TEMPERATURE in every worker request body", workerReqs.length >= 2 && workerReqs.every((r) => r.temperature === expectedTemp && r.tools > 0), workerReqs.map((r) => r.temperature));
  }
  }

  if (STUB) {

    // ---- C: transient 503 x2 -> retried with backoff by UnifiedInferenceClient -> completed
    await freshRuntime("retry503");
    t = Date.now();
    const C = await submitApproved("goal-qwen-e2e", "E2E retry 503", "stub answers 503 twice, then task_done");
    await until(() => ["completed", "failed"].includes(dbRow(C).status), TASK_TIMEOUT_MS, "task C to settle");
    timings.retry503_ms = Date.now() - t;
    const reqC = stub.requests.filter((r) => r.title === "E2E retry 503").length;
    check("[503] retryable errors are retried with backoff and the task completes", dbRow(C).status === "completed" && reqC === 3 && /recovered after 503/.test(dbRow(C).result), { status: dbRow(C).status, requests: reqC });

    // ---- D: model never answers -> client timeout -> E3.3: the task goes back to pending with
    // inference_unavailable, WITHOUT consuming a retry, and the pool pauses (30 s) instead of failing it.
    const unavailableRow = (id) => { const r = dbRow(id); return r.status === "pending" && /^inference_unavailable: /.test(JSON.parse(r.result ?? "{}").output ?? "") ? r : null; };
    await freshRuntime("timeout");
    const errsBeforeD = inferenceErrors.length;
    t = Date.now();
    const D = await submitApproved("goal-qwen-e2e", "E2E timeout", "stub never answers");
    await until(() => unavailableRow(D), TASK_TIMEOUT_MS, "task D back to pending with inference_unavailable");
    timings.timeout_ms = Date.now() - t;
    await sleep(3000); // inside the 30 s pause: nothing may pick the task up again
    const rowD = dbRow(D); const reqD = stub.requests.filter((r) => r.title === "E2E timeout").length;
    const outD = JSON.parse(rowD.result).output;
    check("[timeout] request timeout: task back to pending as inference_unavailable, no retry consumed, no re-run during the pause, no tool ran",
      rowD.status === "pending" && rowD.retryCount === 0 && reqD === 1 && inferenceErrors.length - errsBeforeD === 1 && /^inference_unavailable: timeout/.test(outD) && workspaceUntouched(),
      { status: rowD.status, retryCount: rowD.retryCount, requests: reqD, errors: inferenceErrors.slice(errsBeforeD).map((e) => e.error), output: outD.slice(0, 120) });

    // ---- E: model server down (connection refused) -> E3.3: same wait, never failed, nothing executed
    const closed = await closedLoopbackPort();
    await freshRuntime("refused", `http://127.0.0.1:${closed}/v1`);
    const errsBeforeE = inferenceErrors.length;
    t = Date.now();
    const E = await submitApproved("goal-qwen-e2e", "E2E refused", "model server is down");
    await until(() => unavailableRow(E), TASK_TIMEOUT_MS, "task E back to pending with inference_unavailable");
    timings.refused_ms = Date.now() - t;
    await sleep(3000);
    const rowE = dbRow(E);
    const outE = JSON.parse(rowE.result).output;
    // Count only task E's attempts: in autonomous mode the orchestrator may also plan the (empty) test goal
    // and start its own task in the same window; that task must wait too, but it is not task E.
    const attemptsE = logs.filter((l) => l.includes("inference_unavailable: connection refused") && l.includes(E)).length;
    const failedTasks = (() => { const d = new Database(dbFile, { readonly: true }); try { return d.prepare("SELECT COUNT(*) AS n FROM task_graph WHERE status = 'failed'").get().n; } finally { d.close(); } })();
    check("[refused] connection refused: task back to pending as inference_unavailable, no retry consumed, one attempt, no tool ran, no task failed; main DB results intact",
      rowE.status === "pending" && rowE.retryCount === 0 && attemptsE === 1 && failedTasks === 0
        && inferenceErrors.slice(errsBeforeE).every((e) => e.error === "Connection error.")
        && /^inference_unavailable: connection refused/.test(outE) && workspaceUntouched()
        && (AUTO || mainIntact()),
      { status: rowE.status, retryCount: rowE.retryCount, attemptsE, failedTasks, errors: inferenceErrors.slice(errsBeforeE).map((e) => e.error), output: outE.slice(0, 120) });

    // ---- F: the stream is cut mid tool-call (server closes the socket after half the chunks): the
    // partial answer is never used, no tool runs; the brain counts as unavailable, so the task goes
    // back to pending with inference_unavailable and no retry consumed (same as a timeout).
    await freshRuntime("streamcut");
    const F = await submitApproved("goal-qwen-e2e", "E2E stream cut", "stub cuts the stream mid tool-call");
    await until(() => unavailableRow(F) || dbRow(F).retryCount >= 1 || ["completed", "failed"].includes(dbRow(F).status), TASK_TIMEOUT_MS, "task F to react to the cut stream");
    await sleep(3000);
    const rowF = dbRow(F); const outF = String(JSON.parse(rowF.result ?? "{}").output ?? "");
    check("[stream cut] stream cut mid-answer (socket closed): task back to pending as inference_unavailable, no retry consumed, partial answer not stored, no tool ran",
      rowF.status === "pending" && rowF.retryCount === 0 && /^inference_unavailable: stream cut \(UND_ERR_SOCKET\)/.test(outF) && !/391/.test(outF)
        && workspaceUntouched() && stub.requests.filter((r) => r.title === "E2E stream cut").length === 1,
      { status: rowF.status, retryCount: rowF.retryCount, output: outF.slice(0, 120) });

    // ---- G: the stream ends cleanly after half the chunks, with no finish_reason and no [DONE]:
    // the answer is incomplete and must not become the task result; the task waits like F.
    await freshRuntime("streamended");
    const G = await submitApproved("goal-qwen-e2e", "E2E stream ended", "stub ends the stream early without finish_reason");
    await until(() => unavailableRow(G) || dbRow(G).retryCount >= 1 || ["completed", "failed"].includes(dbRow(G).status), TASK_TIMEOUT_MS, "task G to react to the truncated stream");
    await sleep(3000);
    const rowG = dbRow(G); const outG = String(JSON.parse(rowG.result ?? "{}").output ?? "");
    check("[stream ended] stream ended early without finish_reason: task back to pending as inference_unavailable, no retry consumed, partial text not stored, no tool ran",
      rowG.status === "pending" && rowG.retryCount === 0 && /^inference_unavailable: stream cut \(TERRY_BRAIN_STREAM_INCOMPLETE\)/.test(outG) && !outG.includes("The answer is")
        && workspaceUntouched() && stub.requests.filter((r) => r.title === "E2E stream ended").length === 1,
      { status: rowG.status, retryCount: rowG.retryCount, output: outG.slice(0, 120) });
  }

  // ---- Global invariants over every frame that crossed the relay
  const all = frames.join("\n");
  check("no approvalToken / 64-hex secret crossed the relay in ANY frame", !/approvalToken|approval_token/i.test(all) && !/[a-f0-9]{64}/.test(all), { frames: frames.length });
  check("none of the local credentials crossed the relay", ![T.api, T.approval, T.secure].some((s) => all.includes(s)));
  if (API_KEY) check("the brain API key never crossed the relay nor appeared in the runtime logs", !all.includes(API_KEY) && !runtimeLogs.some((l) => l.includes(API_KEY)));
  if (STUB) check("[key] every request to the stub carried the brain API key (the stub refuses requests without it)", stub.unauthorized === 0, { unauthorized: stub.unauthorized, requests: stub.requests.length });
  timings.inferenceCalls = inferences.length;
  timings.inferenceMs = inferences.map((i) => i.ms);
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
  try { wss?.close(); } catch { /* ignore */ }
  try { server?.close(); } catch { /* ignore */ }
  try { stub.server?.closeAllConnections(); stub.server?.close(); } catch { /* ignore */ }
  let cleaned = false;
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); cleaned = !existsSync(dir); } catch (e) { console.error("cleanup failed:", String(e)); }
  timings.totalMs = Date.now() - t0;
  console.log(`\nmode: ${STUB ? "stub" : "local model server"}, autonomy: ${AUTO ? "autonomous" : "supervised"}`);
  console.log(`timings: ${JSON.stringify(timings)}`);
  console.log(`temp dir removed: ${cleaned}`);
  console.log(`${assertions.filter((a) => a.ok).length}/${assertions.length} assertions passed\nE2E_QWEN_SLICE_${verdict}`);
  process.exit(verdict === "PASSED" && cleaned ? 0 : 1);
}
