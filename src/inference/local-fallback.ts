/**
 * Inference port for local-only mode: ordered fallback across LOCAL OpenAI-compatible servers and an
 * active health probe. Built on ProviderRegistry + UnifiedInferenceClient (which already walks the
 * candidates in order with retries and a circuit breaker); this module only adds validated loopback
 * fallbacks and a /v1/models probe. No cloud provider can be added through here and nothing costs money.
 *
 *   LOCAL_LLM_FALLBACKS="http://127.0.0.1:8081/v1|model-b,http://127.0.0.1:8082/v1|model-c"
 */
import type { ProviderRegistry } from "./provider-registry.js";

export interface LocalFallback { baseUrl: string; model: string }

const MAX_FALLBACKS = 3;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/** Validate one loopback OpenAI-compatible base URL and normalise it to ".../v1". */
function normaliseLoopbackV1(raw: string): string {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error(`LOCAL_LLM_FALLBACKS: invalid URL '${raw}'`); }
  const path = url.pathname.replace(/\/+$/, "");
  if (!["http:", "https:"].includes(url.protocol) || !isLoopbackHost(url.hostname)
    || url.username || url.password || url.search || url.hash || (path !== "" && path !== "/v1")) {
    throw new Error(`LOCAL_LLM_FALLBACKS: '${raw}' must be http(s) on 127.0.0.1, localhost or ::1, with no credentials, query or custom path`);
  }
  url.pathname = "/v1";
  return url.toString().replace(/\/$/, "");
}

export function parseLocalFallbacks(env: NodeJS.ProcessEnv = process.env): LocalFallback[] {
  const raw = (env.LOCAL_LLM_FALLBACKS ?? "").trim();
  if (!raw) return [];
  const entries = raw.split(",").map((part) => part.trim()).filter(Boolean);
  if (entries.length > MAX_FALLBACKS) throw new Error(`LOCAL_LLM_FALLBACKS: at most ${MAX_FALLBACKS} fallback servers`);
  return entries.map((entry) => {
    const [url, model] = entry.split("|").map((part) => part?.trim());
    if (!url || !model) throw new Error(`LOCAL_LLM_FALLBACKS: '${entry}' must be <loopback-url>|<model-id>`);
    return { baseUrl: normaliseLoopbackV1(url), model };
  });
}

/** Register the fallbacks (in order) after the primary local provider. Requires local-only mode. */
export function registerLocalFallbacks(registry: ProviderRegistry, fallbacks: LocalFallback[]): string[] {
  if (!registry.isLocalOnly()) throw new Error("local fallbacks require local-only mode (configureQwenLocalOnly first)");
  return fallbacks.map((fallback, index) => {
    const id = `local-fallback-${index + 1}`;
    registry.addLocalFallbackProvider(id, normaliseLoopbackV1(fallback.baseUrl), fallback.model);
    return id;
  });
}

export interface ProviderHealth { id: string; baseUrl: string; ok: boolean; ms: number; error?: string }

/**
 * Probe every configured LOOPBACK provider with GET /v1/models. Unreachable servers, or servers that
 * do not serve the configured model, are disabled for `disableMs`; healthy ones are re-enabled.
 * Non-loopback providers are never contacted.
 */
export async function checkLocalProviderHealth(
  registry: ProviderRegistry,
  opts: { timeoutMs?: number; disableMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<ProviderHealth[]> {
  const timeoutMs = opts.timeoutMs ?? 3_000;
  const disableMs = opts.disableMs ?? 30_000;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const report: ProviderHealth[] = [];
  for (const provider of registry.listConfiguredProviders()) {
    let host = "";
    try { host = new URL(provider.baseUrl).hostname; } catch { /* invalid => skipped */ }
    if (!isLoopbackHost(host)) continue;
    const started = Date.now();
    let error: string | undefined;
    try {
      const response = await fetchImpl(`${provider.baseUrl.replace(/\/+$/, "")}/models`, { signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) error = `HTTP ${response.status}`;
      else {
        const body = await response.json() as { data?: Array<{ id?: string }>; models?: Array<{ model?: string; name?: string }> };
        const ids = [...(body.data ?? []).map((m) => m.id), ...(body.models ?? []).flatMap((m) => [m.model, m.name])].filter(Boolean);
        if (provider.modelId && !ids.includes(provider.modelId)) error = `model '${provider.modelId}' not served`;
      }
    } catch (e) {
      error = e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e);
    }
    const ok = error === undefined;
    if (ok) registry.enableProvider(provider.id);
    else registry.disableProvider(provider.id, `health: ${error}`, disableMs);
    report.push({ id: provider.id, baseUrl: provider.baseUrl, ok, ms: Date.now() - started, ...(error ? { error } : {}) });
  }
  return report;
}
