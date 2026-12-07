interface Env {
  AGENMOTOR_ORIGIN?: string;
  TERRY_BRIDGE_TOKEN?: string;
  ASSISTANT_API_TOKEN?: string;
}

const ROUTES = new Map<string, string>([
  ["GET /v1/goals", "GET"],
  ["GET /v1/tasks", "GET"],
  ["POST /v1/tasks", "POST"],
]);

const MAX_BODY_BYTES = 16 * 1024;
const UPSTREAM_TIMEOUT_MS = 10_000;

function constantTimeEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let diff = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function validOrigin(value: string): URL | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    ) return null;
    return url;
  } catch {
    return null;
  }
}

async function readLimitedBody(request: Request): Promise<ArrayBuffer | null> {
  const declaredLength = Number(request.headers.get("content-length") || "0");
  if (declaredLength > MAX_BODY_BYTES) return null;

  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BODY_BYTES) return null;
  return body;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const routeKey = `${method} ${url.pathname}`;

    // No CORS: this bridge is intended for authenticated server-to-server calls
    // from a Base44 backend function, never browser-direct access.
    if (request.headers.has("origin")) {
      return json(403, { error: "BROWSER_ORIGIN_NOT_ALLOWED" });
    }

    if (!ROUTES.has(routeKey)) {
      return json(404, { error: "ROUTE_NOT_ALLOWED" });
    }

    if (!env.TERRY_BRIDGE_TOKEN || !env.ASSISTANT_API_TOKEN) {
      return json(503, { error: "BRIDGE_SECRETS_NOT_CONFIGURED" });
    }

    const authorization = request.headers.get("authorization") || "";
    const suppliedToken = authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";
    if (!constantTimeEqual(suppliedToken, env.TERRY_BRIDGE_TOKEN)) {
      return json(401, { error: "UNAUTHORIZED" });
    }

    if (!env.AGENMOTOR_ORIGIN) {
      return json(503, { error: "AGENMOTOR_ENDPOINT_NOT_CONFIGURED" });
    }
    const origin = validOrigin(env.AGENMOTOR_ORIGIN);
    if (!origin) {
      return json(503, { error: "AGENMOTOR_ORIGIN_MUST_BE_HTTPS_ROOT" });
    }

    let body: ArrayBuffer | undefined;
    if (method === "POST") {
      if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
        return json(415, { error: "JSON_REQUIRED" });
      }
      const parsed = await readLimitedBody(request);
      if (!parsed) return json(413, { error: "REQUEST_TOO_LARGE" });
      body = parsed;
    }

    const upstreamUrl = new URL(url.pathname, origin);
    const headers = new Headers({
      authorization: `Bearer ${env.ASSISTANT_API_TOKEN}`,
      accept: "application/json",
    });
    if (body) headers.set("content-type", "application/json");

    try {
      const upstream = await fetch(upstreamUrl, {
        method,
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });

      // Never follow an upstream redirect while carrying the internal bearer token.
      if (upstream.status >= 300 && upstream.status < 400) {
        return json(502, { error: "UPSTREAM_REDIRECT_BLOCKED" });
      }

      const responseBody = await upstream.arrayBuffer();
      const responseHeaders = new Headers({
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      const contentType = upstream.headers.get("content-type");
      if (contentType) responseHeaders.set("content-type", contentType);

      return new Response(responseBody, {
        status: upstream.status,
        headers: responseHeaders,
      });
    } catch {
      return json(502, { error: "AGENMOTOR_UNREACHABLE" });
    }
  },
};
