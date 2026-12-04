import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import test from "node:test";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function waitForHealth(url, child) {
  const deadline = Date.now() + 8_000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Qwen API exited with code ${child.exitCode}`);
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Qwen API did not start: ${lastError?.message ?? "timeout"}`);
}

test("local bridge creates, approves, rejects and reads missions without exposing approval tokens", async () => {
  const tempDir = await mkdtemp(join(tmpdir(), "qwen-constructor-test-"));
  const token = "test-only-approval-bridge-token";
  const tokenFile = join(tempDir, "terry-secure-token");
  await writeFile(tokenFile, token, "utf8");

  let submitted = 0;
  const runtime = createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "ok" }));
      return;
    }
    const auth = req.headers.authorization;
    if (auth !== `Bearer ${token}`) {
      res.writeHead(401).end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    if (req.method === "POST" && req.url === "/v1/tasks") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      assert.equal(body.task.executionScope, "local_write");
      submitted += 1;
      res.writeHead(202, { "content-type": "application/json" }).end(JSON.stringify({
        taskId: `task-${submitted}`,
        status: "awaiting_approval",
        approvalToken: `one-use-token-${submitted}`,
      }));
      return;
    }
    const decision = req.url.match(/^\/v1\/tasks\/(task-\d+)\/(approve|reject)$/);
    if (req.method === "POST" && decision) {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      assert.match(body.approvalToken, /^one-use-token-/);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        taskId: decision[1],
        status: decision[2] === "approve" ? "accepted" : "rejected",
      }));
      return;
    }
    const task = req.url.match(/^\/v1\/tasks\/(task-\d+)$/);
    if (req.method === "GET" && task) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        taskId: task[1], status: "pending", result: null,
      }));
      return;
    }
    res.writeHead(404).end(JSON.stringify({ error: "not found" }));
  });
  runtime.listen(0, "127.0.0.1");
  await once(runtime, "listening");
  const runtimePort = runtime.address().port;

  const qwen = createServer((req, res) => {
    if (req.headers.authorization !== "Bearer test-only-qwen-health-key") {
      res.writeHead(401).end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "ok" }));
  });
  qwen.listen(0, "127.0.0.1");
  await once(qwen, "listening");
  const qwenPort = qwen.address().port;

  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: appDir,
    env: {
      ...process.env,
      QWEN_CONSTRUCTOR_PORT: "0",
      QWEN_REMOTE_BASE_URL: `http://127.0.0.1:${qwenPort}`,
      QWEN_REMOTE_API_KEY: "test-only-qwen-health-key",
      AGENMOTOR_RUN_URL: `http://127.0.0.1:${runtimePort}/v1/tasks`,
      TERRY_TOKEN_FILE: tokenFile,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let childStdout = "";
  let childStderr = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { childStdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", chunk => { childStderr += chunk; });

  try {
    const readyDeadline = Date.now() + 8_000;
    let apiUrl;
    while (Date.now() < readyDeadline) {
      const match = childStdout.match(/Qwen Constructor local: http:\/\/127\.0\.0\.1:(\d+)/);
      if (match && Number(match[1]) > 0) {
        apiUrl = `http://127.0.0.1:${match[1]}`;
        break;
      }
      if (child.exitCode !== null) {
        throw new Error(`Qwen API exited with code ${child.exitCode}; stdout=${childStdout}; stderr=${childStderr}`);
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (!apiUrl) throw new Error(`Qwen API did not bind a port; stdout=${childStdout}; stderr=${childStderr}`);
    await waitForHealth(`${apiUrl}/api/health`, child);
    const health = await (await fetch(`${apiUrl}/api/health`)).json();
    assert.equal(health.qwen, true);
    assert.equal(health.agenmotor, true);

    const createdResponse = await fetch(`${apiUrl}/api/missions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Prueba controlada", prompt: "Crear una prueba segura", project: "TERRACKIA" }),
    });
    assert.equal(createdResponse.status, 202);
    const created = await createdResponse.json();
    assert.equal(created.status, "awaiting_approval");
    assert.equal(created.id, "task-1");
    assert.equal(Object.hasOwn(created, "approvalToken"), false);

    const approvedResponse = await fetch(`${apiUrl}/api/missions/task-1/approve`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    assert.equal(approvedResponse.status, 200);
    assert.equal((await approvedResponse.json()).status, "pending");

    const replayResponse = await fetch(`${apiUrl}/api/missions/task-1/approve`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    assert.equal(replayResponse.status, 409);

    const rejectedCreate = await fetch(`${apiUrl}/api/missions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Prueba de rechazo", prompt: "No ejecutar esta prueba" }),
    });
    assert.equal(rejectedCreate.status, 202);
    const rejected = await rejectedCreate.json();
    assert.equal(rejected.id, "task-2");

    const rejectedResponse = await fetch(`${apiUrl}/api/missions/task-2/reject`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    assert.equal(rejectedResponse.status, 200);
    assert.equal((await rejectedResponse.json()).status, "rejected");

    const readResponse = await fetch(`${apiUrl}/api/missions/task-1`);
    assert.equal(readResponse.status, 200);
    assert.equal((await readResponse.json()).status, "pending");
  } finally {
    child.kill();
    await new Promise(resolve => {
      if (child.exitCode !== null) resolve();
      else {
        child.once("exit", resolve);
        setTimeout(resolve, 1_000);
      }
    });
    await Promise.all([
      new Promise(resolve => runtime.close(resolve)),
      new Promise(resolve => qwen.close(resolve)),
    ]);
    await rm(tempDir, { recursive: true, force: true });
  }
});
