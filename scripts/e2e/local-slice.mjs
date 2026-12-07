#!/usr/bin/env node
/**
 * Local vertical slice, no cloud, no spend, TERRACKIA_LOCAL_ONLY=true:
 *   relay emulator (TLS+WS, same frame protocol as the Cloudflare DO)
 *     <-> real connector <-> real gateway/TerryBridge/worker pool <-> SQLite
 * Includes a real SIGKILL mid-task, restart, recovery and completion.
 * Writes artifacts/e2e-evidence.json. Exit 0 only if every assertion holds.
 */
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:https";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(join(root, "package.json"));
// ws is a transitive dependency pinned by pnpm.overrides (8.23.0); resolve it from the store.
import { readdirSync } from "node:fs";
const wsDir = readdirSync(join(root, "node_modules/.pnpm")).find((d) => d.startsWith("ws@8."));
if (!wsDir) throw new Error("ws@8.x not found in node_modules/.pnpm (run pnpm install)");
const { WebSocketServer } = createRequire(join(root, "node_modules/.pnpm", wsDir, "node_modules/ws/"))("ws");
const Database = require("better-sqlite3");
const dir = mkdtempSync(join(tmpdir(), "terrackia-slice-"));
const T = { bridge: "bridge-" + randomUUID(), connector: "connector-" + randomUUID(), api: "api-" + randomUUID(), approval: "approval-" + randomUUID(), secure: "secure-" + randomUUID() };
const assertions = [];
const check = (name, ok, detail) => { assertions.push({ name, ok: Boolean(ok), detail: detail ?? null }); console.log(`${ok ? "PASS" : "FAIL"}: ${name}${detail ? " :: " + JSON.stringify(detail) : ""}`); if (!ok) throw new Error("ASSERTION FAILED: " + name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, what) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error("timeout waiting for " + what); await sleep(150); } };

// ---- TLS + relay emulator
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore" });
const frames = []; // every frame that crosses the relay, both directions
let agent = null; const pending = new Map();
const server = createServer({ key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) }, async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const out = await relay(req.method, req.url, Buffer.concat(chunks).toString(), req.headers.authorization);
  res.writeHead(out.status, { "content-type": "application/json" }); res.end(out.text);
});
const wss = new WebSocketServer({ noServer: true, handleProtocols: () => "terry-agent" });
server.on("upgrade", (req, socket, head) => {
  const offered = String(req.headers["sec-websocket-protocol"] || "").split(",").map((s) => s.trim());
  if (req.url !== "/agent/connect" || !offered.includes(`terry-agent.${T.connector}`)) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => {
    agent = ws;
    ws.on("message", (data) => {
      const s = data.toString(); if (s === "ping") { ws.send("pong"); return; }
      if (s === "pong") return;
      frames.push({ dir: "agent->relay", s });
      try { const m = JSON.parse(s); pending.get(m.id)?.(m); } catch { /* ignore */ }
    });
    ws.on("close", () => { if (agent === ws) agent = null; });
  });
});
async function relay(method, path, body = "", auth = `Bearer ${T.bridge}`, { timeoutMs = 12000, nullOnTimeout = false } = {}) {
  if (auth !== `Bearer ${T.bridge}`) return { status: 401, text: '{"error":"UNAUTHORIZED"}' };
  if (!agent) return { status: 503, text: '{"error":"AGENMOTOR_CONNECTOR_OFFLINE"}' };
  const id = randomUUID();
  const frame = JSON.stringify({ type: "request", id, method, path, body: body ? Buffer.from(body).toString("base64") : "" });
  frames.push({ dir: "relay->agent", s: frame });
  const reply = await new Promise((resolve) => {
    const t = setTimeout(() => { pending.delete(id); resolve(null); }, timeoutMs);
    pending.set(id, (m) => { clearTimeout(t); pending.delete(id); resolve(m); });
    agent.send(frame);
  });
  if (!reply) return nullOnTimeout ? null : { status: 504, text: '{"error":"AGENMOTOR_CONNECTOR_TIMEOUT"}' };
  return { status: reply.status, text: Buffer.from(reply.body, "base64").toString() };
}
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const relayPort = server.address().port;

