/**
 * automl_predict en modo TERRACKIA_LOCAL_ONLY: solo hacia el servicio AutoML local.
 *
 * Sin red real: los servidores escuchan en 127.0.0.1 con puerto efímero y el DNS se inyecta.
 * Los destinos no locales usan IP literales (dns.lookup no consulta la red para ellas).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createBuiltinTools, executeTool } from "../agent/tools.js";
import {
  ACTION_POLICY,
  LOCAL_ONLY_ALLOWED_TOOLS,
  LOCAL_ONLY_BLOCKED_TOOLS,
  LOCAL_ONLY_DESTINATION_GUARDED_TOOLS,
  classifyTool,
  decideToolAction,
  isProtectedClass,
  requiresApprovalSupervised,
  type AutonomyMode,
} from "../agent/action-policy.js";
import { AUTOML_MAX_RESPONSE_BYTES, AutoMLClient, resolveLocalAutoMLBase, type AutoMLLookup } from "../integrations/automl-client.js";
import {
  MockConwayClient,
  MockInferenceClient,
  createTestConfig,
  createTestDb,
  createTestIdentity,
} from "./mocks.js";
import type { AgenmotorTool, ToolContext } from "../types.js";

vi.mock("../registry/erc8004.js", () => ({
  queryAgent: vi.fn(),
  getTotalAgents: vi.fn().mockResolvedValue(0),
  registerAgent: vi.fn(),
  leaveFeedback: vi.fn(),
}));

const FEATURES = Array.from({ length: 12 }, (_, i) => `feature_${i}`);
const MODES: AutonomyMode[] = ["supervised", "autonomous"];

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

let server: Server;
let port: number;
let hits: string[];
let handler: Handler;

const json = (res: ServerResponse, status: number, payload: unknown) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
};

const contractHandler: Handler = (req, res) => {
  const key = `${req.method} ${req.url}`;
  if (key === "GET /health") return json(res, 200, { status: "operational", model_loaded: true });
  if (key === "GET /schema") return json(res, 200, { required_features: FEATURES, feature_count: 12 });
  if (key === "POST /predict") return json(res, 200, { prediction: 1, model: "LightGBM", status: "success" });
  return json(res, 404, { detail: "Not Found" });
};

/** DNS simulado: nombre -> direcciones. */
function fakeLookup(table: Record<string, string[]>): AutoMLLookup & { calls: string[] } {
  const calls: string[] = [];
  const fn = (async (hostname: string) => {
    calls.push(hostname);
    const list = table[hostname];
    if (!list) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND" });
    return list.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  }) as AutoMLLookup & { calls: string[] };
  fn.calls = calls;
  return fn;
}

function localClient(url: string, opts: { lookup?: AutoMLLookup; port?: number; timeoutMs?: number; denied?: string[] } = {}) {
  return new AutoMLClient(url, opts.timeoutMs ?? 2000, {
    requireLocal: true,
    port: opts.port ?? port,
    lookup: opts.lookup,
    onDestinationDenied: (reason) => opts.denied?.push(reason),
  });
}

function validData(): Record<string, number> {
  return Object.fromEntries(FEATURES.map((name, i) => [name, i]));
}

