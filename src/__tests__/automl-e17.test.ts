/**
 * E5.4: prueba E-17 de AutoML contra un servicio SIMULADO.
 *
 * E-17 (ARQUITECTURA_CANONICA): "primero con un servicio simulado y después con
 * el real: /health, /schema y /predict con datos válidos, con una variable
 * faltante y con un valor no numérico". Pasa si predice con datos válidos,
 * rechaza los otros dos casos antes de llamar a /predict y no ejecuta ninguna
 * acción.
 *
 * Esta es solo la primera mitad (simulador). El servicio simulado es un
 * servidor HTTP que escucha en 127.0.0.1 con un puerto efímero dentro del
 * propio test; no hay red real ni servicio AutoML real. La segunda mitad
 * (servicio real) está en automl-e17-real.test.ts (opt-in con AUTOML_REAL=1).
 *
 * A diferencia de automl-client.test.ts (E5.3, el cliente solo), acá se entra
 * por la herramienta `automl_predict` y por `executeTool`, es decir, por el
 * mismo camino que usa el agente, con la política central de acciones activa.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createBuiltinTools, executeTool } from "../agent/tools.js";
import { classifyTool, decideToolAction, type AutonomyMode } from "../agent/action-policy.js";
import { AutoMLClient } from "../integrations/automl-client.js";
import {
  MockConwayClient,
  MockInferenceClient,
  createTestConfig,
  createTestDb,
  createTestIdentity,
} from "./mocks.js";
import type { AutomatonTool, ToolContext } from "../types.js";

// Igual que local-blocked-tools.test.ts: evita cargar el ABI de erc8004.
vi.mock("../registry/erc8004.js", () => ({
  queryAgent: vi.fn(),
  getTotalAgents: vi.fn().mockResolvedValue(0),
  registerAgent: vi.fn(),
  leaveFeedback: vi.fn(),
}));

/** Las únicas rutas que el contrato permite tocar. */
const ALLOWED_REQUESTS = new Set(["GET /health", "GET /schema", "POST /predict"]);
const PREDICTION = { prediction: 0.42, model: "simulado" };
const MODES: AutonomyMode[] = ["supervised", "autonomous"];

function toolByName(tools: AutomatonTool[], name: string): AutomatonTool {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new Error(`falta la herramienta ${name}`);
  return tool;
}

/** Variables que declara la herramienta automl_predict (su esquema de parámetros). */
function declaredFeatures(tool: AutomatonTool): string[] {
  const params = tool.parameters as {
    properties: { data: { required: string[]; properties: Record<string, { type: string }> } };
  };
  return params.properties.data.required;
}

interface Recorded {
  key: string;
  body: string;
  contentType: string | undefined;
}

let server: Server;
let baseUrl: string;
let recorded: Recorded[];
let features: string[];
let tools: AutomatonTool[];
let ctx: ToolContext;

function approvalsCount(): number {
  const table = ctx.db.raw
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tool_action_approvals'")
    .get();
  return table
    ? (ctx.db.raw.prepare("SELECT COUNT(*) AS n FROM tool_action_approvals").get() as { n: number }).n
    : 0;
}

function validData(): Record<string, number> {
  return Object.fromEntries(features.map((name, i) => [name, i * 1.5 - 3]));
}

beforeEach(async () => {
  tools = createBuiltinTools("test-sandbox-id");
  features = declaredFeatures(toolByName(tools, "automl_predict"));
  recorded = [];

  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const key = `${req.method} ${req.url}`;
      recorded.push({ key, body, contentType: req.headers["content-type"] });
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      };
      if (key === "GET /health") return send(200, { status: "ok", model_loaded: true });
      if (key === "GET /schema") {
        return send(200, { required_features: features, feature_count: features.length });
      }
      if (key === "POST /predict") return send(200, PREDICTION);
      return send(404, { detail: "Not Found" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;

  // La herramienta construye su cliente con la URL de AUTOML_API_URL.
  vi.stubEnv("AUTOML_API_URL", baseUrl);
  vi.stubEnv("TERRACKIA_LOCAL_ONLY", "");
  vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "");
  vi.stubEnv("AUTONOMY_MODE", "");

  ctx = {
    identity: createTestIdentity(),
    config: createTestConfig(),
    db: createTestDb(),
    conway: new MockConwayClient(),
    inference: new MockInferenceClient(),
  };
});

