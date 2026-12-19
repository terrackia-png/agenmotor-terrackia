/**
 * E3.5: zero spend (AGENTS.md rule 1). The provider registry refuses, at startup, any paid provider:
 * a provider entry that is enabled and is a known paid API, points at a known paid host, or has a
 * non-zero token cost, and the paid API keys stored in the runtime config (agenmotor.json, or the legacy automaton.json).
 * After the brain profile is configured, the only providers that may be enabled are TERRY's brain
 * (local, its local fallbacks, or the brain-kaggle test provider), all at cost 0.
 * Paid API keys found only in the process environment are not configuration: they are ignored and
 * reported with a warning (the runtime never reads them).
 */
import type { ProviderConfig } from "./provider-registry.js";

/** Known paid inference APIs, by provider id. */
export const PAID_PROVIDER_IDS = [
  "openai", "anthropic", "openrouter", "groq", "together", "mistral", "cohere", "google", "gemini",
  "vertex", "azure", "azure-openai", "bedrock", "deepseek", "xai", "fireworks", "perplexity", "deepinfra",
  "replicate", "huggingface", "cerebras", "sambanova", "novita", "conway",
] as const;

/** Known paid inference hosts (exact host or any subdomain). */
export const PAID_PROVIDER_HOSTS = [
  "api.openai.com", "openai.azure.com", "api.anthropic.com", "openrouter.ai", "api.groq.com",
  "api.together.xyz", "api.mistral.ai", "api.cohere.ai", "api.cohere.com", "generativelanguage.googleapis.com",
  "aiplatform.googleapis.com", "bedrock-runtime.amazonaws.com", "api.deepseek.com", "api.x.ai",
  "api.fireworks.ai", "api.perplexity.ai", "api.deepinfra.com", "api.replicate.com",
  "api-inference.huggingface.co", "api.cerebras.ai", "api.sambanova.ai", "api.novita.ai", "conway.tech",
] as const;

/** Environment variables of paid APIs. Never read by the runtime; reported only. */
export const PAID_API_KEY_ENV_VARS = [
  "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "GROQ_API_KEY", "TOGETHER_API_KEY",
  "MISTRAL_API_KEY", "COHERE_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY", "DEEPSEEK_API_KEY", "XAI_API_KEY",
  "FIREWORKS_API_KEY", "PERPLEXITY_API_KEY", "DEEPINFRA_API_KEY", "REPLICATE_API_TOKEN", "HF_TOKEN",
] as const;

/** Provider ids allowed after the brain profile is configured (all must cost 0). */
const BRAIN_PROVIDER_ID = /^(local|local-fallback-\d+|kaggle)$/;

export class PaidProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaidProviderError";
  }
}

function hostOf(baseUrl: string): string | null {
  try {
    return new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isPaidHost(host: string | null): boolean {
  return host !== null && PAID_PROVIDER_HOSTS.some((paid) => host === paid || host.endsWith(`.${paid}`));
}

/** Why a provider is paid, or null when it is not. */
export function paidProviderReason(provider: Pick<ProviderConfig, "id" | "baseUrl" | "models">): string | null {
  const id = provider.id.toLowerCase();
  if ((PAID_PROVIDER_IDS as readonly string[]).includes(id)) return `'${provider.id}' is a paid API`;
  const host = hostOf(provider.baseUrl);
  if (isPaidHost(host)) return `'${provider.id}' points at ${host}, a paid API`;
  if (provider.models.some((m) => m.costPerInputToken > 0 || m.costPerOutputToken > 0)) {
    return `'${provider.id}' has a non-zero token cost`;
  }
  return null;
}

/** Paid API keys stored in the runtime config file (agenmotor.json or the legacy automaton.json). Values are never returned. */
export function paidConfigKeys(config: { openaiApiKey?: string; anthropicApiKey?: string } | null | undefined): string[] {
  if (!config) return [];
  const found: string[] = [];
  if (config.openaiApiKey?.trim()) found.push("openaiApiKey");
  if (config.anthropicApiKey?.trim()) found.push("anthropicApiKey");
  return found;
}

/**
 * Startup check on what is configured (inference-providers.json and agenmotor.json or automaton.json), before the
 * brain profile disables everything else. Throws PaidProviderError listing every violation.
 */
export function assertNoPaidProvidersConfigured(
  providers: Array<Pick<ProviderConfig, "id" | "baseUrl" | "models" | "enabled">>,
  config?: { openaiApiKey?: string; anthropicApiKey?: string } | null,
  configFiles: { providers: string; runtime: string } = { providers: "inference-providers.json", runtime: "agenmotor.json" },
): void {
  const violations = providers
    .filter((provider) => provider.enabled)
    .map((provider) => paidProviderReason(provider))
    .filter((reason): reason is string => reason !== null)
    .map((reason) => `${configFiles.providers}: provider ${reason} and is enabled`);
  for (const key of paidConfigKeys(config)) {
    violations.push(`${configFiles.runtime}: '${key}' is set (paid API key)`);
  }
  if (violations.length > 0) {
    throw new PaidProviderError(
      `Zero spend: paid providers are refused (AGENTS.md rule 1). ${violations.join("; ")}. `
      + "Disable or remove them; TERRY's brain is the local Qwen (brain-local) or the brain-kaggle test profile.",
    );
  }
}

/** After configureBrain(): only TERRY's brain providers may be enabled, all at cost 0. */
export function assertZeroSpendRegistry(providers: Array<Pick<ProviderConfig, "id" | "baseUrl" | "models" | "enabled">>): void {
  const bad = providers
    .filter((provider) => provider.enabled)
    .filter((provider) => !BRAIN_PROVIDER_ID.test(provider.id) || paidProviderReason(provider) !== null)
    .map((provider) => provider.id);
  if (bad.length > 0) {
    throw new PaidProviderError(`Zero spend: only TERRY's brain may be enabled at cost 0; found: ${bad.join(", ")}.`);
  }
}

/** Names (never values) of paid API keys present in the environment. */
export function paidApiKeysInEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return PAID_API_KEY_ENV_VARS.filter((name) => (env[name] ?? "").trim() !== "");
}
