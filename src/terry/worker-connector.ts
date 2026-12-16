/**
 * Opt-in outbound WebSocket connector for the TERRY Cloudflare relay.
 * Not auto-started: bootstrap must call this only when
 * TERRY_REMOTE_BRIDGE_ENABLED=true. TERRY_SECURE_TOKEN is never read.
 */
type RelayRequest = { type: "request"; id: string; method: "GET" | "POST"; path: string; body?: string };
type RelayResponse = { type: "response"; id: string; status: number; contentType: string; body: string };

export const HEARTBEAT_INTERVAL_MS = 30_000;
/** Stay below Cloudflare's 1 MiB WebSocket message cap after base64 (4/3) + JSON framing. */
export const MAX_RELAY_RESPONSE_BYTES = 700_000;

/**
 * Remote bridge must use a human-approval credential distinct from the one the
 * connector holds, otherwise the relay-reachable credential could approve tasks.
 */
export function remoteBridgeApprovalSeparationError(env: NodeJS.ProcessEnv): string | null {
  if (!env.ASSISTANT_APPROVAL_TOKEN) return "ASSISTANT_APPROVAL_TOKEN must be set (distinct from ASSISTANT_API_TOKEN) before enabling the remote bridge";
  if (env.ASSISTANT_APPROVAL_TOKEN === env.ASSISTANT_API_TOKEN) return "ASSISTANT_APPROVAL_TOKEN must differ from ASSISTANT_API_TOKEN";
  return null;
}

/**
 * Removes any approvalToken from a JSON response so it never leaves the machine.
 * Drops keys named approvalToken/approval_token at any depth and redacts any
 * remaining 64-hex string that equals a removed token. Non-JSON is scanned as text.
 */
export function stripApprovalTokens(bytes: ArrayBuffer | Uint8Array): Uint8Array {
  const raw = new TextDecoder().decode(bytes);
  const removed = new Set<string>();
  const scrub = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(scrub);
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (/^approval[_-]?token$/i.test(k)) { if (typeof v === "string") removed.add(v); continue; }
        out[k] = scrub(v);
      }
      return out;
    }
    return value;
  };
  let text: string;
  try { text = JSON.stringify(scrub(JSON.parse(raw))); } catch { text = raw; }
  for (const token of removed) text = text.split(token).join("[redacted]");
  text = text.replace(/("?approval[_-]?token"?\s*[:=]\s*"?)[a-f0-9]{64}/gi, "$1[redacted]");
  return new TextEncoder().encode(text);
}

/**
 * Reads a response body without ever holding more than `maxBytes` (+ one chunk) in memory.
 * Returns null (after cancelling the stream) as soon as the limit is crossed, instead of
 * buffering the whole body first. A declared content-length above the limit short-circuits.
 */
export async function readBoundedBody(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  // ONE bounded buffer, allocated once. Zero-filled typed arrays are lazily committed by the OS,
  // so reserving maxBytes up front costs address space, not resident memory, and it removes the
  // geometric-growth reallocations (old + new live at the same time, peak ~1.5x) of a growing buffer.
  //  - content-length present and no content-encoding: allocate exactly that (<= maxBytes).
  //  - otherwise (chunked / compressed): allocate maxBytes once.
  //  - a body longer than a (wrong) declared length jumps ONCE to maxBytes; it never doubles.
  const encoded = !!response.headers.get("content-encoding");
  const exact = !encoded && Number.isFinite(declared) && declared >= 0;
  let buf = new Uint8Array(exact ? Math.min(declared, maxBytes) : maxBytes);
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > maxBytes) { await reader.cancel().catch(() => {}); return null; }
    if (total + value.byteLength > buf.byteLength) {
      const grown = new Uint8Array(maxBytes);
      grown.set(buf.subarray(0, total));
      buf = grown;
    }
    buf.set(value, total);
    total += value.byteLength;
  }
  return buf.subarray(0, total); // a view over the single buffer: no extra copy
}

export function isRelayAllowedRoute(method: string, pathname: string): boolean {
  return safePath(method, pathname);
}

