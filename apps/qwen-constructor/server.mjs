import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HOST = "127.0.0.1";
const PORT = Number(process.env.QWEN_CONSTRUCTOR_PORT || 4179);
const RUNTIME = (process.env.AGENMOTOR_RUN_URL || "http://127.0.0.1:8788/v1/tasks").replace(/\/+$/, "");
const QWEN_REMOTE_BASE_URL = (process.env.QWEN_REMOTE_BASE_URL || "").replace(/\/+$/, "").replace(/\/v1$/i, "");
const QWEN_REMOTE_API_KEY = process.env.QWEN_REMOTE_API_KEY || "";
const AGENMOTOR_HOME = process.env.AGENMOTOR_HOME || join(homedir(), ".agenmotor");
const TOKEN_FILE = resolve(process.env.TERRY_TOKEN_FILE || join(AGENMOTOR_HOME, "terry-secure-token"));
const APP_DIR = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(APP_DIR, "dist");
const pendingTokens = new Map();
const mime = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
const allowedOrigins = new Set([
  "http://127.0.0.1:4179", "http://localhost:4179",
  "http://127.0.0.1:4178", "http://localhost:4178",
]);

function send(res, status, data) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(data));
}
async function body(req) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 20_000) throw new Error("La solicitud supera el límite permitido."); }
  return raw ? JSON.parse(raw) : {};
}
async function token() {
  const value = (await readFile(TOKEN_FILE, "utf8")).trim();
  if (!value) throw new Error("Token local de TERRY vacío.");
  return value;
}
async function runtime(path, options = {}) {
  const secret = await token();
  const response = await fetch(RUNTIME + path, {
    ...options,
    headers: { authorization: "Bearer " + secret, "content-type": "application/json", ...(options.headers || {}) },
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Agenmotor rechazó la solicitud.");
  return payload;
}
async function health() {
  const qwenHealth = QWEN_REMOTE_BASE_URL && QWEN_REMOTE_API_KEY
    ? fetch(QWEN_REMOTE_BASE_URL + "/health", {
        headers: { authorization: "Bearer " + QWEN_REMOTE_API_KEY },
        signal: AbortSignal.timeout(5000),
      }).then(r => r.ok)
    : Promise.resolve(false);
  const [qwen, agent] = await Promise.allSettled([
    qwenHealth,
    fetch(RUNTIME.replace(/\/v1\/tasks$/, "/health"), { signal: AbortSignal.timeout(2500) }).then(r => r.ok),
  ]);
  return {
    qwen: qwen.status === "fulfilled" && qwen.value,
    agenmotor: agent.status === "fulfilled" && agent.value,
    mode: "kaggle-remote",
  };
}
async function serveStatic(req, res, pathname) {
  const requested = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  const file = resolve(DIST, normalize(requested));
  if (file !== DIST && !file.startsWith(DIST + sep)) return send(res, 403, { error: "Ruta no permitida" });
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error("not-file");
    const data = await readFile(file);
    res.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream", "x-content-type-options": "nosniff" });
    res.end(data);
  } catch {
    if (!extname(requested)) {
      try { res.writeHead(200, { "content-type": mime[".html"] }); res.end(await readFile(join(DIST, "index.html"))); }
      catch { send(res, 503, { error: "Interfaz no compilada. Ejecutá npm --prefix apps/qwen-constructor run build." }); }
    } else send(res, 404, { error: "Archivo no encontrado" });
  }
}

const server = createServer(async (req, res) => {
  try {
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.has(origin)) return send(res, 403, { error: "Origen no permitido." });
    if (req.method === "POST" && !String(req.headers["content-type"] || "").toLowerCase().includes("application/json")) {
      return send(res, 415, { error: "Se requiere content-type application/json." });
    }
    const url = new URL(req.url || "/", "http://" + HOST + ":" + PORT);
    if (req.method === "GET" && url.pathname === "/api/health") return send(res, 200, await health());
    if (req.method === "POST" && url.pathname === "/api/missions") {
      const input = await body(req);
      const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
      if (!prompt || prompt.length > 12_000) return send(res, 400, { error: "Describí una misión (máximo 12.000 caracteres)." });
      const result = await runtime("", {
        method: "POST",
        body: JSON.stringify({ task: {
          title: String(input.title || prompt.split("\n")[0]).slice(0, 180),
          description: prompt,
          priority: "medium",
          executionScope: "local_write",
        } }),
      });
      if (result.status !== "awaiting_approval" || typeof result.taskId !== "string" || typeof result.approvalToken !== "string") {
        return send(res, 502, { error: "Agenmotor no devolvió una solicitud de aprobación válida. La misión no se ejecutó." });
      }
      pendingTokens.set(result.taskId, result.approvalToken);
      return send(res, 202, { id: result.taskId, title: String(input.title || prompt.split("\n")[0]).slice(0, 180), prompt, project: String(input.project || "TERRACKIA"), status: "awaiting_approval" });
    }
    const mission = url.pathname.match(/^\/api\/missions\/([^/]+)$/);
    if (req.method === "GET" && mission) {
      const result = await runtime("/" + encodeURIComponent(mission[1]));
      return send(res, 200, { id: result.taskId, status: result.status, result: result.result, completedAt: result.completedAt });
    }
    const decision = url.pathname.match(/^\/api\/missions\/([^/]+)\/(approve|reject)$/);
    if (req.method === "POST" && decision) {
      const id = decodeURIComponent(decision[1]);
      const approvalToken = pendingTokens.get(id);
      if (!approvalToken) return send(res, 409, { error: "No se encontró el token de aprobación en esta sesión. Volvé a enviar la misión para generar una nueva solicitud." });
      const result = await runtime("/" + encodeURIComponent(id) + "/" + decision[2], {
        method: "POST",
        body: JSON.stringify({ approvalToken }),
      });
      pendingTokens.delete(id);
      return send(res, 200, { status: decision[2] === "approve" ? "pending" : "rejected", result });
    }
    if (req.method === "GET" && url.pathname.startsWith("/api/")) return send(res, 404, { error: "Ruta API no encontrada" });
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "Método no permitido" });
    return serveStatic(req, res, url.pathname);
  } catch (error) {
    return send(res, 502, { error: error instanceof Error ? error.message : "Error del constructor local." });
  }
});

server.listen(PORT, HOST, () => {
  const address = server.address();
  const boundPort = address && typeof address === "object" ? address.port : PORT;
  console.log("Qwen Constructor local: http://" + HOST + ":" + boundPort);
});