beforeEach(async () => {
  hits = [];
  handler = contractHandler;
  server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`);
    req.resume();
    req.on("end", () => handler(req, res));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("cliente con requireLocal: validación del destino", () => {
  it("destino local permitido: el nombre se resuelve y el pedido va a la IP validada", async () => {
    const lookup = fakeLookup({ "automl.test": ["127.0.0.1"] });
    const denied: string[] = [];
    const health = await localClient(`http://automl.test:${port}`, { lookup, denied }).health();
    expect(health).toEqual({ status: "operational", model_loaded: true });
    expect(lookup.calls).toEqual(["automl.test"]);
    expect(hits).toEqual(["GET /health"]);
    expect(denied).toEqual([]);
  });

  it("127.0.0.1 con el DNS real del sistema y predicción completa", async () => {
    const result = await localClient(`http://127.0.0.1:${port}`).predict(validData());
    expect(result).toEqual({ prediction: 1, model: "LightGBM", status: "success" });
  });

  it("hostname que resuelve a otra IP: rechazado, auditado y sin pedidos", async () => {
    const lookup = fakeLookup({ "automl.test": ["93.184.216.34"] });
    const denied: string[] = [];
    await expect(localClient(`http://automl.test:${port}`, { lookup, denied }).health())
      .rejects.toThrow(/destino no permitido en modo local: .*IP no locales: 93\.184\.216\.34/);
    expect(denied).toHaveLength(1);
    expect(hits).toEqual([]);
  });

  it("hostname que resuelve a una mezcla local + pública: rechazado", async () => {
    const lookup = fakeLookup({ "automl.test": ["127.0.0.1", "10.0.0.5"] });
    const denied: string[] = [];
    await expect(localClient(`http://automl.test:${port}`, { lookup, denied }).health())
      .rejects.toThrow(/IP no locales: 10\.0\.0\.5/);
    expect(denied).toHaveLength(1);
    expect(hits).toEqual([]);
  });

  it("::1 y todo 127.0.0.0/8 cuentan como loopback; ::ffff:127.0.0.1 no", async () => {
    const lookup = fakeLookup({ a: ["::1", "127.0.0.1"], b: ["127.8.9.10"], c: ["::ffff:127.0.0.1"], d: ["::1"] });
    await expect(localClient(`http://a:${port}`, { lookup }).health()).resolves.toBeTruthy();
    await expect(resolveLocalAutoMLBase("http://b:8765/", 8765, lookup)).resolves.toBe("http://127.8.9.10:8765");
    await expect(resolveLocalAutoMLBase("http://d:8765", 8765, lookup)).resolves.toBe("http://[::1]:8765");
    await expect(localClient(`http://c:${port}`, { lookup }).health()).rejects.toThrow(/IP no locales/);
  });

  it("URL con credenciales: rechazada sin resolver ni conectar", async () => {
    const lookup = fakeLookup({ "127.0.0.1": ["127.0.0.1"] });
    const denied: string[] = [];
    await expect(localClient(`http://user:pass@127.0.0.1:${port}`, { lookup, denied }).health())
      .rejects.toThrow(/credenciales/);
    expect(denied[0]).not.toMatch(/pass/);
    expect(lookup.calls).toEqual([]);
    expect(hits).toEqual([]);
  });

  it("puerto distinto del configurado: rechazado", async () => {
    await expect(localClient(`http://127.0.0.1:${port}`, { port: port === 8765 ? 8766 : 8765 }).health())
      .rejects.toThrow(/puerto .* distinto del permitido/);
    await expect(localClient("http://127.0.0.1").health()).rejects.toThrow(/puerto 80 distinto/);
    expect(hits).toEqual([]);
  });

  it("esquema distinto de http: rechazado", async () => {
    await expect(localClient(`https://127.0.0.1:${port}`).health()).rejects.toThrow(/esquema https: no permitido/);
    expect(hits).toEqual([]);
  });

  it("AUTOML_API_PORT define el puerto exigido (por defecto 8765)", async () => {
    vi.stubEnv("AUTOML_API_PORT", String(port));
    const ok = new AutoMLClient(`http://127.0.0.1:${port}`, 2000, { requireLocal: true });
    await expect(ok.health()).resolves.toBeTruthy();
    vi.stubEnv("AUTOML_API_PORT", "");
    const other = new AutoMLClient(`http://127.0.0.1:${port}`, 2000, { requireLocal: true });
    await expect(other.health()).rejects.toThrow(/distinto del permitido 8765/);
  });
});

