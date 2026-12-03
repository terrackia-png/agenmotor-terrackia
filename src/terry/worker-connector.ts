/**
 * Opt-in outbound WebSocket connector for the TERRY Cloudflare relay.
 * Not auto-started: bootstrap must call this only when
 * TERRY_REMOTE_BRIDGE_ENABLED=true. TERRY_SECURE_TOKEN is never read.
 */
type RelayRequest = { type: "request"; id: string; method: "GET" | "POST"; path: string; body?: string };
type RelayResponse = { type: "response"; id: string; status: number; contentType: string; body: string };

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
    ws.addEventListener("message", async (event) => {
      let message: RelayRequest;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message.type !== "request" || !message.id || !safePath(message.method, message.path)) return;
      try {
        const headers = new Headers({ authorization: `Bearer ${gatewayToken}`, accept: "application/json" });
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
          body: encodeBase64(await upstream.arrayBuffer()),
        };
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(result));
      } catch {
        const result: RelayResponse = { type: "response", id: message.id, status: 502,
          contentType: "application/json",
          body: encodeBase64(new TextEncoder().encode('{"error":"LOCAL_GATEWAY_UNREACHABLE"}').buffer) };
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(result));
      }
    });
    ws.addEventListener("close", scheduleReconnect);
    ws.addEventListener("error", () => ws.close());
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