// ---- runtime process management
const dbFile = join(dir, "slice.sqlite"), release = join(dir, "RELEASE");
let child = null, gatewayPort = 0; const logs = []; let recovered = null;
async function startRuntime({ trustRelayCert = true, extraEnv = {} } = {}) {
  recovered = null; gatewayPort = 0;
  child = spawn(process.execPath, ["--import", "tsx", "scripts/e2e/slice-runtime.ts"], { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: {
    ...process.env, TERRACKIA_LOCAL_ONLY: "true", NODE_TLS_REJECT_UNAUTHORIZED: undefined, ...(trustRelayCert ? { NODE_EXTRA_CA_CERTS: join(dir, "c.pem") } : { NODE_EXTRA_CA_CERTS: undefined }), E2E_DB: dbFile, E2E_RELEASE_FILE: release, E2E_LEASE_HEARTBEAT_MS: "500", E2E_LEASE_STALE_MS: "3000", ...extraEnv,
    TERRY_SECURE_TOKEN: T.secure, ASSISTANT_API_TOKEN: T.api, ASSISTANT_APPROVAL_TOKEN: T.approval,
    TERRY_REMOTE_BRIDGE_ENABLED: "true", TERRY_WORKER_URL: `https://127.0.0.1:${relayPort}`, TERRY_AGENT_CONNECTOR_TOKEN: T.connector } });
  const onData = (d) => { for (const line of d.toString().split("\n")) { if (!line) continue; logs.push(line); if (process.env.E2E_DEBUG) console.log("  [rt] " + line.slice(0, 200));
    const m = line.match(/^@@(\w+) (.*)$/); if (!m) continue;
    if (m[1] === "RECOVERED") recovered = JSON.parse(m[2]); if (m[1] === "GATEWAY") gatewayPort = JSON.parse(m[2]).port; } };
  child.stdout.on("data", onData); child.stderr.on("data", onData);
  await until(() => gatewayPort && logs.some((l) => l.startsWith("@@READY")), 60000, "runtime READY");
  if (trustRelayCert) await until(() => agent, 15000, "connector to connect to the relay");
}
const local = (path, token, init = {}) => fetch(`http://127.0.0.1:${gatewayPort}${path}`, { ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...init.headers } });
const dbRow = (id) => { const d = new Database(dbFile, { readonly: true }); try { return d.prepare("SELECT status, retry_count AS retryCount, assigned_to AS assignedTo, result FROM task_graph WHERE id = ?").get(id); } finally { d.close(); } };

