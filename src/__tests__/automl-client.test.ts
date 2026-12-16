/**
 * E5.3: tests del cliente AutoML contra un servicio simulado.
 *
 * El servicio simulado es un servidor HTTP que escucha solo en 127.0.0.1
 * dentro del propio test, con un puerto efímero. No hay red real ni servicio
 * AutoML real: solo se prueba el contrato que el cliente espera
 * (GET /health, GET /schema, POST /predict).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { AutoMLClient } from "../integrations/automl-client.js";

const FEATURES = Array.from({ length: 12 }, (_, i) => `feature_${i}`);

function validData(): Record<string, number> {
  return Object.fromEntries(FEATURES.map((name, i) => [name, i + 0.5]));
}

interface RecordedRequest {
  method: string;
  url: string;
  body: string;
  contentType: string | undefined;
}

type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void;

let server: Server;
let baseUrl: string;
let recorded: RecordedRequest[];
let routes: Record<string, Handler>;

function json(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

const defaultRoutes = (): Record<string, Handler> => ({
  "GET /health": (_req, res) => json(res, 200, { status: "ok", model_loaded: true }),
  "GET /schema": (_req, res) =>
    json(res, 200, { required_features: FEATURES, feature_count: FEATURES.length }),
  "POST /predict": (_req, res) => json(res, 200, { prediction: 0.42 }),
});

beforeEach(async () => {
  recorded = [];
  routes = defaultRoutes();
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      recorded.push({
        method: req.method ?? "",
        url: req.url ?? "",
        body,
        contentType: req.headers["content-type"],
      });
      const handler = routes[`${req.method} ${req.url}`];
      if (!handler) {
        json(res, 404, { detail: "Not Found" });
        return;
      }
      handler(req, res, body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("AutoMLClient: respuesta correcta", () => {
  it("health devuelve el estado del servicio", async () => {
    const client = new AutoMLClient(baseUrl);
    await expect(client.health()).resolves.toEqual({ status: "ok", model_loaded: true });
  });

  it("schema devuelve las 12 variables", async () => {
    const schema = await new AutoMLClient(baseUrl).schema();
    expect(schema.required_features).toEqual(FEATURES);
    expect(schema.feature_count).toBe(12);
  });

  it("predict consulta /schema y envía las 12 variables a /predict", async () => {
    const data = validData();
    const result = await new AutoMLClient(baseUrl).predict(data);

    expect(result).toEqual({ prediction: 0.42 });
    expect(recorded.map((r) => `${r.method} ${r.url}`)).toEqual([
      "GET /schema",
      "POST /predict",
    ]);
    const post = recorded[1];
    expect(post.contentType).toBe("application/json");
    expect(JSON.parse(post.body)).toEqual({ data });
  });

  it("quita las barras finales de la URL base", async () => {
    const client = new AutoMLClient(`${baseUrl}///`);
    await client.health();
    expect(recorded[0].url).toBe("/health");
  });
});

describe("AutoMLClient: error HTTP", () => {
  it("un 500 en /predict se informa con el código y el cuerpo", async () => {
    routes["POST /predict"] = (_req, res) => json(res, 500, { detail: "modelo no cargado" });
    await expect(new AutoMLClient(baseUrl).predict(validData())).rejects.toThrow(
      /AutoML HTTP 500: .*modelo no cargado/,
    );
  });

  it("un 422 en /predict se informa con el código", async () => {
    routes["POST /predict"] = (_req, res) => json(res, 422, { detail: "entrada inválida" });
    await expect(new AutoMLClient(baseUrl).predict(validData())).rejects.toThrow(
      /AutoML HTTP 422/,
    );
  });

  it("si /schema falla, no se llama a /predict", async () => {
    routes["GET /schema"] = (_req, res) => json(res, 503, { detail: "no disponible" });
    await expect(new AutoMLClient(baseUrl).predict(validData())).rejects.toThrow(
      /AutoML HTTP 503/,
    );
    expect(recorded.some((r) => r.url === "/predict")).toBe(false);
  });

  it("un cuerpo de error muy largo se recorta en el mensaje", async () => {
    routes["GET /health"] = (_req, res) => {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("x".repeat(5000));
    };
    const err = await new AutoMLClient(baseUrl).health().catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/^AutoML HTTP 500: /);
    expect((err as Error).message.length).toBeLessThan(700);
  });

  it("servicio caído: error claro de conexión", async () => {
    // Cerramos el servidor simulado para que el puerto no responda.
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    server = createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const deadUrl = baseUrl;
    await expect(new AutoMLClient(deadUrl, 2000).health()).rejects.toThrow(
      /AutoML no disponible/,
    );
  });
});

describe("AutoMLClient: timeout", () => {
  it("si el servicio no responde a tiempo, falla con un error de timeout", async () => {
    routes["GET /health"] = () => {
      /* nunca responde */
    };
    const started = Date.now();
    await expect(new AutoMLClient(baseUrl, 150).health()).rejects.toThrow(
      /AutoML timeout.*150 ms/,
    );
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("si /predict se cuelga, también falla por timeout", async () => {
    routes["POST /predict"] = () => {
      /* nunca responde */
    };
    await expect(new AutoMLClient(baseUrl, 150).predict(validData())).rejects.toThrow(
      /AutoML timeout/,
    );
  });
});

