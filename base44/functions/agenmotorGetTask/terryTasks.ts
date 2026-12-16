import { createClientFromRequest } from "npm:@base44/sdk@0.8.20";
import { configuredTerrySecrets, sanitizeForBrowser } from "./browser-sanitize.ts";
import { isAuthorizedOperator, preTaskRejection, validateTaskId, validateWorkerUrl } from "./terryValidation.ts";

const SAFE_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: SAFE_HEADERS });
}

function configuredSecrets(): string[] {
  return configuredTerrySecrets({ get: (name) => Deno.env.get(name) });
}

async function authenticate(request: Request): Promise<Response | null> {
  try {
    const base44 = createClientFromRequest(request);
    const user = await base44.auth.me();
    if (!user) return json(401, { error: "UNAUTHENTICATED" });
    if (!isAuthorizedOperator(user, Deno.env.get("TERRY_ALLOWED_USER_EMAILS"))) return json(403, { error: "FORBIDDEN" });
    return null;
  } catch {
    return json(401, { error: "UNAUTHENTICATED" });
  }
}

async function callWorker(method: "GET" | "POST", path: string, body?: unknown): Promise<Response> {
  let origin: string;
  try { origin = validateWorkerUrl(Deno.env.get("TERRY_WORKER_URL")); }
  catch { return json(503, { error: "TERRY_WORKER_NOT_CONFIGURED" }); }
  const bridgeToken = Deno.env.get("TERRY_BRIDGE_TOKEN");
  if (!bridgeToken) return json(503, { error: "TERRY_BRIDGE_NOT_CONFIGURED" });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const upstream = await fetch(new URL(path, origin), {
      method,
      headers: { authorization: `Bearer ${bridgeToken}`, accept: "application/json",
        ...(method === "POST" ? { "content-type": "application/json" } : {}) },
      ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
      redirect: "error",
      signal: controller.signal,
    });
    const raw = await upstream.text();
    let parsed: unknown;
    try { parsed = raw ? JSON.parse(raw) : {}; }
    catch { return json(502, { error: "INVALID_WORKER_RESPONSE" }); }
    const safe = sanitizeForBrowser(parsed, configuredSecrets());
    return json(upstream.status, safe);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return json(504, { error: "TERRY_WORKER_TIMEOUT" });
    return json(503, { error: "TERRY_WORKER_UNAVAILABLE" });
  } finally {
    clearTimeout(timeout);
  }
}

async function prepare(request: Request): Promise<Response | null> {
  if (request.method !== "POST") return json(405, { error: "METHOD_NOT_ALLOWED" });
  const authError = await authenticate(request);
  if (authError) return authError;
  return null;
}

/**
 * E6.1: when the task was not created, the browser gets a canonical task status
 * ("blocked" or "cancelled") with taskId null, never a local "rejected".
 */
export async function agenmotorCreateTask(request: Request): Promise<Response> {
  const response = await createTask(request);
  if (response.status >= 200 && response.status < 300) return response;
  let parsed: unknown = {};
  try { parsed = await response.json(); } catch { /* fixed codes only */ }
  return json(response.status, sanitizeForBrowser(preTaskRejection(response.status, parsed), configuredSecrets()));
}

async function createTask(request: Request): Promise<Response> {
  const denied = await prepare(request); if (denied) return denied;
  let input: any;
  try { input = await request.json(); } catch { return json(400, { error: "INVALID_JSON" }); }
  if (!input || typeof input.goalId !== "string" || !input.goalId.trim() ||
      typeof input.title !== "string" || !input.title.trim() || input.title.length > 300) {
    return json(400, { error: "INVALID_TASK_INPUT" });
  }
  const body = {
    goalId: input.goalId.trim(),
    title: input.title.trim(),
    ...(typeof input.agentRole === "string" ? { agentRole: input.agentRole.slice(0, 80) } : {}),
    ...(input.metadata && typeof input.metadata === "object" && !Array.isArray(input.metadata) ? {
      metadata: Object.fromEntries(["description", "stage", "evidence"]
        .filter((key) => typeof input.metadata[key] === "string")
        .map((key) => [key, input.metadata[key].slice(0, 2000)])),
    } : {}),
  };
  return await callWorker("POST", "/v1/tasks", body);
}

export async function agenmotorGetTask(request: Request): Promise<Response> {
  const denied = await prepare(request); if (denied) return denied;
  let input: any;
  try { input = await request.json(); } catch { return json(400, { error: "INVALID_JSON" }); }
  let taskId: string;
  try { taskId = validateTaskId(input?.taskId); } catch { return json(400, { error: "INVALID_TASK_ID" }); }
  return await callWorker("GET", `/v1/tasks/${encodeURIComponent(taskId)}`);
}

export async function agenmotorListTasks(request: Request): Promise<Response> {
  const denied = await prepare(request); if (denied) return denied;
  return await callWorker("GET", "/v1/tasks");
}
