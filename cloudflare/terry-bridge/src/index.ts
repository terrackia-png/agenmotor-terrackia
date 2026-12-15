interface Env {
  TERRY_BRIDGE_TOKEN?: string;
  TERRY_AGENT_CONNECTOR_TOKEN?: string;
  TERRY_RELAY: DurableObjectNamespace;
}
const ALLOWED = new Set(["GET /v1/goals", "GET /v1/tasks", "POST /v1/tasks"]);
const MAX_BODY_BYTES = 16 * 1024;

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  }});
}
function equalSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
function bearer(request: Request): string {
  const value = request.headers.get("authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}
function toBase64(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.headers.has("origin")) return json(403, { error: "BROWSER_ORIGIN_NOT_ALLOWED" });

    if (url.pathname === "/agent/connect") {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return json(426, { error: "WEBSOCKET_REQUIRED" });
      const offered = (request.headers.get("sec-websocket-protocol") || "").split(",").map((part) => part.trim());
      if (!env.TERRY_AGENT_CONNECTOR_TOKEN ||
          !offered.includes(`terry-agent.${env.TERRY_AGENT_CONNECTOR_TOKEN}`))
        return json(401, { error: "CONNECTOR_UNAUTHORIZED" });
      const id = env.TERRY_RELAY.idFromName("terry-single-agent");
      return env.TERRY_RELAY.get(id).fetch(request);
    }

    const method = request.method.toUpperCase();
    const taskById = method === "GET" && /^\/v1\/tasks\/[A-Za-z0-9_-]{1,128}$/.test(url.pathname);
    if (!ALLOWED.has(`${method} ${url.pathname}`) && !taskById)
      return json(404, { error: "ROUTE_NOT_ALLOWED" });
    if (!env.TERRY_BRIDGE_TOKEN || !equalSecret(bearer(request), env.TERRY_BRIDGE_TOKEN))
      return json(401, { error: "UNAUTHORIZED" });

    let body = "";
    if (method === "POST") {
      if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
        return json(415, { error: "JSON_REQUIRED" });
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength > MAX_BODY_BYTES) return json(413, { error: "REQUEST_TOO_LARGE" });
      body = toBase64(bytes);
    }
    const id = env.TERRY_RELAY.idFromName("terry-single-agent");
    return env.TERRY_RELAY.get(id).fetch("https://relay.internal/request", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ method, path: url.pathname, body }),
    });
  },
};

export class TerryRelayDurableObject {
  private readonly ctx: DurableObjectState;
  private pending = new Map<string, { resolve: (response: Response) => void; timer: ReturnType<typeof setTimeout>; socket: WebSocket }>();
  constructor(ctx: DurableObjectState, _env: Env) {
    this.ctx = ctx;
    // Heartbeat answered by the runtime without waking the DO from hibernation.
    try { ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong")); } catch { /* unsupported runtime */ }
  }

  /** Fail pending requests fast (for one socket, or all when null) instead of waiting for the 12s timeout. */
  private failPending(socket: WebSocket | null, status: number, error: string): void {
    for (const [id, entry] of this.pending) {
      if (socket && entry.socket !== socket) continue;
      clearTimeout(entry.timer); this.pending.delete(id);
      entry.resolve(json(status, { error }));
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/agent/connect") {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return json(426, { error: "WEBSOCKET_REQUIRED" });
      const pair = new WebSocketPair(), client = pair[0], server = pair[1];
      // Single connector: retire previous sockets so a stale one never receives requests.
      for (const old of this.ctx.getWebSockets()) {
        this.failPending(old, 503, "AGENMOTOR_CONNECTOR_REPLACED");
        try { old.close(4000, "replaced by newer connector"); } catch { /* already closed */ }
      }
      this.ctx.acceptWebSocket(server);
      server.send(JSON.stringify({ type: "connected", protocol: 1 }));
      return new Response(null, { status: 101, webSocket: client,
        headers: { "Sec-WebSocket-Protocol": "terry-agent" } });
    }
    if (url.pathname !== "/request" || request.method !== "POST") return json(404, { error: "NOT_FOUND" });
    const socket = this.ctx.getWebSockets().find((candidate) => candidate.readyState === 1);
    if (!socket) return json(503, { error: "AGENMOTOR_CONNECTOR_OFFLINE" });

    const input = await request.json() as { method?: string; path?: string; body?: string };
    const id = crypto.randomUUID();
    return await new Promise<Response>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(json(504, { error: "AGENMOTOR_CONNECTOR_TIMEOUT" }));
      }, 12_000);
      this.pending.set(id, { resolve, timer, socket });
      try {
        socket.send(JSON.stringify({ type: "request", id, method: input.method, path: input.path, body: input.body || "" }));
      } catch {
        clearTimeout(timer); this.pending.delete(id);
        resolve(json(503, { error: "AGENMOTOR_CONNECTOR_OFFLINE" }));
      }
    });
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    let data: { type?: string; id?: string; status?: number; contentType?: string; body?: string };
    try { data = JSON.parse(message); } catch { return; }
    if (data.type !== "response" || !data.id) return;
    const entry = this.pending.get(data.id);
    if (!entry || entry.socket !== socket) return;
    clearTimeout(entry.timer); this.pending.delete(data.id);
    let bytes = new Uint8Array();
    try {
      const binary = atob(data.body || "");
      bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    } catch { /* invalid body returns empty response */ }
    const status = data.status;
    if (typeof status !== "number" || !Number.isInteger(status) || status < 200 || status > 599) {
      entry.resolve(json(502, { error: "INVALID_CONNECTOR_RESPONSE" }));
      return;
    }
    const noBody = status === 204 || status === 205 || status === 304;
    entry.resolve(new Response(noBody ? null : bytes, { status,
      headers: { "content-type": data.contentType || "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
    }));
  }
  async webSocketClose(socket: WebSocket): Promise<void> {
    this.failPending(socket, 503, "AGENMOTOR_CONNECTOR_OFFLINE");
  }
  async webSocketError(socket: WebSocket): Promise<void> {
    this.failPending(socket, 503, "AGENMOTOR_CONNECTOR_OFFLINE");
  }
}
