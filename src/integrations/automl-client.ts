
export type AutoMLFeatures = Record<string, number>;

export interface AutoMLSchema {
  required_features: string[];
  feature_count: number;
}

export interface AutoMLHealth {
  status: string;
  model_loaded: boolean;
}

/** Largo máximo del cuerpo de error que se copia en el mensaje. */
const MAX_ERROR_BODY = 500;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertSchema(value: unknown): asserts value is AutoMLSchema {
  if (
    !isPlainObject(value) ||
    !Array.isArray(value.required_features) ||
    !value.required_features.every((name) => typeof name === "string") ||
    (value.feature_count !== undefined &&
      value.feature_count !== value.required_features.length)
  ) {
    throw new Error(
      "AutoML esquema mal formado: /schema debe devolver required_features " +
        "(lista de nombres) y un feature_count que coincida con esa lista."
    );
  }
}

export class AutoMLClient {
  private readonly baseUrl: string;

  constructor(
    baseUrl = process.env.AUTOML_API_URL || "http://127.0.0.1:8765",
    private readonly timeoutMs = 10000
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  private async request<T>(
    path: string,
    init: RequestInit = {}
  ): Promise<T> {
    let response: Response;
    let body: string;
    try {
      response = await fetch(this.baseUrl + path, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs)
      });
      body = await response.text();
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      if (name === "TimeoutError" || name === "AbortError") {
        throw new Error(
          `AutoML timeout: ${path} sin respuesta en ${this.timeoutMs} ms`
        );
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`AutoML no disponible en ${path}: ${message}`);
    }

    if (!response.ok) {
      const shown = body.length > MAX_ERROR_BODY
        ? `${body.slice(0, MAX_ERROR_BODY)}... (recortado)`
        : body;
      throw new Error(`AutoML HTTP ${response.status}: ${shown}`);
    }

    try {
      return JSON.parse(body) as T;
    } catch {
      throw new Error(
        `AutoML respuesta mal formada en ${path}: no es JSON válido`
      );
    }
  }

  health(): Promise<AutoMLHealth> {
    return this.request<AutoMLHealth>("/health");
  }

  schema(): Promise<AutoMLSchema> {
    return this.request<AutoMLSchema>("/schema");
  }

  async predict(data: AutoMLFeatures): Promise<unknown> {
    if (!isPlainObject(data)) {
      throw new Error("AutoML requiere un objeto data válido.");
    }

    const schema: unknown = await this.schema();
    assertSchema(schema);
    const required = schema.required_features;

    const missing = required.filter(key => !Object.hasOwn(data, key));
    const extra = Object.keys(data).filter(key => !required.includes(key));

    if (missing.length || extra.length) {
      throw new Error(
        `Variables incorrectas. Faltan: ${missing.join(", ")}. ` +
        `Extras: ${extra.join(", ")}`
      );
    }

    for (const [key, value] of Object.entries(data)) {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Error(`Valor numérico inválido: ${key}`);
      }
    }

    return this.request("/predict", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data })
    });
  }
}
