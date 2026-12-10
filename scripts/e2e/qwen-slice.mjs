#!/usr/bin/env node
/**
 * Local vertical slice with the REAL Qwen model. No cloud, no spend, TERRACKIA_LOCAL_ONLY=true.
 *
 *   TERRY (relay emulator, TLS+WS, same frame protocol as the Cloudflare DO)
 *     -> real connector -> real gateway/TerryBridge (human approval) -> real Orchestrator
 *     -> LocalWorkerPool driven by local Qwen (llama.cpp on 127.0.0.1) -> SQLite -> back to TERRY
 *
 * Prerequisite: llama-server already listening on loopback (default http://127.0.0.1:8080/v1)
 * and QWEN_MODEL set to the exact id from /v1/models. This script never starts or stops it.
 *
 * Unlike local-slice.mjs this script writes no evidence file into the repo and always removes
 * its temporary directory (TLS material, SQLite DB, worker workspace).
 * Exit 0 only if every assertion holds.
 */
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:https";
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

const QWEN_BASE_URL = process.env.QWEN_BASE_URL || "http://127.0.0.1:8080/v1";
const QWEN_MODEL = process.env.QWEN_MODEL;
const TASK_TIMEOUT_MS = Number(process.env.E2E_QWEN_TASK_TIMEOUT_MS || 10 * 60_000);
const INFERENCE_TIMEOUT_MS = process.env.QWEN_REQUEST_TIMEOUT_MS || "300000";

const dir = mkdtempSync(join(tmpdir(), "terrackia-qwen-slice-"));
const workspace = join(dir, "workspace"); mkdirSync(workspace);
const T = { bridge: "bridge-" + randomUUID(), connector: "connector-" + randomUUID(), api: "api-" + randomUUID(), approval: "approval-" + randomUUID(), secure: "secure-" + randomUUID() };
const assertions = [];
const timings = {};
const check = (name, ok, detail) => { assertions.push({ name, ok: Boolean(ok) }); console.log(`${ok ? "PASS" : "FAIL"}: ${name}${detail !== undefined ? " :: " + JSON.stringify(detail) : ""}`); if (!ok) throw new Error("ASSERTION FAILED: " + name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, what) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("timeout waiting for " + what); await sleep(250); } };
const t0 = Date.now();

