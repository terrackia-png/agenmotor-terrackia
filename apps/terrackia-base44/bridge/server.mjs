import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { homedir } from "node:os";

const HOST = "127.0.0.1";
const PORT = Number(process.env.BRIDGE_PORT || 8787);
const DATA_FILE = resolve(process.env.TERRACKIA_DATA_FILE || "./data/state.json");
const RUN_URL = process.env.AGENMOTOR_RUN_URL || "http://127.0.0.1:8788/v1/tasks";
const AGENMOTOR_DIR = resolve(process.env.AGENMOTOR_HOME || (process.env.HOME || process.env.USERPROFILE || homedir()) + "/.agenmotor");
const TOKEN_FILE = resolve(process.env.TERRY_TOKEN_FILE || AGENMOTOR_DIR + "/terry-secure-token");
const allowedOrigins = new Set(["http://127.0.0.1:5173", "http://localhost:5173"]);
const state = { tasks: [], approvals: [] };

async function persist() {
  await mkdir(dirname(DATA_FILE), { recursive: true });
  await writeFile(DATA_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
  await chmod(DATA_FILE, 0o600);
}
async function load() {
  try { Object.assign(state, JSON.parse(await readFile(DATA_FILE, "utf8"))); }
  catch (error) { if (error.code !== "ENOENT") throw error; await persist(); }
}
function send(res, status, data) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
}
async function body(req) {
  let raw = ""; for await (const chunk of req) { raw += chunk; if (raw.length > 16_384) throw new Error("Cuerpo demasiado grande"); }
  return raw ? JSON.parse(raw) : {};
}
async function readTerryToken() {
  return (await readFile(TOKEN_FILE, "utf8")).trim();
}
async function monitorAgenmotorTask(task, approval) {
  const deadline = Date.now() + 10 * 60 * 1000;
  const statusBase = RUN_URL.replace(/\/$/, "");
  while (Date.now() < deadline && task.agenmotorTaskId) {
    try {
      const token = await readTerryToken();
      const response = await fetch(statusBase + "/" + encodeURIComponent(task.agenmotorTaskId), {
        headers: { authorization: "Bearer " + token },
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok) {
        const payload = await response.json();
        if (payload.status === "completed" || payload.status === "failed" || payload.status === "cancelled") {
          task.status = payload.status === "completed" ? "done" : "failed";
          task.result = typeof payload.result === "string" ? payload.result : JSON.stringify(payload.result ?? "");
          approval.status = task.status === "done" ? "completed" : "failed";
          approval.result = String(task.result).slice(0, 2000);
          await persist();
          return;
        }
      }
    } catch { /* transient local polling error; retry until the bounded deadline */ }
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  if (task.status === "in_progress") {
    task.status = "failed";
    task.error = "Tiempo máximo de seguimiento alcanzado; revisá el estado en Agenmotor.";
    approval.status = "failed";
    approval.error = task.error;
    await persist();
  }
}

function isLoopbackUrl(value) {
  try { const u = new URL(value); return ["127.0.0.1", "localhost", "::1"].includes(u.hostname) && u.protocol === "http:"; }
  catch { return false; }
}
const server = createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.has(origin)) return send(res, 403, { error: "Origen no permitido" });
  if (origin) res.setHeader("access-control-allow-origin", origin);
  res.setHeader("vary", "Origin");
  res.setHeader("access-control-allow-methods", "GET,POST,OPTIONS");
  res.setHeader("access-control-allow-headers", "content-type");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  try {
    const url = new URL(req.url, `http://${HOST}:${PORT}`);
    if (req.method === "GET" && url.pathname === "/api/health") {
      let tokenConfigured = false;
      let agentReachable = false;
      let runtimeHealth = null;
      try { tokenConfigured = Boolean(await readTerryToken()); } catch {}
      if (RUN_URL && isLoopbackUrl(RUN_URL) && tokenConfigured) {
        try {
          const healthUrl = RUN_URL.replace(/\/v1\/tasks\/?$/, "/health");
          const healthResponse = await fetch(healthUrl, { signal: AbortSignal.timeout(3000) });
          agentReachable = healthResponse.ok;
          if (agentReachable) runtimeHealth = await healthResponse.json().catch(() => null);
        } catch {}
      }
      return send(res, 200, {
        status: "ok",
        assistant: runtimeHealth?.assistant || "Terry",
        agentConfigured: Boolean(RUN_URL && isLoopbackUrl(RUN_URL) && tokenConfigured && agentReachable),
        gateway: runtimeHealth?.gateway || {
          coreAvailable: false,
          runtimeConnected: false,
          ledgerPersistence: "unavailable",
          livePaymentsEnabled: false,
        },
      });
    }
    if (req.method === "GET" && url.pathname === "/api/tasks") return send(res, 200, { tasks: state.tasks });
    if (req.method === "POST" && url.pathname === "/api/tasks") {
      const input = await body(req); const title = String(input.title || "").trim();
      if (!title || title.length > 180) return send(res, 400, { error: "Título requerido (máximo 180 caracteres)" });
      const task = { id: randomUUID(), title, description: String(input.description || "").slice(0, 2000), priority: ["low","medium","high"].includes(input.priority) ? input.priority : "medium", executionScope: ["local_analysis","local_read","local_write","external","financial"].includes(input.executionScope) ? input.executionScope : "external", status: "pending", createdAt: new Date().toISOString() };
      state.tasks.unshift(task); await persist(); return send(res, 201, { task });
    }
    if (req.method === "GET" && url.pathname === "/api/approvals") return send(res, 200, { approvals: state.approvals.map(({ approvalToken, ...approval }) => approval) });
    if (req.method === "POST" && url.pathname === "/api/agent-runs") {
      const input = await body(req); const task = state.tasks.find(t => t.id === input.taskId);
      if (!task) return send(res, 404, { error: "Tarea no encontrada" });
      if (task.status === "in_progress" || task.status === "done") return send(res, 409, { error: "La tarea ya fue iniciada o completada" });
      if (!RUN_URL || !isLoopbackUrl(RUN_URL)) return send(res, 503, { error: "AGENMOTOR_RUN_URL no está configurada como endpoint HTTP local verificado" });
      let token;
      try { token = await readTerryToken(); if (!token) throw new Error("empty"); }
      catch { return send(res, 503, { error: "Iniciá Agenmotor para generar el token local de Terry." }); }

      const safeLocalScope = task.executionScope === "local_analysis" || task.executionScope === "local_read";
      if (safeLocalScope) {
        const approval = { id: randomUUID(), taskId: task.id, status: "approved", description: `Ejecución local automática: ${task.title}`, createdAt: new Date().toISOString() };
        try {
          const response = await fetch(RUN_URL, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: "Bearer " + token },
            body: JSON.stringify({ task }),
            signal: AbortSignal.timeout(15000),
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok || !payload.taskId) {
            task.status = "failed";
            task.error = payload.error || "Agenmotor no aceptó la tarea local";
            approval.status = "failed";
            approval.error = task.error;
            state.approvals.unshift(approval);
            await persist();
            return send(res, 502, { error: "Agenmotor rechazó la tarea local", detail: task.error, approval });
          }
          task.agenmotorTaskId = payload.taskId;
          task.status = "in_progress";
          approval.result = JSON.stringify(payload).slice(0, 2000);
          state.approvals.unshift(approval);
          await persist();
          void monitorAgenmotorTask(task, approval);
          return send(res, 202, { approval, autoQueued: true });
        } catch (error) {
          task.status = "failed";
          task.error = error.message || "Error de conexión";
          approval.status = "failed";
          approval.error = task.error;
          state.approvals.unshift(approval);
          await persist();
          return send(res, 502, { error: "No se pudo iniciar la tarea local", detail: task.error, approval });
        }
      }

      const approval = { id: randomUUID(), taskId: task.id, status: "pending", description: `Autorizar ejecución: ${task.title}`, createdAt: new Date().toISOString() };
      state.approvals.unshift(approval);
      await persist();
      return send(res, 202, { approval, autoQueued: false });
    }
    const decision = url.pathname.match(/^\/api\/approvals\/([^/]+)\/(approve|reject)$/);
    if (req.method === "POST" && decision) {
      const approval = state.approvals.find(a => a.id === decision[1]);
      if (!approval || approval.status !== "pending") return send(res, 404, { error: "Aprobación no encontrada o ya resuelta" });
      const task = state.tasks.find(t => t.id === approval.taskId);
      if (!task) return send(res, 404, { error: "Tarea no encontrada" });
      if (!RUN_URL || !isLoopbackUrl(RUN_URL)) return send(res, 503, { error: "No hay una conexión local válida con Agenmotor" });

      try {
        const token = await readTerryToken();
        if (decision[2] === "reject") {
          if (approval.agenmotorTaskId && approval.approvalToken) {
            const rejectResponse = await fetch(RUN_URL.replace(/\/+$/, "") + "/" + encodeURIComponent(approval.agenmotorTaskId) + "/reject", {
              method: "POST",
              headers: { "content-type": "application/json", authorization: "Bearer " + token },
              body: JSON.stringify({ approvalToken: approval.approvalToken }),
              signal: AbortSignal.timeout(15000),
            });
            if (!rejectResponse.ok) throw new Error("Agenmotor no pudo registrar el rechazo humano.");
          }
          delete approval.approvalToken;
          approval.status = "rejected";
          approval.resolvedAt = new Date().toISOString();
          task.status = "rejected";
          await persist();
          return send(res, 200, { approval });
        }

        // Create the protected backend task only after the human presses Approve.
        // Persist its one-use token privately before consuming it, so a transient
        // network error can be retried without creating a duplicate task.
        if (!approval.agenmotorTaskId) {
          const response = await fetch(RUN_URL, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: "Bearer " + token },
            body: JSON.stringify({ task }),
            signal: AbortSignal.timeout(15000),
          });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok || !payload.taskId || payload.status !== "awaiting_approval" || typeof payload.approvalToken !== "string") {
            throw new Error(payload.error || "Agenmotor no creó una tarea protegida con token de aprobación.");
          }
          approval.agenmotorTaskId = payload.taskId;
          approval.approvalToken = payload.approvalToken;
          await persist();
        }

        const backendTaskUrl = RUN_URL.replace(/\/+$/, "") + "/" + encodeURIComponent(approval.agenmotorTaskId);
        let approved = false;
        if (approval.approvalToken) {
          const approveResponse = await fetch(backendTaskUrl + "/approve", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: "Bearer " + token },
            body: JSON.stringify({ approvalToken: approval.approvalToken }),
            signal: AbortSignal.timeout(15000),
          });
          if (approveResponse.ok) {
            approved = true;
          } else {
            // If the response was lost after the token was consumed, verify the
            // canonical task state instead of replaying approval or creating a duplicate.
            const statusResponse = await fetch(backendTaskUrl, {
              headers: { authorization: "Bearer " + token },
              signal: AbortSignal.timeout(10000),
            });
            const statusPayload = await statusResponse.json().catch(() => ({}));
            approved = statusResponse.ok && ["pending", "running", "completed"].includes(statusPayload.status);
            if (!approved) throw new Error("Agenmotor no confirmó el consumo del token de aprobación.");
          }
        } else {
          const statusResponse = await fetch(backendTaskUrl, {
            headers: { authorization: "Bearer " + token },
            signal: AbortSignal.timeout(10000),
          });
          const statusPayload = await statusResponse.json().catch(() => ({}));
          approved = statusResponse.ok && ["pending", "running", "completed"].includes(statusPayload.status);
          if (!approved) throw new Error("No hay token disponible y Agenmotor no confirma una aprobación previa.");
        }

        delete approval.approvalToken;
        task.agenmotorTaskId = approval.agenmotorTaskId;
        task.status = "in_progress";
        approval.status = "approved";
        approval.approvedAt = new Date().toISOString();
        await persist();
        void monitorAgenmotorTask(task, approval);
        return send(res, 200, { approval });
      } catch (error) {
        approval.error = error.message || "Error de conexión";
        await persist();
        return send(res, 502, { error: "No se pudo completar la decisión en Agenmotor", detail: approval.error });
      }
    }
    return send(res, 404, { error: "Ruta no encontrada" });
  } catch (error) { return send(res, 400, { error: error.message || "Solicitud inválida" }); }
});
await load();
server.listen(PORT, HOST, () => console.log(`Terrackia local bridge: http://${HOST}:${PORT}`));