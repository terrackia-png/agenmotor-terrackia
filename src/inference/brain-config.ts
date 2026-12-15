/**
 * E3.1: TERRY's brain is configured by role, with no default model.
 *
 *   TERRY_BRAIN_BASE_URL  loopback OpenAI-compatible base URL (default http://127.0.0.1:8080/v1,
 *                         the brain-local profile: llama.cpp on this PC, CPU only)
 *   TERRY_BRAIN_MODEL     required; must match an id served by GET <base>/models
 *
 * The previous names QWEN_BASE_URL / QWEN_MODEL are still read, with a one-time deprecation
 * warning, so existing setups keep working. There is NO built-in model id: without
 * TERRY_BRAIN_MODEL (or the deprecated QWEN_MODEL) the runtime refuses to start and says why.
 * Qwen3-Coder is never accepted as TERRY's brain (AGENTS.md).
 * Remote brains (brain-kaggle) are not part of E3.1: only loopback URLs are accepted.
 */
import { warnDeprecatedName } from "../runtime/legacy-names.js";

export const DEFAULT_BRAIN_BASE_URL = "http://127.0.0.1:8080/v1";
/** The API key (if llama-server runs with --api-key) keeps its existing variable. */
export const BRAIN_API_KEY_ENV_VAR = "QWEN_API_KEY";

export interface BrainConfig {
  baseUrl: string;
  model: string;
  apiKeyEnvVar: string;
}

export class BrainConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrainConfigError";
  }
}

function pick(env: NodeJS.ProcessEnv, name: string, legacy: string): string | undefined {
  const value = env[name]?.trim();
  if (value) return value;
  const old = env[legacy]?.trim();
  if (old) {
    warnDeprecatedName(legacy, name);
    return old;
  }
  return undefined;
}

function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1";
}

/** Validate a loopback base URL and normalise it to "<origin>/v1". */
export function normalizeBrainBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BrainConfigError(`TERRY_BRAIN_BASE_URL is not a valid URL: '${raw}'.`);
  }
  const basePath = url.pathname.replace(/\/+$/, "");
  if (!isLoopbackHostname(url.hostname) || !["http:", "https:"].includes(url.protocol)
    || url.username || url.password || url.search || url.hash
    || (basePath !== "" && basePath !== "/v1")) {
    throw new BrainConfigError(
      "TERRY_BRAIN_BASE_URL must use HTTP(S) on localhost, 127.0.0.1, or ::1 with no credentials, query, or custom path "
      + "(brain-local profile; remote brains are not enabled).",
    );
  }
  url.pathname = "/v1";
  return url.toString().replace(/\/$/, "");
}

export function isCoderModelId(model: string): boolean {
  return /coder/i.test(model);
}

/**
 * TERRY's chosen brain is the Qwen3-30B-A3B family (the exact variant is decided by test E-8).
 * Other models (e.g. a small test bench) are allowed but produce a warning, never an error.
 * Pass the GGUF path from checkBrainModel when known: with `--alias terry-brain` the id alone
 * does not tell the family.
 */
export function brainFamilyWarning(model: string): string | null {
  if (/30b[-_.]?a3b/i.test(model)) return null;
  return `TERRY brain model '${model}' does not look like a Qwen3-30B-A3B model (TERRY's chosen brain family). `
    + "Continuing; use it only as a test bench.";
}

/** Resolve the brain configuration or throw a BrainConfigError explaining what is missing. */
export function resolveBrainConfig(env: NodeJS.ProcessEnv = process.env): BrainConfig {
  const baseUrl = normalizeBrainBaseUrl(pick(env, "TERRY_BRAIN_BASE_URL", "QWEN_BASE_URL") ?? DEFAULT_BRAIN_BASE_URL);
  const model = pick(env, "TERRY_BRAIN_MODEL", "QWEN_MODEL");
  if (!model) {
    throw new BrainConfigError(
      "TERRY_BRAIN_MODEL is not set. There is no default brain model: set it to the exact model id "
      + `that the local server lists at ${baseUrl}/models (for llama-server, the -m path or its --alias).`,
    );
  }
  if (isCoderModelId(model)) {
    throw new BrainConfigError(
      `TERRY_BRAIN_MODEL='${model}' is a Qwen3-Coder model. Qwen3-Coder is not TERRY's brain; `
      + "use a Qwen3-30B-A3B (general family) model.",
    );
  }
  return { baseUrl, model, apiKeyEnvVar: BRAIN_API_KEY_ENV_VAR };
}

export type BrainModelCheck =
  /** modelPath: the GGUF file behind the id (llama-server GET /props), when the server reports it. */
  | { status: "ok"; available: string[]; modelPath?: string }
  | { status: "mismatch"; available: string[] }
  | { status: "unreachable"; reason: string };

/**
 * Ask the brain server which model ids it serves. A mismatch is a configuration error;
 * an unreachable server is not (the runtime may start before llama-server).
 */
export async function checkBrainModel(
  config: BrainConfig,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<BrainModelCheck> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const key = (opts.env ?? process.env)[config.apiKeyEnvVar]?.trim();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 5000);
  try {
    const response = await fetchImpl(`${config.baseUrl}/models`, {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      signal: controller.signal,
    });
    if (!response.ok) return { status: "unreachable", reason: `HTTP ${response.status}` };
    const body = (await response.json()) as { data?: Array<{ id?: unknown }> };
    const available = (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string");
    if (!available.includes(config.model)) return { status: "mismatch", available };
    // llama-server reports the real file behind an --alias at <origin>/props; optional.
    let modelPath: string | undefined;
    try {
      const props = await fetchImpl(`${config.baseUrl.replace(/\/v1$/, "")}/props`, {
        headers: key ? { Authorization: `Bearer ${key}` } : {},
        signal: controller.signal,
      });
      if (props.ok) {
        const value = ((await props.json()) as { model_path?: unknown }).model_path;
        if (typeof value === "string" && value) modelPath = value;
      }
    } catch { /* /props is optional */ }
    return modelPath ? { status: "ok", available, modelPath } : { status: "ok", available };
  } catch (error) {
    return { status: "unreachable", reason: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}
