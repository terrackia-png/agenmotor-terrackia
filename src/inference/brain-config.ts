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
 *
 * E3.4: TERRY_BRAIN_PROFILE selects the brain profile (AGENTS.md "Brain profiles"):
 *   local   (default) brain-local, loopback only, as above.
 *   kaggle  brain-kaggle, tests and evaluation ONLY. Requires TERRY_BRAIN_REMOTE_URL (public HTTPS)
 *           and TERRY_BRAIN_REMOTE_API_KEY, both loaded from the environment at start and never
 *           versioned. There is no local fallback in this profile. Off unless explicitly selected.
 */
import { warnDeprecatedName } from "../runtime/legacy-names.js";

export const DEFAULT_BRAIN_BASE_URL = "http://127.0.0.1:8080/v1";
/** The API key (if llama-server runs with --api-key) keeps its existing variable. */
export const BRAIN_API_KEY_ENV_VAR = "QWEN_API_KEY";
/** brain-kaggle: the remote endpoint and its key. Never stored in the repo or in config files. */
export const BRAIN_REMOTE_URL_ENV_VAR = "TERRY_BRAIN_REMOTE_URL";
export const BRAIN_REMOTE_API_KEY_ENV_VAR = "TERRY_BRAIN_REMOTE_API_KEY";

export type BrainProfile = "local" | "kaggle";

/**
 * E3 task 6 (TERRACKIA_LOCAL_ONLY): the CLOSED list of HTTPS hosts that remote brain inference may
 * reach. It lives in code on purpose: no environment variable or config file can extend it; changing
 * it takes a reviewed commit. Entries are exact hosts ("qwen.example.org") or one-level wildcards
 * ("*.example.org", any subdomain). EMPTY until the human decides which host the Kaggle test session
 * uses (hub pendientes.md, 15/12/2026), so brain-kaggle cannot start yet.
 */
export const REMOTE_BRAIN_ALLOWED_HOSTS: readonly string[] = Object.freeze([]);

export function isAllowedRemoteBrainHost(host: string, allowed: readonly string[] = REMOTE_BRAIN_ALLOWED_HOSTS): boolean {
  const h = host.toLowerCase();
  return allowed.some((entry) => {
    const e = entry.toLowerCase();
    if (e.startsWith("*.")) {
      const suffix = e.slice(1); // ".example.org"
      return h.endsWith(suffix) && h.length > suffix.length && !h.slice(0, -suffix.length).includes(".");
    }
    return h === e;
  });
}

export interface BrainConfig {
  profile: BrainProfile;
  baseUrl: string;
  model: string;
  apiKeyEnvVar: string;
}

/** Display name of a profile, as used in AGENTS.md and in the startup log. */
export function brainProfileLabel(profile: BrainProfile): string {
  return profile === "kaggle" ? "brain-kaggle" : "brain-local";
}

/** Where the brain is, for logs and errors. The brain-kaggle URL is never printed. */
export function describeBrainEndpoint(config: Pick<BrainConfig, "profile" | "baseUrl">): string {
  return config.profile === "kaggle" ? "the brain-kaggle endpoint (TERRY_BRAIN_REMOTE_URL)" : config.baseUrl;
}

