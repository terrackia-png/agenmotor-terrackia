
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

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

/** Tamaño máximo de una respuesta: se corta la lectura al superarlo. */
export const AUTOML_MAX_RESPONSE_BYTES = 64 * 1024;

/** Puerto del servicio AutoML local (AUTOML_API_PORT). */
export const AUTOML_DEFAULT_PORT = 8765;

export type AutoMLLookup = (
  hostname: string,
  options: { all: true }
) => Promise<Array<{ address: string; family: number }>>;

export interface AutoMLClientOptions {
  /**
   * Exige que el destino sea el servicio AutoML local (modo TERRACKIA_LOCAL_ONLY):
   * http, sin credenciales, puerto = `port` y TODAS las IP resueltas de loopback.
   * El pedido se envía a la IP validada (no se vuelve a resolver el nombre).
   */
  requireLocal?: boolean;
  /** Puerto exigido con requireLocal (por defecto AUTOML_API_PORT o 8765). */
  port?: number;
  /** Resolución DNS (inyectable en pruebas); por defecto dns.lookup con all: true. */
  lookup?: AutoMLLookup;
  /** Se llama con el motivo cuando requireLocal rechaza el destino (auditoría). */
  onDestinationDenied?: (reason: string) => void;
}

export function resolveAutoMLPort(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.AUTOML_API_PORT?.trim();
  if (!raw) return AUTOML_DEFAULT_PORT;
  const port = Number(raw);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : NaN;
}

/** 127.0.0.0/8 (todo el bloque es loopback, RFC 1122) o ::1. */
function isLoopbackAddress(address: string): boolean {
  if (isIP(address) === 4) return address.split(".")[0] === "127";
  if (isIP(address) === 6) return address === "::1" || address === "0:0:0:0:0:0:0:1";
  return false;
}

/**
 * Valida el destino local y devuelve la base con la IP ya validada
 * (p. ej. http://127.0.0.1:8765/prefijo). Lanza un error si no es local.
 */
export async function resolveLocalAutoMLBase(
  baseUrl: string,
  port: number,
  lookup: AutoMLLookup = dnsLookup as unknown as AutoMLLookup
): Promise<string> {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error("URL de AutoML inválida");
  }
  if (url.protocol !== "http:") throw new Error(`esquema ${url.protocol} no permitido (solo http)`);
  if (url.username || url.password) throw new Error("la URL no puede llevar credenciales");
  if (!Number.isInteger(port)) throw new Error("AUTOML_API_PORT inválido");
  // URL normaliza el puerto por defecto (80) a "".
  const urlPort = url.port === "" ? 80 : Number(url.port);
  if (urlPort !== port) throw new Error(`puerto ${urlPort} distinto del permitido ${port}`);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new Error(`no se pudo resolver ${host}`);
  }
  if (!addresses.length) throw new Error(`${host} no resolvió a ninguna IP`);
  const outside = addresses.filter(a => !isLoopbackAddress(a.address));
  if (outside.length) {
    throw new Error(`${host} resuelve a IP no locales: ${outside.map(a => a.address).join(", ")}`);
  }
  // Se prefiere IPv4 (el servicio escucha en 127.0.0.1); el pedido va a esta IP, sin re-resolver.
  const ip = (addresses.find(a => isIP(a.address) === 4) ?? addresses[0]).address;
  const shownIp = isIP(ip) === 6 ? `[${ip}]` : ip;
  return `http://${shownIp}:${port}${url.pathname}`.replace(/\/+$/, "");
}

/** Lee el cuerpo y corta la lectura si supera el límite. */
async function readLimited(response: Response, path: string): Promise<string> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > AUTOML_MAX_RESPONSE_BYTES) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`AutoML respuesta demasiado grande en ${path}: más de ${AUTOML_MAX_RESPONSE_BYTES} bytes`);
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > AUTOML_MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`AutoML respuesta demasiado grande en ${path}: más de ${AUTOML_MAX_RESPONSE_BYTES} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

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
    private readonly timeoutMs = 10000,
    private readonly options: AutoMLClientOptions = {}
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  /** Base a la que se conecta: con requireLocal, la IP de loopback ya validada. */
  private async target(): Promise<string> {
    if (!this.options.requireLocal) return this.baseUrl;
    try {
      return await resolveLocalAutoMLBase(
        this.baseUrl,
        this.options.port ?? resolveAutoMLPort(),
        this.options.lookup
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.options.onDestinationDenied?.(reason);
      throw new Error(`AutoML destino no permitido en modo local: ${reason}`);
    }
  }

  private async request<T>(
    path: string,
    init: RequestInit = {}
  ): Promise<T> {
    const base = await this.target();
    let response: Response;
    let body: string;
    try {
      response = await fetch(base + path, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeoutMs)
      });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`AutoML redirección rechazada en ${path}: HTTP ${response.status}`);
      }
      body = await readLimited(response, path);
    } catch (err) {
      if (err instanceof Error && /^AutoML (redirección|respuesta demasiado)/.test(err.message)) throw err;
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