describe("AutoMLClient: respuesta mal formada", () => {
  it("un cuerpo que no es JSON se informa como respuesta mal formada", async () => {
    routes["POST /predict"] = (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html>no soy json</html>");
    };
    await expect(new AutoMLClient(baseUrl).predict(validData())).rejects.toThrow(
      /AutoML respuesta mal formada.*\/predict/,
    );
  });

  it("un cuerpo vacío se informa como respuesta mal formada", async () => {
    routes["GET /health"] = (_req, res) => {
      res.writeHead(200);
      res.end();
    };
    await expect(new AutoMLClient(baseUrl).health()).rejects.toThrow(
      /AutoML respuesta mal formada/,
    );
  });

  it("un /schema sin required_features se rechaza y no se llama a /predict", async () => {
    routes["GET /schema"] = (_req, res) => json(res, 200, { feature_count: 12 });
    await expect(new AutoMLClient(baseUrl).predict(validData())).rejects.toThrow(
      /AutoML esquema mal formado/,
    );
    expect(recorded.some((r) => r.url === "/predict")).toBe(false);
  });

  it("un /schema con nombres que no son texto se rechaza", async () => {
    routes["GET /schema"] = (_req, res) =>
      json(res, 200, { required_features: [1, 2, 3], feature_count: 3 });
    await expect(new AutoMLClient(baseUrl).predict(validData())).rejects.toThrow(
      /AutoML esquema mal formado/,
    );
  });

  it("un /schema cuyo feature_count no coincide con la lista se rechaza", async () => {
    routes["GET /schema"] = (_req, res) =>
      json(res, 200, { required_features: FEATURES, feature_count: 11 });
    await expect(new AutoMLClient(baseUrl).predict(validData())).rejects.toThrow(
      /AutoML esquema mal formado/,
    );
  });
});

describe("AutoMLClient: validación de entradas", () => {
  async function expectRejectedBeforePredict(data: unknown, pattern: RegExp): Promise<void> {
    await expect(
      new AutoMLClient(baseUrl).predict(data as Record<string, number>),
    ).rejects.toThrow(pattern);
    expect(recorded.some((r) => r.url === "/predict")).toBe(false);
  }

  it("falta una variable", async () => {
    const data = validData();
    delete data.feature_11;
    await expectRejectedBeforePredict(data, /Faltan: feature_11\./);
  });

  it("sobra una variable", async () => {
    await expectRejectedBeforePredict({ ...validData(), feature_12: 1 }, /Extras: feature_12/);
  });

  it("un valor no numérico", async () => {
    await expectRejectedBeforePredict(
      { ...validData(), feature_3: "7" },
      /Valor numérico inválido: feature_3/,
    );
  });

  it("NaN", async () => {
    await expectRejectedBeforePredict(
      { ...validData(), feature_0: Number.NaN },
      /Valor numérico inválido: feature_0/,
    );
  });

  it("Infinity", async () => {
    await expectRejectedBeforePredict(
      { ...validData(), feature_5: Number.POSITIVE_INFINITY },
      /Valor numérico inválido: feature_5/,
    );
  });

  it("null en un valor", async () => {
    await expectRejectedBeforePredict(
      { ...validData(), feature_2: null },
      /Valor numérico inválido: feature_2/,
    );
  });

  it("data null se rechaza con un error claro", async () => {
    await expectRejectedBeforePredict(null, /AutoML requiere un objeto data/);
  });

  it("data como arreglo se rechaza con un error claro", async () => {
    await expectRejectedBeforePredict([1, 2, 3], /AutoML requiere un objeto data/);
  });

  it("una variable heredada del prototipo no cuenta como presente", async () => {
    routes["GET /schema"] = (_req, res) =>
      json(res, 200, { required_features: ["toString"], feature_count: 1 });
    await expectRejectedBeforePredict({}, /Faltan: toString\./);
  });

  it("cero y negativos son válidos", async () => {
    const data = Object.fromEntries(FEATURES.map((name, i) => [name, i % 2 ? -i : 0]));
    await expect(new AutoMLClient(baseUrl).predict(data)).resolves.toEqual({ prediction: 0.42 });
  });
});