export function resolveBrainProfile(env: NodeJS.ProcessEnv = process.env): BrainProfile {
  const raw = env.TERRY_BRAIN_PROFILE?.trim().toLowerCase();
  if (!raw || raw === "local") return "local";
  if (raw === "kaggle") return "kaggle";
  throw new BrainConfigError(`TERRY_BRAIN_PROFILE must be 'local' (default) or 'kaggle', not '${env.TERRY_BRAIN_PROFILE}'.`);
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

/**
 * brain-kaggle: validate a public HTTPS base URL and normalise it to "<origin><path>/v1".
 * Rejects plain HTTP, IP literals, single-label hosts, loopback and .local names, credentials,
 * query, fragment and any port other than 443. The URL itself is never echoed in the error.
 * E3.4 only checks "public HTTPS"; the closed list of allowed destinations is a later task.
 */
export function normalizeRemoteBrainBaseUrl(raw: string): string {
  const invalid = () => new BrainConfigError(
    `${BRAIN_REMOTE_URL_ENV_VAR} must be a public HTTPS hostname without credentials, query, fragment, `
    + "or a port other than 443 (brain-kaggle profile; local addresses are not allowed here).",
  );
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalid();
  }
  const host = url.hostname.toLowerCase();
  const isIpLiteral = /^[0-9.]+$/.test(host) || host.includes(":") || host.startsWith("[");
  if (
    url.protocol !== "https:"
    || isIpLiteral
    || !host.includes(".")
    || host === "localhost" || host.endsWith(".localhost")
    || host.endsWith(".local")
    || url.username !== "" || url.password !== ""
    || url.search !== "" || url.hash !== ""
    || (url.port !== "" && url.port !== "443")
  ) {
    throw invalid();
  }
  const path = url.pathname.replace(/\/+$/, "").replace(/\/v1$/i, "");
  return `${url.protocol}//${host}${path}/v1`;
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
export interface BrainConfigOptions {
  /** Tests only: replaces the closed list REMOTE_BRAIN_ALLOWED_HOSTS. Never read from env or config. */
  allowedRemoteHosts?: readonly string[];
}

export function resolveBrainConfig(env: NodeJS.ProcessEnv = process.env, opts: BrainConfigOptions = {}): BrainConfig {
  const profile = resolveBrainProfile(env);
  let baseUrl: string;
  let apiKeyEnvVar: string;
  if (profile === "kaggle") {
    const remote = env[BRAIN_REMOTE_URL_ENV_VAR]?.trim();
    if (!remote) {
      throw new BrainConfigError(
        `TERRY_BRAIN_PROFILE=kaggle requires ${BRAIN_REMOTE_URL_ENV_VAR} (the public HTTPS URL of the Kaggle `
        + "test session). brain-kaggle is for tests and evaluation only; leave TERRY_BRAIN_PROFILE unset for brain-local.",
      );
    }
    baseUrl = normalizeRemoteBrainBaseUrl(remote);
    if (!isAllowedRemoteBrainHost(new URL(baseUrl).hostname, opts.allowedRemoteHosts ?? REMOTE_BRAIN_ALLOWED_HOSTS)) {
      throw new BrainConfigError(
        `${BRAIN_REMOTE_URL_ENV_VAR} is not in the closed list of remote brain destinations `
        + "(REMOTE_BRAIN_ALLOWED_HOSTS in src/inference/brain-config.ts; TERRACKIA_LOCAL_ONLY). "
        + "The list is empty until the human approves the Kaggle test host.",
      );
    }
    if (!env[BRAIN_REMOTE_API_KEY_ENV_VAR]?.trim()) {
      throw new BrainConfigError(
        `TERRY_BRAIN_PROFILE=kaggle requires ${BRAIN_REMOTE_API_KEY_ENV_VAR}; refusing unauthenticated remote inference.`,
      );
    }
    apiKeyEnvVar = BRAIN_REMOTE_API_KEY_ENV_VAR;
  } else {
    baseUrl = normalizeBrainBaseUrl(pick(env, "TERRY_BRAIN_BASE_URL", "QWEN_BASE_URL") ?? DEFAULT_BRAIN_BASE_URL);
    apiKeyEnvVar = BRAIN_API_KEY_ENV_VAR;
  }
  const model = pick(env, "TERRY_BRAIN_MODEL", "QWEN_MODEL");
  if (!model) {
    throw new BrainConfigError(
      "TERRY_BRAIN_MODEL is not set. There is no default brain model: set it to the exact model id "
      + `that the brain server lists at ${profile === "kaggle" ? "<remote>/v1" : baseUrl}/models `
      + "(for llama-server, the -m path or its --alias).",
    );
  }
  if (isCoderModelId(model)) {
    throw new BrainConfigError(
      `TERRY_BRAIN_MODEL='${model}' is a Qwen3-Coder model. Qwen3-Coder is not TERRY's brain; `
      + "use a Qwen3-30B-A3B (general family) model.",
    );
  }
  return { profile, baseUrl, model, apiKeyEnvVar };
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