function safePath(method: string, pathname: string): boolean {
  return (method === "GET" && (pathname === "/v1/goals" || pathname === "/v1/tasks" ||
    /^\/v1\/tasks\/[A-Za-z0-9_-]{1,128}$/.test(pathname))) ||
    (method === "POST" && pathname === "/v1/tasks");
}
function decodeBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
function encodeBase64(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function getLoopbackOrigin(value?: string): string {
  const url = new URL(value || "http://127.0.0.1:8090");
  if (!["127.0.0.1", "localhost", "[::1]", "::1"].includes(url.hostname.toLowerCase()) ||
      url.protocol !== "http:" || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("TERRY_LOCAL_GATEWAY_URL must be a plain HTTP loopback origin");
  }
  return url.origin;
}

export function startTerryWorkerConnector(
  env: NodeJS.ProcessEnv = process.env,
  localGatewayUrl?: string,
): { stop: () => void } | null {
  if (env.TERRY_REMOTE_BRIDGE_ENABLED !== "true") return null;
  const worker = env.TERRY_WORKER_URL, connectorToken = env.TERRY_AGENT_CONNECTOR_TOKEN;
  const gatewayToken = env.ASSISTANT_API_TOKEN;
  if (!worker || !connectorToken || !gatewayToken)
    throw new Error("Remote bridge enabled but TERRY_WORKER_URL, TERRY_AGENT_CONNECTOR_TOKEN and ASSISTANT_API_TOKEN are required");
  if (typeof WebSocket === "undefined")
    throw new Error("TERRY connector requires Node.js with global WebSocket support (Node 22+)");
  const workerUrl = new URL(worker);
  if (workerUrl.protocol !== "https:" || workerUrl.username || workerUrl.password ||
      workerUrl.pathname !== "/" || workerUrl.search || workerUrl.hash)
    throw new Error("TERRY_WORKER_URL must be an HTTPS Worker origin");
  const gateway = getLoopbackOrigin(localGatewayUrl || env.TERRY_LOCAL_GATEWAY_URL);

  let stopped = false, socket: WebSocket | undefined;
  let reconnectTimer: NodeJS.Timeout | undefined;
  const connect = () => {
    if (stopped) return;
    const wsUrl = new URL("/agent/connect", workerUrl);
    wsUrl.protocol = "wss:";
    // The credential is carried in the WebSocket subprotocol header, never the URL.
    const ws = new WebSocket(wsUrl.toString(), ["terry-agent", `terry-agent.${connectorToken}`]);
    socket = ws;
    let gotPong = true;
    ws.addEventListener("message", async (event) => {
      if (String(event.data) === "pong") { gotPong = true; return; }
      let message: RelayRequest;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message.type !== "request" || !message.id || !safePath(message.method, message.path)) return;
      try {
        // x-terry-relay marks relayed traffic: it can never count as the local approval console (E6.2).
        const headers = new Headers({ authorization: `Bearer ${gatewayToken}`, accept: "application/json", "x-terry-relay": "1" });
        let body: Uint8Array | undefined;
        if (message.method === "POST") {
          body = decodeBase64(message.body || "");
          if (body.byteLength > 16 * 1024) throw new Error("request body too large");
          headers.set("content-type", "application/json");
        }
        const upstream = await fetch(new URL(message.path, gateway), {
          method: message.method, headers, body: body as BodyInit | undefined,
          redirect: "manual", signal: AbortSignal.timeout(10_000),
        });
        if (upstream.status >= 300 && upstream.status < 400) throw new Error("local gateway redirect blocked");
        const result: RelayResponse = {
          type: "response", id: message.id, status: upstream.status,
          contentType: upstream.headers.get("content-type") || "application/json",
          body: "",
        };
        const raw = await readBoundedBody(upstream, MAX_RELAY_RESPONSE_BYTES);
        const payload = raw ? stripApprovalTokens(raw) : null;
        if (!payload || payload.byteLength > MAX_RELAY_RESPONSE_BYTES) {
          result.status = 502;
          result.contentType = "application/json";
          result.body = encodeBase64(new TextEncoder().encode('{"error":"RESPONSE_TOO_LARGE_FOR_RELAY"}').buffer);
        } else {
          result.body = encodeBase64(payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength) as ArrayBuffer);
        }
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(result));
      } catch {
        const result: RelayResponse = { type: "response", id: message.id, status: 502,
          contentType: "application/json",
          body: encodeBase64(new TextEncoder().encode('{"error":"LOCAL_GATEWAY_UNREACHABLE"}').buffer) };
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(result));
      }
    });
    // Heartbeat: the DO answers "ping" with "pong" without waking; no pong => reconnect.
    const heartbeat = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (!gotPong) { try { ws.close(4001, "heartbeat timeout"); } catch { /* ignore */ } return; }
      gotPong = false;
      try { ws.send("ping"); } catch { /* close handler reconnects */ }
    }, HEARTBEAT_INTERVAL_MS);
    heartbeat.unref?.();
    ws.addEventListener("close", () => { clearInterval(heartbeat); scheduleReconnect(); });
    // Idempotent: undici dispatches "error" again from inside close() on a failed handshake
    // (e.g. untrusted TLS certificate); an unguarded close() here recursed until the process crashed.
    let closing = false;
    ws.addEventListener("error", () => {
      if (closing) return;
      closing = true;
      try { ws.close(); } catch { /* already closed */ }
    });
  };
  const scheduleReconnect = () => {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => { reconnectTimer = undefined; connect(); }, 5_000);
  };
  connect();
  return { stop: () => {
    stopped = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    socket?.close(1000, "connector stopped");
  }};
}