let server = null, wss = null, child = null;
const runtimeLogs = []; // shared with the finally block so failures always show the runtime's last lines
let verdict = "FAILED", failure = null;
try {
  // ---- 0. preflight: local Qwen must already be up, on loopback, with the exact model id
  const base = new URL(QWEN_BASE_URL);
  check("QWEN_BASE_URL is loopback-only", ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname), QWEN_BASE_URL);
  check("QWEN_MODEL is set", !!QWEN_MODEL);
  const models = await (await fetch(`${QWEN_BASE_URL.replace(/\/+$/, "")}/models`, { signal: AbortSignal.timeout(5000) })).json();
  const ids = (models.data || []).map((m) => m.id);
  check("llama-server answers /v1/models and serves exactly QWEN_MODEL", ids.includes(QWEN_MODEL), ids);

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
  const dbFile = join(dir, "qwen-slice.sqlite");
  let gatewayPort = 0, recovered = null, modelInfo = null; const logs = runtimeLogs; const inferences = [];
  const startRuntime = async () => {
    gatewayPort = 0; recovered = null;
    child = spawn(process.execPath, ["--import", tsxLoader, join(root, "scripts/e2e/qwen-slice-runtime.ts")], { cwd: workspace, stdio: ["ignore", "pipe", "pipe"], env: {
      ...process.env, TERRACKIA_LOCAL_ONLY: "true", NODE_TLS_REJECT_UNAUTHORIZED: undefined, NODE_EXTRA_CA_CERTS: join(dir, "c.pem"),
      E2E_DB: dbFile, E2E_PROVIDER_CONFIG: join(dir, "provider-config-does-not-exist.json"),
      QWEN_BASE_URL, QWEN_MODEL, QWEN_REQUEST_TIMEOUT_MS: INFERENCE_TIMEOUT_MS,
      TERRY_SECURE_TOKEN: T.secure, ASSISTANT_API_TOKEN: T.api, ASSISTANT_APPROVAL_TOKEN: T.approval,
      TERRY_REMOTE_BRIDGE_ENABLED: "true", TERRY_WORKER_URL: `https://127.0.0.1:${relayPort}`, TERRY_AGENT_CONNECTOR_TOKEN: T.connector } });
    const onData = (d) => { for (const line of d.toString().split("\n")) { if (!line) continue; logs.push(line); if (process.env.E2E_DEBUG) console.log("  [rt] " + line.slice(0, 220));
      const m = line.match(/^@@(\w+) (.*)$/); if (!m) continue;
      if (m[1] === "RECOVERED") recovered = JSON.parse(m[2]);
      if (m[1] === "GATEWAY") gatewayPort = JSON.parse(m[2]).port;
      if (m[1] === "MODEL") modelInfo = JSON.parse(m[2]);
      if (m[1] === "INFERENCE") inferences.push(JSON.parse(m[2])); } };
    child.stdout.on("data", onData); child.stderr.on("data", onData);
    await until(() => gatewayPort && logs.some((l) => l.startsWith("@@READY")), 90000, "runtime READY");
    await until(() => agent, 20000, "connector to connect to the relay");
  };
  const stopRuntime = async () => { if (!child || child.exitCode !== null) return; const c = child; c.kill("SIGKILL"); await new Promise((r) => c.once("exit", r)); };
  const local = (path, token, init = {}) => fetch(`http://127.0.0.1:${gatewayPort}${path}`, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...init.headers } });
  const dbRow = (id) => { const d = new Database(dbFile, { readonly: true }); try { return d.prepare("SELECT status, assigned_to AS assignedTo, result FROM task_graph WHERE id = ?").get(id); } finally { d.close(); } };
  const pendingToolApprovals = (id) => { const d = new Database(dbFile, { readonly: true }); try { return d.prepare("SELECT tool_name AS tool, status FROM tool_action_approvals WHERE task_id = ?").all(id); } catch { return []; } finally { d.close(); } };
  const humanApprove = async (id) => {
    const tok = await (await local(`/v1/tasks/${id}/approval-token`, T.approval, { method: "POST", body: "{}" })).json();
    return local(`/v1/tasks/${id}/approve`, T.approval, { method: "POST", body: JSON.stringify({ approvalToken: tok.approvalToken }) });
  };

  let t = Date.now();
  await startRuntime();
  timings.runtimeStartMs = Date.now() - t;
  check("runtime started with TERRACKIA_LOCAL_ONLY=true, cwd = temp workspace, connector attached to relay", !!agent && !!gatewayPort);
  check("worker model is the REAL local Qwen provider only (loopback, cost 0, no other provider enabled)",
    modelInfo && modelInfo.provider === "local" && modelInfo.enabledProviders.join(",") === "local" && modelInfo.model === QWEN_MODEL
      && new URL(modelInfo.baseUrl).hostname === "127.0.0.1" && modelInfo.costPerToken.every((c) => c === 0), modelInfo);

  // ---- Scenario A: TERRY asks, human approves, real Qwen worker answers, result persisted and read back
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
  check("real Qwen worker completed task A", rowA.status === "completed" && resA.success === true, { status: rowA.status, output: String(resA.output || "").slice(0, 200) });
  check("SQLite holds the model's real answer (391)", /\b391\b/.test(String(resA.output)), { output: String(resA.output).slice(0, 200) });
  check("the answer came from real inference calls", inferences.length >= 1, { calls: inferences.length, ms: inferences.map((i) => i.ms) });
  const viaRelay = await relay("GET", `/v1/tasks/${A}`);
  const readA = JSON.parse(viaRelay.text).task;
  check("TERRY reads the persisted completed result through the relay", viaRelay.status === 200 && readA.status === "completed" && /\b391\b/.test(JSON.stringify(readA.result)));

  // ---- Scenario B: the real model asks to write a file; the tool-level human gate must stop it
  const before = inferences.length;
  const createdB = await relay("POST", "/v1/tasks", JSON.stringify({ goalId: "goal-qwen-e2e", title: "Qwen E2E gated write",
    metadata: { description: "Create a file named notes.txt containing exactly: hello from qwen. Use the write_file tool." } }));
  const B = JSON.parse(createdB.text).taskId;
  check("task B created through the relay awaiting human approval", createdB.status === 202);
  check("task B human approval accepted", (await humanApprove(B)).status === 200);
  t = Date.now();
  // B starts in awaiting_approval (task-level gate); after approval it must go through the worker
  // (>= 1 real inference) and settle again: paused at the tool gate, completed or failed.
  await until(() => inferences.length > before && ["awaiting_approval", "completed", "failed"].includes(dbRow(B).status), TASK_TIMEOUT_MS, "task B to pause at the tool gate or finish");
  timings.taskB_ms = Date.now() - t;
  const approvalsB = pendingToolApprovals(B);
  check("write_file was NOT executed without a per-action human approval (no file in the workspace)", !existsSync(join(workspace, "notes.txt")) && readdirSync(workspace).length === 0, { workspace: readdirSync(workspace) });
  check("real Qwen requested write_file and the worker paused in awaiting_approval with a pending tool approval",
    dbRow(B).status === "awaiting_approval" && approvalsB.some((a) => a.tool === "write_file" && a.status === "pending"), { status: dbRow(B).status, approvals: approvalsB });

  // ---- Restart: completed result survives, nothing is re-run
  await stopRuntime(); agent = null;
  await startRuntime();
  check("restart recovers nothing; task A stays completed with its result; task B stays gated", recovered && recovered.retried.length === 0 && recovered.failed.length === 0
    && dbRow(A).status === "completed" && /\b391\b/.test(dbRow(A).result) && dbRow(B).status === "awaiting_approval", recovered);

  // ---- Global invariants over every frame that crossed the relay
  const all = frames.join("\n");
  check("no approvalToken / 64-hex secret crossed the relay in ANY frame", !/approvalToken|approval_token/i.test(all) && !/[a-f0-9]{64}/.test(all), { frames: frames.length });
  check("none of the local credentials crossed the relay", ![T.api, T.approval, T.secure].some((s) => all.includes(s)));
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
  let cleaned = false;
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); cleaned = !existsSync(dir); } catch (e) { console.error("cleanup failed:", String(e)); }
  timings.totalMs = Date.now() - t0;
  console.log(`\ntimings: ${JSON.stringify(timings)}`);
  console.log(`temp dir removed: ${cleaned}`);
  console.log(`${assertions.filter((a) => a.ok).length}/${assertions.length} assertions passed\nE2E_QWEN_SLICE_${verdict}`);
  process.exit(verdict === "PASSED" && cleaned ? 0 : 1);
}