afterEach(async () => {
  vi.unstubAllEnvs();
  ctx.db.close();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("E-17 (simulador): contrato entre la herramienta y el servicio", () => {
  it("automl_predict declara 12 variables numéricas, todas obligatorias y sin extras", () => {
    const tool = toolByName(tools, "automl_predict");
    const params = tool.parameters as {
      required: string[];
      properties: { data: { properties: Record<string, { type: string }>; additionalProperties: boolean } };
    };
    expect(params.required).toEqual(["data"]);
    expect(features).toEqual(Array.from({ length: 12 }, (_, i) => `feature_${i}`));
    expect(Object.keys(params.properties.data.properties).sort()).toEqual([...features].sort());
    for (const name of features) expect(params.properties.data.properties[name].type).toBe("number");
    expect(params.properties.data.additionalProperties).toBe(false);
  });

  it("la URL por defecto del cliente es el puerto local 8765 y AUTOML_API_URL la reemplaza", async () => {
    vi.stubEnv("AUTOML_API_URL", "");
    const original = globalThis.fetch;
    const seen: string[] = [];
    // fetch inyectado: no abre ninguna conexión.
    globalThis.fetch = (async (input: string | URL | Request) => {
      seen.push(String(input));
      return new Response(JSON.stringify({ status: "ok", model_loaded: true }), { status: 200 });
    }) as typeof fetch;
    try {
      await new AutoMLClient().health();
      vi.stubEnv("AUTOML_API_URL", "http://127.0.0.1:9/");
      await new AutoMLClient().health();
    } finally {
      globalThis.fetch = original;
    }
    expect(seen).toEqual(["http://127.0.0.1:8765/health", "http://127.0.0.1:9/health"]);
  });
});

describe("E-17 (simulador): /health y /schema", () => {
  it("/health informa el servicio arriba y el modelo cargado", async () => {
    await expect(new AutoMLClient().health()).resolves.toEqual({ status: "ok", model_loaded: true });
    expect(recorded.map((r) => r.key)).toEqual(["GET /health"]);
  });

  it("/schema devuelve las mismas 12 variables que declara automl_predict", async () => {
    const schema = await new AutoMLClient().schema();
    expect(schema.required_features).toEqual(features);
    expect(schema.feature_count).toBe(12);
    expect(recorded.map((r) => r.key)).toEqual(["GET /schema"]);
  });
});

describe("E-17 (simulador): /predict por executeTool", () => {
  for (const mode of MODES) {
    it(`datos válidos (${mode}): predice y devuelve la respuesta del servicio`, async () => {
      vi.stubEnv("AUTONOMY_MODE", mode);
      const data = validData();
      const result = await executeTool("automl_predict", { data }, tools, ctx);

      expect(result.error).toBeUndefined();
      expect(JSON.parse(result.result)).toEqual(PREDICTION);
      expect(recorded.map((r) => r.key)).toEqual(["GET /schema", "POST /predict"]);
      const predict = recorded[1];
      expect(predict.contentType).toBe("application/json");
      expect(JSON.parse(predict.body)).toEqual({ data });
    });

    it(`una variable faltante (${mode}): se rechaza antes de llamar a /predict`, async () => {
      vi.stubEnv("AUTONOMY_MODE", mode);
      const data = validData();
      delete data.feature_11;
      const result = await executeTool("automl_predict", { data }, tools, ctx);

      expect(result.result).toBe("");
      expect(result.error).toBe("Variables incorrectas. Faltan: feature_11. Extras: ");
      expect(recorded.map((r) => r.key)).toEqual(["GET /schema"]);
    });

    it(`un valor no numérico (${mode}): se rechaza antes de llamar a /predict`, async () => {
      vi.stubEnv("AUTONOMY_MODE", mode);
      const data: Record<string, unknown> = validData();
      data.feature_3 = "3.5";
      const result = await executeTool("automl_predict", { data }, tools, ctx);

      expect(result.result).toBe("");
      expect(result.error).toBe("Valor numérico inválido: feature_3");
      expect(recorded.map((r) => r.key)).toEqual(["GET /schema"]);
    });
  }
});

describe("E-17 (simulador): no ejecuta ninguna acción", () => {
  it("es de solo lectura según la política central: interna, segura y sin aprobación", () => {
    const tool = toolByName(tools, "automl_predict");
    expect(tool.riskLevel).toBe("safe");
    expect(classifyTool("automl_predict").actionClass).toBe("interna_autonoma");
    for (const mode of MODES) {
      expect(decideToolAction("automl_predict", tool.riskLevel, { localOnly: false, mode })).toBe("allow");
    }
  });

  it("los tres casos solo tocan /health, /schema y /predict, y no crean aprobaciones", async () => {
    const data = validData();
    await new AutoMLClient().health();
    await executeTool("automl_predict", { data }, tools, ctx);
    const missing = validData();
    delete missing.feature_0;
    await executeTool("automl_predict", { data: missing }, tools, ctx);
    await executeTool("automl_predict", { data: { ...validData(), feature_5: Number.NaN } }, tools, ctx);

    for (const r of recorded) expect(ALLOWED_REQUESTS.has(r.key), r.key).toBe(true);
    expect(recorded.filter((r) => r.key === "POST /predict")).toHaveLength(1);
    expect(approvalsCount()).toBe(0);
  });
});

describe("automl_predict en modo TERRACKIA_LOCAL_ONLY: solo hacia el AutoML local", () => {
  // Con TERRACKIA_LOCAL_ONLY=true la herramienta se permite solo si el destino es loopback y el
  // puerto coincide con AUTOML_API_PORT (ver automl-local-destination.test.ts).
  for (const mode of MODES) {
    it(`(${mode}) predice contra el simulador local sin crear aprobaciones`, async () => {
      vi.stubEnv("TERRACKIA_LOCAL_ONLY", "true");
      vi.stubEnv("AUTONOMY_MODE", mode);
      vi.stubEnv("AUTOML_API_PORT", new URL(baseUrl).port);
      const result = await executeTool("automl_predict", { data: validData() }, tools, ctx);

      expect(result.error).toBeUndefined();
      expect(JSON.parse(result.result)).toEqual(PREDICTION);
      expect(approvalsCount()).toBe(0);
    });

    it(`(${mode}) con otro puerto se rechaza y no se envía ningún pedido al servicio`, async () => {
      vi.stubEnv("TERRACKIA_LOCAL_ONLY", "true");
      vi.stubEnv("AUTONOMY_MODE", mode);
      vi.stubEnv("AUTOML_API_PORT", "8765");
      const result = await executeTool("automl_predict", { data: validData() }, tools, ctx);

      expect(result.error).toMatch(/destino no permitido en modo local/);
      expect(recorded).toHaveLength(0);
      expect(approvalsCount()).toBe(0);
    });
  }
});