describe("cliente: transporte endurecido", () => {
  it("redirección: rechazada sin seguirla", async () => {
    handler = (req, res) => {
      if (req.url === "/health") {
        res.writeHead(302, { Location: `http://127.0.0.1:${port}/elsewhere` });
        return res.end();
      }
      return json(res, 200, { status: "operational", model_loaded: true });
    };
    await expect(localClient(`http://127.0.0.1:${port}`).health()).rejects.toThrow(/redirección rechazada en \/health: HTTP 302/);
    expect(hits).toEqual(["GET /health"]);
  });

  it("respuesta demasiado grande (sin Content-Length): se corta la lectura", async () => {
    handler = (_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      const chunk = "x".repeat(16 * 1024);
      for (let i = 0; i < 8; i++) res.write(chunk);
      res.end();
    };
    await expect(localClient(`http://127.0.0.1:${port}`).health())
      .rejects.toThrow(new RegExp(`demasiado grande en /health: más de ${AUTOML_MAX_RESPONSE_BYTES} bytes`));
  });

  it("respuesta demasiado grande (Content-Length declarado): rechazada", async () => {
    handler = (_req, res) => {
      const body = "x".repeat(AUTOML_MAX_RESPONSE_BYTES + 1);
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": String(body.length) });
      res.end(body);
    };
    await expect(localClient(`http://127.0.0.1:${port}`).health()).rejects.toThrow(/demasiado grande/);
  });

  it("timeout: el servicio no responde", async () => {
    handler = () => undefined;
    await expect(localClient(`http://127.0.0.1:${port}`, { timeoutMs: 150 }).health())
      .rejects.toThrow(/AutoML timeout: \/health sin respuesta en 150 ms/);
  });

  it("servicio caído: error claro", async () => {
    const dead = createServer();
    await new Promise<void>((resolve) => dead.listen(0, "127.0.0.1", resolve));
    const deadPort = (dead.address() as AddressInfo).port;
    await new Promise<void>((resolve) => dead.close(() => resolve()));
    await expect(localClient(`http://127.0.0.1:${deadPort}`, { port: deadPort }).health())
      .rejects.toThrow(/AutoML no disponible en \/health/);
  });
});

/** Herramientas de Conway retiradas en E7 (D3 y D4): ya no existen, así que nada puede ejecutarlas. */
const E7_RETIRED_TOOLS = [
  // grupo 3: hijos y replicación
  "spawn_child", "start_child", "fund_child", "list_children", "check_child_status", "message_child",
  "prune_dead_children", "verify_child_constitution",
  // grupo 4: pagos, créditos, x402, dominios y automodificación
  "check_credits", "check_usdc_balance", "topup_credits", "transfer_credits", "x402_fetch",
  "search_domains", "register_domain", "manage_dns", "edit_own_file", "install_npm_package",
  // grupo 6: alma
  "update_soul", "reflect_on_soul", "view_soul", "view_soul_history",
  // grupo 7: automodificación y upstream
  "revert_last_edit", "review_upstream_changes", "pull_upstream", "reset_to_upstream",
  // grupo 8: relay social
  "send_message",
  // grupo 9: registro ERC-8004
  "register_erc8004", "update_agent_card", "discover_agents", "give_feedback", "check_reputation",
  // grupo 10: API de Conway (sandboxes, puertos, modelos remotos, señal de auxilio)
  "create_sandbox", "delete_sandbox", "list_sandboxes", "expose_port", "remove_port", "list_models",
  "distress_signal",
];