let verdict = "FAILED", failure = null; const evidence = { startedAt: new Date().toISOString(), node: process.version };
try {
  // 0. TLS validation is REAL: without trusting the relay certificate the connector must NOT connect.
  await startRuntime({ trustRelayCert: false });
  await sleep(4000);
  check("TLS verification is enforced: connector does not attach to a relay with an untrusted certificate", agent === null);
  child.kill("SIGKILL"); await new Promise((r) => child.once("exit", r)); agent = null;

  await startRuntime();
  check("runtime started with TERRACKIA_LOCAL_ONLY=true and connector attached to relay", agent && gatewayPort);

  // 1. create via relay
  const created = await relay("POST", "/v1/tasks", JSON.stringify({ goalId: "goal-e2e", title: "E2E vertical slice task" }));
  const task = JSON.parse(created.text); const id = task.taskId;
  check("TERRY->relay->connector->gateway: 202 awaiting_approval", created.status === 202 && task.status === "awaiting_approval", { status: created.status });
  check("approvalToken NOT present in the relayed 202", !created.text.includes("approvalToken") && !/[a-f0-9]{64}/.test(created.text));
  check("DB row is awaiting_approval", dbRow(id).status === "awaiting_approval");

  // 2. approval cannot be obtained or performed through the relay
  const forged = await relay("POST", `/v1/tasks/${id}/approve`, JSON.stringify({ approvalToken: "a".repeat(64) }), undefined, { timeoutMs: 1500, nullOnTimeout: true });
  check("forged approve through relay is dropped by the connector allowlist (no response)", forged === null);
  const tokenViaRelay = await relay("POST", `/v1/tasks/${id}/approval-token`, "{}", undefined, { timeoutMs: 1500, nullOnTimeout: true });
  check("approval-token endpoint is unreachable through the relay", tokenViaRelay === null);
  const taskScope = await local(`/v1/tasks/${id}/approval-token`, T.api, { method: "POST", body: "{}" });
  check("task-scope credential (the connector's) gets 403 on approval routes", taskScope.status === 403);
  await sleep(1200);
  check("no worker ran before human approval (still awaiting_approval, nothing assigned)", dbRow(id).status === "awaiting_approval" && !dbRow(id).assignedTo);

  // 3. human approval through the local approval channel
  const tok = await (await local(`/v1/tasks/${id}/approval-token`, T.approval, { method: "POST", body: "{}" })).json();
  const approved = await local(`/v1/tasks/${id}/approve`, T.approval, { method: "POST", body: JSON.stringify({ approvalToken: tok.approvalToken }) });
  check("human approval (approval scope, one-use token) accepted", approved.status === 200);
  await until(() => ["assigned", "running"].includes(dbRow(id).status), 15000, "worker to take the task");
  check("worker executes the approved task (model blocked mid-task)", ["assigned", "running"].includes(dbRow(id).status), dbRow(id).status);

  // 4. kill -9 mid-task
  const pid = child.pid; child.kill("SIGKILL"); await new Promise((r) => child.once("exit", r));
  const afterKill = dbRow(id);
  check("SIGKILL left the task orphaned in assigned/running", ["assigned", "running"].includes(afterKill.status), afterKill.status);
  check("connector disappeared from the relay after kill -9", await until(() => !agent, 5000, "relay to notice disconnect").then(() => true));

  // 5. restart -> recovery
  await startRuntime();
  check("boot recovery reported the orphaned task as re-queued", recovered?.retried?.includes(id) && recovered.failed.length === 0, recovered);
  const afterBoot = dbRow(id);
  check("task is no longer stuck on the dead process (retryCount incremented, re-queued/re-assigned)", afterBoot.retryCount === 1 && ["pending", "assigned", "running"].includes(afterBoot.status), afterBoot);
  check("recovery did NOT re-open the human gate bypass: approval token is already consumed", (await local(`/v1/tasks/${id}/approval-token`, T.approval, { method: "POST", body: "{}" })).status >= 400);

  // 6. complete and read persisted result through the relay
  writeFileSync(release, "go");
  await until(() => dbRow(id).status === "completed", 30000, "task completion");
  const viaRelay = await relay("GET", `/v1/tasks/${id}`);
  const result = JSON.parse(viaRelay.text).task;
  check("TERRY reads the persisted result through the relay", viaRelay.status === 200 && result.status === "completed" && JSON.stringify(result.result).includes("SIMULATED_MODEL_RESULT"), { status: result.status });
  const listed = JSON.parse((await relay("GET", "/v1/tasks")).text).tasks.find((t) => t.id === id);
  check("listing carries the result bounded (<= 4096 chars)", listed && JSON.stringify(listed.result).length <= 4200);

  // 7. clean restart: nothing to recover, result persisted
  child.kill("SIGKILL"); await new Promise((r) => child.once("exit", r));
  await startRuntime();
  check("clean restart recovers nothing and keeps the completed result", recovered.retried.length === 0 && recovered.failed.length === 0 && dbRow(id).status === "completed", recovered);

  // 7b. a SECOND task on the same goal after the first completed (workers are one-shot; goal already "completed" once)
  const t2 = JSON.parse((await relay("POST", "/v1/tasks", JSON.stringify({ goalId: "goal-e2e", title: "E2E second task" }))).text).taskId;
  const tok2 = await (await local(`/v1/tasks/${t2}/approval-token`, T.approval, { method: "POST", body: "{}" })).json();
  await local(`/v1/tasks/${t2}/approve`, T.approval, { method: "POST", body: JSON.stringify({ approvalToken: tok2.approvalToken }) });
  await until(() => dbRow(t2).status === "completed", 30000, "second task completion");
  check("a second approved task on the same goal also runs to completion via the real Orchestrator", dbRow(t2).status === "completed");


  // 7c. LEASE / FENCING with real processes.
  const apiTokenOf = () => ({ TERRY_SECURE_TOKEN: T.secure, ASSISTANT_API_TOKEN: T.api, ASSISTANT_APPROVAL_TOKEN: T.approval });
  const second = spawn(process.execPath, ["--import", "tsx", "scripts/e2e/slice-runtime.ts"], { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: {
    ...process.env, ...apiTokenOf(), TERRACKIA_LOCAL_ONLY: "true", NODE_EXTRA_CA_CERTS: join(dir, "c.pem"), E2E_DB: dbFile, E2E_RELEASE_FILE: release } });
  let secondOut = ""; second.stdout.on("data", (d) => { secondOut += d; }); second.stderr.on("data", (d) => { secondOut += d; });
  const secondCode = await Promise.race([new Promise((r) => second.once("exit", (c) => r(c))), new Promise((r) => setTimeout(() => r("timeout"), 60000))]);
  if (secondCode === "timeout") second.kill("SIGKILL");
  check("a SECOND live runtime on the same DB is refused: exit code 1, no READY, did not touch tasks", secondCode === 1 && !secondOut.includes("@@READY") && secondOut.includes("@@LEASE_EXIT"), { secondCode });
  check("the first runtime keeps operating after the refused second start", dbRow(t2).status === "completed" && !!agent);

  if (process.platform === "win32") {
    console.log("  (skipping frozen-runtime scenario: SIGSTOP/SIGCONT not available on Windows)");
  } else {
    rmSync(release, { force: true });
    const t3 = JSON.parse((await relay("POST", "/v1/tasks", JSON.stringify({ goalId: "goal-e2e", title: "E2E frozen-runtime task" }))).text).taskId;
    const tok3 = await (await local(`/v1/tasks/${t3}/approval-token`, T.approval, { method: "POST", body: "{}" })).json();
    await local(`/v1/tasks/${t3}/approve`, T.approval, { method: "POST", body: JSON.stringify({ approvalToken: tok3.approvalToken }) });
    await until(() => ["assigned", "running"].includes(dbRow(t3).status), 30000, "third task running on runtime A");
    const frozen = child; const frozenLogs = logs.length;
    let frozenExit = null; frozen.once("exit", (c) => { frozenExit = c; });
    frozen.kill("SIGSTOP");                       // runtime A is frozen (VM suspend / long stall); its pid stays alive
    await new Promise((r) => setTimeout(r, 4000)); // > stale threshold (3 s): A's heartbeat is stale
    await startRuntime();                          // runtime B takes over the lease
    check("runtime B took over from the FROZEN runtime A and recovered its orphaned task", recovered?.retried?.includes(t3), recovered);
    const beforeResume = dbRow(t3);
    frozen.kill("SIGCONT");                        // A resumes with a stale epoch
    await until(() => frozenExit !== null, 30000, "frozen runtime A to exit after resuming");
    check("resumed runtime A exits with code 1 (lease lost) instead of operating", frozenExit === 1, { frozenExit });
    check("A's task state was not corrupted by the resumed runtime (B owns it, retryCount incremented once)", dbRow(t3).retryCount === beforeResume.retryCount && dbRow(t3).retryCount === 1, dbRow(t3));
    writeFileSync(release, "go");
    await until(() => dbRow(t3).status === "completed", 30000, "third task completion on runtime B");
    check("the task completes exactly once under runtime B", dbRow(t3).status === "completed" && dbRow(t3).retryCount === 1);
  }

  // 8. global invariants over every frame
  const all = frames.map((f) => f.s).join("\n");
  check("no approvalToken / 64-hex secret crossed the relay in ANY frame", !/approvalToken|approval_token/i.test(all) && !/[a-f0-9]{64}/.test(all), { frames: frames.length });
  check("none of the local credentials crossed the relay", ![T.api, T.approval, T.secure].some((s) => all.includes(s)));
  verdict = "PASSED";
} catch (e) { failure = String(e.message || e); console.error("E2E FAILED:", failure); }
finally {
  try { child?.kill("SIGKILL"); } catch { /* gone */ }
  wss.close(); server.close();
  mkdirSync(join(root, "artifacts"), { recursive: true });
  const out = { ...evidence, finishedAt: new Date().toISOString(), verdict, failure, assertions, relayFrames: frames.length, runtimeLogTail: logs.slice(-40) };
  writeFileSync(join(root, "artifacts/e2e-evidence.json"), JSON.stringify(out, null, 2));
  console.log(`\n${assertions.filter((a) => a.ok).length}/${assertions.length} assertions passed\nE2E_LOCAL_SLICE_${verdict}`);
  process.exit(verdict === "PASSED" ? 0 : 1);
}
