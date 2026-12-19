/**
 * E5.4, segunda mitad: E-17 contra el servicio AutoML REAL en 127.0.0.1:8765.
 *
 * Opt-in: solo corre con AUTOML_REAL=1 y el servicio ya levantado a mano
 * (ver docs/AUTOML_VARIABLES.md). La CI no lo corre. Usa el cliente del repo y la
 * herramienta automl_predict con TERRACKIA_LOCAL_ONLY=true (política de destino local).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBuiltinTools, executeTool } from "../agent/tools.js";
import { AutoMLClient } from "../integrations/automl-client.js";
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

const REAL = process.env.AUTOML_REAL === "1";
const BASE = "http://127.0.0.1:8765";
const FEATURES = Array.from({ length: 12 }, (_, i) => `feature_${i}`);
const zeros = () => Object.fromEntries(FEATURES.map((f) => [f, 0]));
const log = (label: string, value: unknown) => console.log(`[E-17 real] ${label}: ${JSON.stringify(value)}`);

/** POST /predict directo (sin la validación del cliente), solo para ver la respuesta 422 del servicio. */
async function rawPredict(data: unknown): Promise<{ status: number; body: unknown }> {
  const res = await fetch(`${BASE}/predict`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data }),
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
  });
  return { status: res.status, body: await res.json() };
}

describe.skipIf(!REAL)("E-17 contra el servicio AutoML real (AUTOML_REAL=1)", () => {
  let tools: AgenmotorTool[];
  let ctx: ToolContext;

  beforeEach(() => {
    vi.stubEnv("AUTOML_API_URL", BASE);
    vi.stubEnv("AUTOML_API_PORT", "8765");
    vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "");
    tools = createBuiltinTools("test-sandbox-id");
    ctx = {
      identity: createTestIdentity(),
      config: createTestConfig(),
      db: createTestDb(),
      conway: new MockConwayClient(),
      inference: new MockInferenceClient(),
    };
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    ctx.db.close();
  });

  const client = () => new AutoMLClient(BASE, 10000, { requireLocal: true, port: 8765 });

  it("/health", async () => {
    const health = await client().health();
    log("GET /health", health);
    expect(health).toEqual({ status: "operational", model_loaded: true });
  });

  it("/schema: 12 variables feature_0..feature_11", async () => {
    const schema = await client().schema();
    log("GET /schema", schema);
    expect(schema.required_features).toEqual(FEATURES);
    expect(schema.feature_count).toBe(12);
  });

  it("/predict con datos válidos", async () => {
    const result = await client().predict(zeros());
    log("POST /predict (12 en 0)", result);
    expect(result).toEqual({ prediction: 0, model: "LightGBM", status: "success" });
  });

  it("variable faltante: el cliente la rechaza antes de /predict; el servicio responde 422", async () => {
    const data = zeros();
    delete data.feature_11;
    await expect(client().predict(data)).rejects.toThrow(/Variables incorrectas\. Faltan: feature_11/);
    const raw = await rawPredict(data);
    log("POST /predict sin feature_11 (directo)", raw);
    expect(raw.status).toBe(422);
  });

  it("valor no numérico: el cliente lo rechaza antes de /predict; el servicio responde 422", async () => {
    const data = { ...zeros(), feature_3: "abc" } as unknown as Record<string, number>;
    await expect(client().predict(data)).rejects.toThrow(/Valor numérico inválido: feature_3/);
    const raw = await rawPredict(data);
    log("POST /predict con \"abc\" (directo)", raw);
    expect(raw.status).toBe(422);
  });

  for (const mode of ["supervised", "autonomous"] as const) {
    it(`(${mode}) automl_predict con TERRACKIA_LOCAL_ONLY=true pasa la política de destino local`, async () => {
      vi.stubEnv("TERRACKIA_LOCAL_ONLY", "true");
      vi.stubEnv("AUTONOMY_MODE", mode);
      const ok = await executeTool("automl_predict", { data: zeros() }, tools, ctx);
      log(`automl_predict ${mode} válido`, { result: ok.result, error: ok.error });
      expect(ok.error).toBeUndefined();
      expect(JSON.parse(ok.result)).toEqual({ prediction: 0, model: "LightGBM", status: "success" });

      const missing = zeros();
      delete missing.feature_0;
      const bad = await executeTool("automl_predict", { data: missing }, tools, ctx);
      log(`automl_predict ${mode} sin feature_0`, { error: bad.error });
      expect(bad.error).toMatch(/Faltan: feature_0/);

      vi.stubEnv("AUTOML_API_URL", "http://127.0.0.1:8766");
      const wrongPort = await executeTool("automl_predict", { data: zeros() }, tools, ctx);
      log(`automl_predict ${mode} puerto 8766`, { error: wrongPort.error });
      expect(wrongPort.error).toMatch(/destino no permitido en modo local/);
    });
  }
});