describe("herramienta automl_predict con TERRACKIA_LOCAL_ONLY=true", () => {
  let tools: AgenmotorTool[];
  let ctx: ToolContext;

  beforeEach(() => {
    tools = createBuiltinTools("test-sandbox-id");
    ctx = {
      identity: createTestIdentity(),
      config: createTestConfig(),
      db: createTestDb(),
      conway: new MockConwayClient(),
      inference: new MockInferenceClient(),
    };
    vi.stubEnv("TERRACKIA_LOCAL_ONLY", "true");
    vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "");
  });

  afterEach(() => ctx.db.close());

  const denials = () =>
    ctx.db.raw
      .prepare("SELECT tool_name, decision, reason FROM policy_decisions WHERE tool_name = 'automl_predict'")
      .all() as Array<{ tool_name: string; decision: string; reason: string }>;

  for (const mode of MODES) {
    it(`(${mode}) destino local: predice y no audita rechazos`, async () => {
      vi.stubEnv("AUTONOMY_MODE", mode);
      vi.stubEnv("AUTOML_API_URL", `http://127.0.0.1:${port}`);
      vi.stubEnv("AUTOML_API_PORT", String(port));
      const result = await executeTool("automl_predict", { data: validData() }, tools, ctx);
      expect(result.error).toBeUndefined();
      expect(JSON.parse(result.result)).toEqual({ prediction: 1, model: "LightGBM", status: "success" });
      expect(denials()).toEqual([]);
    });

    it(`(${mode}) destino no local: rechazado y registrado en policy_decisions`, async () => {
      vi.stubEnv("AUTONOMY_MODE", mode);
      vi.stubEnv("AUTOML_API_URL", "http://10.255.255.1:8765");
      vi.stubEnv("AUTOML_API_PORT", "8765");
      const result = await executeTool("automl_predict", { data: validData() }, tools, ctx);
      expect(result.error).toMatch(/destino no permitido en modo local/);
      const rows = denials();
      expect(rows).toHaveLength(1);
      expect(rows[0].decision).toBe("deny");
      expect(rows[0].reason).toMatch(/^LOCAL_ONLY_AUTOML_DESTINATION_DENIED: .*10\.255\.255\.1/);
      expect(hits).toEqual([]);
    });

    it(`(${mode}) LOCAL_ONLY sigue bloqueando otras herramientas`, async () => {
      vi.stubEnv("AUTONOMY_MODE", mode);
      // Herramientas que siguen existiendo después de E7 y que LOCAL_ONLY bloquea en los dos modos.
      // git_commit escribe en el repo y modify_heartbeat cambia la configuración del agente.
      for (const name of ["read_file", "git_status", "git_commit", "modify_heartbeat"]) {
        expect(tools.some((t) => t.name === name), `${name} tiene que existir`).toBe(true);
        const result = await executeTool(name, {}, tools, ctx);
        expect(result.error, name).toMatch(/LOCAL_ONLY_TOOL_NOT_ALLOWLISTED/);
        expect(result.result, name).toBe("");
      }
    });

    it(`(${mode}) las herramientas retiradas en E7 dan "Unknown tool" y no ejecutan nada`, async () => {
      vi.stubEnv("AUTONOMY_MODE", mode);
      for (const name of E7_RETIRED_TOOLS) {
        expect(tools.some((t) => t.name === name), `${name} no tiene que existir`).toBe(false);
        const result = await executeTool(name, {}, tools, ctx);
        expect(result.error, name).toBe(`Unknown tool: ${name}`);
        expect(result.result, name).toBe("");
        expect(result.durationMs, name).toBe(0);
      }
      const rows = ctx.db.raw
        .prepare(`SELECT COUNT(*) AS n FROM policy_decisions WHERE tool_name IN (${E7_RETIRED_TOOLS.map(() => "?").join(",")})`)
        .get(...E7_RETIRED_TOOLS) as { n: number };
      expect(rows.n).toBe(0);
    });
  }
});

describe("política central: LOCAL_ONLY sin cambios fuera de automl_predict", () => {
  /** Copia literal de decideToolAction antes de este cambio. */
  function previousDecision(toolName: string, riskLevel: string | undefined, mode: AutonomyMode): string {
    const c = classifyTool(toolName);
    if (c.actionClass === "prohibida") return "forbidden";
    if (LOCAL_ONLY_BLOCKED_TOOLS.has(toolName)) return "blocked_local_only";
    if (mode === "autonomous") {
      const protectedAction = isProtectedClass(c.actionClass) || riskLevel === "dangerous";
      const guarded = !protectedAction && Boolean(c.entry?.guard);
      if (!LOCAL_ONLY_ALLOWED_TOOLS.has(toolName) && !protectedAction && !guarded) return "blocked_local_only";
      return protectedAction ? "approval" : guarded ? "guarded" : "allow";
    }
    const needsApproval = requiresApprovalSupervised(toolName) || riskLevel === "dangerous";
    if (!LOCAL_ONLY_ALLOWED_TOOLS.has(toolName) && !needsApproval) return "blocked_local_only";
    return needsApproval ? "approval" : "allow";
  }

  it("solo automl_predict tiene destino vigilado", () => {
    expect([...LOCAL_ONLY_DESTINATION_GUARDED_TOOLS]).toEqual(["automl_predict"]);
  });

  for (const mode of MODES) {
    it(`(${mode}) toda otra herramienta decide igual que antes`, () => {
      const tools = createBuiltinTools("test-sandbox-id");
      const names = new Set([...Object.keys(ACTION_POLICY), ...tools.map((t) => t.name), "unknown_tool_x"]);
      names.delete("automl_predict");
      for (const name of names) {
        const risk = tools.find((t) => t.name === name)?.riskLevel;
        expect(decideToolAction(name, risk, { localOnly: true, mode }), name).toBe(previousDecision(name, risk, mode));
      }
      expect(previousDecision("automl_predict", "safe", mode)).toBe("blocked_local_only");
      expect(decideToolAction("automl_predict", "safe", { localOnly: true, mode })).toBe("allow");
    });
  }
});
