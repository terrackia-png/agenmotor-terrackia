
export type AutoMLFeatures = Record<string, number>;

export interface AutoMLSchema {
  required_features: string[];
  feature_count: number;
}

export interface AutoMLHealth {
  status: string;
  model_loaded: boolean;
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
    const response = await fetch(this.baseUrl + path, {
      ...init,
      signal: AbortSignal.timeout(this.timeoutMs)
    });

    const body = await response.text();

    if (!response.ok) {
      throw new Error(`AutoML HTTP ${response.status}: ${body}`);
    }

    return JSON.parse(body) as T;
  }

  health(): Promise<AutoMLHealth> {
    return this.request<AutoMLHealth>("/health");
  }

  schema(): Promise<AutoMLSchema> {
    return this.request<AutoMLSchema>("/schema");
  }

  async predict(data: AutoMLFeatures): Promise<unknown> {
    const schema = await this.schema();
    const required = schema.required_features;

    const missing = required.filter(key => !(key in data));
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
