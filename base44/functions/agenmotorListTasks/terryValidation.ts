export function validateWorkerUrl(value: string | undefined): string {
  if (!value) throw new Error("TERRY_WORKER_URL is required");
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("TERRY_WORKER_URL is invalid"); }
  const authority = value.match(/^https:\/\/([^/?#]+)/i)?.[1] || "";
  const validHostname = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.workers\.dev$/i.test(url.hostname);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".workers.dev") ||
      url.hostname === "workers.dev" || url.username || url.password ||
      url.port || /:\d+$/.test(authority) || url.pathname !== "/" || url.search || url.hash ||
      !validHostname) {
    throw new Error("TERRY_WORKER_URL must be a plain HTTPS *.workers.dev origin without credentials, port, path, query or fragment");
  }
  return url.origin;
}

export function validateTaskId(value: unknown): string {
  if (typeof value !== "string" || !/^task_[0-7][0-9A-HJKMNP-TV-Z]{25}$/i.test(value)) {
    throw new Error("taskId is invalid");
  }
  return value;
}

/**
 * Only the configured operator(s) may use the TERRY bridge, not "any logged-in user".
 * The user must be a Base44 "admin" (requireAdmin) AND, when TERRY_ALLOWED_USER_EMAILS is set
 * (comma-separated), also be on that allowlist. The allowlist narrows admin access; it never
 * replaces it.
 */
export function isAuthorizedOperator(user: { email?: string; role?: string } | null | undefined, allowedEmails: string | undefined): boolean {
  if (!user || user.role !== "admin") return false;
  const allow = (allowedEmails || "").split(",").map((v) => v.trim().toLowerCase()).filter(Boolean);
  if (allow.length > 0) return typeof user.email === "string" && allow.includes(user.email.toLowerCase());
  return true;
}

/** Canonical task statuses for a create request that never produced a task in Agenmotor (E6.1). */
export type PreTaskRejectionStatus = "blocked" | "cancelled";

export interface PreTaskRejection {
  error: string;
  taskId: null;
  status: PreTaskRejectionStatus;
}

// The request itself was refused: retrying it unchanged will not create the task.
const CANCELLED_CODES = new Set(["UNAUTHENTICATED", "FORBIDDEN", "METHOD_NOT_ALLOWED", "ROUTE_NOT_ALLOWED",
  "BROWSER_ORIGIN_NOT_ALLOWED", "JSON_REQUIRED", "REQUEST_TOO_LARGE"]);
const CANCELLED_PREFIXES = ["INVALID_", "TERRY_GOAL_NOT_FOUND", "TERRY_DUPLICATE_TASK", "TERRACKIA_SEMANTIC_REJECT"];
// Something outside the request is missing or down; the same request may succeed later.
const BLOCKED_HTTP = new Set([401, 408, 425, 429]);

/**
 * E6.1: maps a failed task creation to a canonical task status. Never returns a local "rejected".
 * "cancelled": refused because of the request or the operator (input, auth of the user, unknown
 * goal, duplicate, semantic rule). "blocked": refused because the bridge, Worker, connector or
 * runtime is not configured or not reachable. On a timeout (504) the task may have been created
 * after all: the caller must check the task list before retrying.
 */
export function preTaskRejection(httpStatus: number, upstream: unknown): PreTaskRejection {
  const body = upstream && typeof upstream === "object" && !Array.isArray(upstream) ? upstream as Record<string, unknown> : {};
  const error = typeof body.error === "string" && body.error ? body.error.slice(0, 500) : `HTTP_${httpStatus}`;
  const code = error.split(":")[0].trim();
  let status: PreTaskRejectionStatus;
  if (body.status === "blocked" || body.status === "cancelled") status = body.status;
  else if (httpStatus < 500 && (CANCELLED_CODES.has(code) || CANCELLED_PREFIXES.some((prefix) => code.startsWith(prefix)))) status = "cancelled";
  else if (BLOCKED_HTTP.has(httpStatus) || httpStatus >= 500) status = "blocked";
  else status = "cancelled";
  return { error, taskId: null, status };
}
