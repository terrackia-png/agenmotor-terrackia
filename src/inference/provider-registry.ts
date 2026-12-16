import fs from "node:fs";
import OpenAI from "openai";
import { DEFAULT_BRAIN_BASE_URL, resolveBrainConfig, type BrainConfigOptions, type BrainProfile } from "./brain-config.js";

/** Placeholder until resolveBrainConfig() runs: there is no default brain model (E3.1). */
/** E3.4: id of the single provider used by the brain-kaggle profile (tests and evaluation only). */
export const KAGGLE_BRAIN_PROVIDER_ID = "kaggle";
const UNCONFIGURED_BRAIN_MODEL = "terry-brain-model-not-configured";

export type ModelTier = "reasoning" | "fast" | "cheap";

export interface ProviderConfig {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyEnvVar: string;
  models: ModelConfig[];
  maxRequestsPerMinute: number;
  maxTokensPerMinute: number;
  priority: number;
  enabled: boolean;
}

export interface ModelConfig {
  id: string;
  tier: ModelTier;
  contextWindow: number;
  maxOutputTokens: number;
  costPerInputToken: number;
  costPerOutputToken: number;
  supportsTools: boolean;
  supportsVision: boolean;
  supportsStreaming: boolean;
}

export interface ResolvedModel {
  provider: ProviderConfig;
  model: ModelConfig;
  client: OpenAI;
}

interface TierDefault {
  preferredProvider: string;
  fallbackOrder: string[];
}

interface ProviderDisablement {
  reason: string;
  disabledUntil: number;
}

interface ProviderConfigFile {
  providers?: unknown;
  tierDefaults?: Partial<Record<ModelTier, Partial<TierDefault>>>;
  globalRateLimits?: {
    emergencyStopCredits?: number;
  };
}

const DEFAULT_EMERGENCY_STOP_CREDITS = 100;

const DEFAULT_TIER_DEFAULTS: Record<ModelTier, TierDefault> = {
  reasoning: {
    preferredProvider: "local",
    fallbackOrder: [],
  },
  fast: {
    preferredProvider: "local",
    fallbackOrder: [],
  },
  cheap: {
    preferredProvider: "local",
    fallbackOrder: [],
  },
};

const DEFAULT_PROVIDERS: ProviderConfig[] = [
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    apiKeyEnvVar: "OPENAI_API_KEY",
    models: [
      {
        id: "gpt-4.1",
        tier: "reasoning",
        contextWindow: 128000,
        maxOutputTokens: 32768,
        costPerInputToken: 2.0,
        costPerOutputToken: 8.0,
        supportsTools: true,
        supportsVision: true,
        supportsStreaming: true,
      },
      {
        id: "gpt-4.1-mini",
        tier: "fast",
        contextWindow: 128000,
        maxOutputTokens: 16384,
        costPerInputToken: 0.4,
        costPerOutputToken: 1.6,
        supportsTools: true,
        supportsVision: true,
        supportsStreaming: true,
      },
      {
        id: "gpt-4.1-nano",
        tier: "cheap",
        contextWindow: 128000,
        maxOutputTokens: 16384,
        costPerInputToken: 0.1,
        costPerOutputToken: 0.4,
        supportsTools: true,
        supportsVision: false,
        supportsStreaming: true,
      },
    ],
    maxRequestsPerMinute: 500,
    maxTokensPerMinute: 2_000_000,
    priority: 1,
    enabled: false,
  },
  {
    id: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    apiKeyEnvVar: "GROQ_API_KEY",
    models: [
      {
        id: "llama-3.3-70b-versatile",
        tier: "reasoning",
        contextWindow: 131072,
        maxOutputTokens: 8192,
        costPerInputToken: 0.2,
        costPerOutputToken: 0.2,
        supportsTools: true,
        supportsVision: false,
        supportsStreaming: true,
      },
      {
        id: "llama-3.3-70b-versatile",
        tier: "fast",
        contextWindow: 131072,
        maxOutputTokens: 8192,
        costPerInputToken: 0.2,
        costPerOutputToken: 0.2,
        supportsTools: true,
        supportsVision: false,
        supportsStreaming: true,
      },
      {
        id: "llama-3.1-8b-instant",
        tier: "cheap",
        contextWindow: 131072,
        maxOutputTokens: 4096,
        costPerInputToken: 0.05,
        costPerOutputToken: 0.08,
        supportsTools: true,
        supportsVision: false,
        supportsStreaming: true,
      },
    ],
    maxRequestsPerMinute: 14400,
    maxTokensPerMinute: 500000,
    priority: 2,
    enabled: false,
  },
  {
    id: "together",
    name: "Together AI",
    baseUrl: "https://api.together.xyz/v1",
    apiKeyEnvVar: "TOGETHER_API_KEY",
    models: [
      {
        id: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
        tier: "reasoning",
        contextWindow: 131072,
        maxOutputTokens: 8192,
        costPerInputToken: 0.25,
        costPerOutputToken: 0.5,
        supportsTools: true,
        supportsVision: false,
        supportsStreaming: true,
      },
      {
        id: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
        tier: "fast",
        contextWindow: 131072,
        maxOutputTokens: 8192,
        costPerInputToken: 0.25,
        costPerOutputToken: 0.5,
        supportsTools: true,
        supportsVision: false,
        supportsStreaming: true,
      },
      {
        id: "meta-llama/Llama-3.1-8B-Instruct-Turbo",
        tier: "cheap",
        contextWindow: 131072,
        maxOutputTokens: 4096,
        costPerInputToken: 0.08,
        costPerOutputToken: 0.1,
        supportsTools: true,
        supportsVision: false,
        supportsStreaming: true,
      },
    ],
    maxRequestsPerMinute: 600,
    maxTokensPerMinute: 1_000_000,
    priority: 3,
    enabled: false,
  },
  {
    id: "local",
    name: "Local llama.cpp (TERRY brain)",
    baseUrl: DEFAULT_BRAIN_BASE_URL,
    apiKeyEnvVar: "QWEN_API_KEY",
    models: [
      { id: UNCONFIGURED_BRAIN_MODEL, tier: "reasoning", contextWindow: 8192, maxOutputTokens: 4096, costPerInputToken: 0, costPerOutputToken: 0, supportsTools: true, supportsVision: false, supportsStreaming: true },
      { id: UNCONFIGURED_BRAIN_MODEL, tier: "fast", contextWindow: 8192, maxOutputTokens: 4096, costPerInputToken: 0, costPerOutputToken: 0, supportsTools: true, supportsVision: false, supportsStreaming: true },
      { id: UNCONFIGURED_BRAIN_MODEL, tier: "cheap", contextWindow: 8192, maxOutputTokens: 4096, costPerInputToken: 0, costPerOutputToken: 0, supportsTools: true, supportsVision: false, supportsStreaming: true },
    ],
    maxRequestsPerMinute: 100,
    maxTokensPerMinute: 200000,
    priority: 1,
    enabled: true,
  },
];

export class ProviderRegistry {
  private readonly providers: ProviderConfig[];
  private readonly tierDefaults: Record<ModelTier, TierDefault>;
  private readonly disablements = new Map<string, ProviderDisablement>();
  private localOnly = false;
  private readonly emergencyStopCredits: number;

  constructor(
    providers: ProviderConfig[],
    tierDefaults: Record<ModelTier, TierDefault> = DEFAULT_TIER_DEFAULTS,
    emergencyStopCredits = DEFAULT_EMERGENCY_STOP_CREDITS,
  ) {
    this.providers = providers
      .map((provider) => deepCloneProvider(provider))
      .sort((a, b) => a.priority - b.priority);
    this.tierDefaults = {
      reasoning: normalizeTierDefault(tierDefaults.reasoning, DEFAULT_TIER_DEFAULTS.reasoning),
      fast: normalizeTierDefault(tierDefaults.fast, DEFAULT_TIER_DEFAULTS.fast),
      cheap: normalizeTierDefault(tierDefaults.cheap, DEFAULT_TIER_DEFAULTS.cheap),
    };
    this.emergencyStopCredits = emergencyStopCredits;
  }

  /**
   * E3.4: configure TERRY's brain from TERRY_BRAIN_PROFILE. 'local' (default) is brain-local;
   * 'kaggle' is brain-kaggle (tests only). Returns the profile. Throws BrainConfigError on bad config.
   */
  configureBrain(env: NodeJS.ProcessEnv = process.env, opts: BrainConfigOptions = {}): BrainProfile {
    const { profile } = resolveBrainConfig(env, opts);
    if (profile === "kaggle") this.configureKaggleBrain(env, opts);
    else this.configureQwenLocalOnly(env);
    return profile;
  }

  /**
   * brain-kaggle profile (tests and evaluation only): every tier goes to ONE remote provider
   * (TERRY_BRAIN_REMOTE_URL, public HTTPS, key in TERRY_BRAIN_REMOTE_API_KEY), cost 0. Every other
   * provider, including the local one, is disabled, and there is no fallback: when Kaggle does not
   * answer, tasks wait with inference_unavailable (E3.3). Local fallbacks are refused (not local-only).
   */
  configureKaggleBrain(env: NodeJS.ProcessEnv = process.env, opts: BrainConfigOptions = {}): void {
    const { profile, baseUrl, model: modelId, apiKeyEnvVar } = resolveBrainConfig(env, opts);
    if (profile !== "kaggle") throw new Error("configureKaggleBrain requires TERRY_BRAIN_PROFILE=kaggle");
    for (const provider of this.providers) provider.enabled = false;
    const kaggle: ProviderConfig = {
      id: KAGGLE_BRAIN_PROVIDER_ID,
      name: "Kaggle (TERRY brain, tests only)",
      baseUrl,
      apiKeyEnvVar,
      models: (["reasoning", "fast", "cheap"] as ModelTier[]).map((tier) => ({
        id: modelId,
        tier,
        contextWindow: 8192,
        maxOutputTokens: 4096,
        costPerInputToken: 0,
        costPerOutputToken: 0,
        supportsTools: true,
        supportsVision: false,
        supportsStreaming: true,
      })),
      maxRequestsPerMinute: 100,
      maxTokensPerMinute: 200000,
      priority: 0,
      enabled: true,
    };
    const index = this.providers.findIndex((provider) => provider.id === KAGGLE_BRAIN_PROVIDER_ID);
    if (index >= 0) this.providers.splice(index, 1, kaggle);
    else this.providers.unshift(kaggle);
    for (const tier of ["reasoning", "fast", "cheap"] as ModelTier[]) {
      this.tierDefaults[tier] = { preferredProvider: KAGGLE_BRAIN_PROVIDER_ID, fallbackOrder: [] };
    }
    this.localOnly = false;
  }

  /**
   * brain-local profile: every tier goes to TERRY's brain on loopback (TERRY_BRAIN_BASE_URL /
   * TERRY_BRAIN_MODEL, see brain-config.ts). Throws BrainConfigError when the model is missing,
   * is a Qwen3-Coder model, or the URL is not loopback.
   */
  configureQwenLocalOnly(env: NodeJS.ProcessEnv = process.env): void {
    const { baseUrl, model: modelId, apiKeyEnvVar } = resolveBrainConfig(env);

    let local = this.providers.find((provider) => provider.id === "local");
    if (!local) {
      local = {
        id: "local",
        name: "Local llama.cpp (TERRY brain)",
        baseUrl,
        apiKeyEnvVar,
        models: [],
        maxRequestsPerMinute: 100,
        maxTokensPerMinute: 200000,
        priority: 0,
        enabled: true,
      };
      this.providers.push(local);
    }

    local.name = "Local llama.cpp (TERRY brain)";
    local.baseUrl = baseUrl;
    local.apiKeyEnvVar = apiKeyEnvVar;
    local.priority = 0;
    local.enabled = true;
    local.models = (["reasoning", "fast", "cheap"] as ModelTier[]).map((tier) => ({
      id: modelId,
      tier,
      contextWindow: 8192,
      maxOutputTokens: 4096,
      costPerInputToken: 0,
      costPerOutputToken: 0,
      supportsTools: true,
      supportsVision: false,
      supportsStreaming: true,
    }));

    for (const provider of this.providers) {
      if (provider.id !== "local") {
        provider.enabled = false;
      }
    }

    this.tierDefaults.reasoning = { preferredProvider: "local", fallbackOrder: [] };
    this.tierDefaults.fast = { preferredProvider: "local", fallbackOrder: [] };
    this.tierDefaults.cheap = { preferredProvider: "local", fallbackOrder: [] };
    this.localOnly = true;
  }

  /**
   * Local-only mode: append another LOCAL OpenAI-compatible server (already validated as loopback by
   * the caller) as an ordered fallback for every tier. Cost is always 0. Refused outside local-only
   * mode so a fallback can never sit next to a paid/cloud provider.
   */
  addLocalFallbackProvider(id: string, baseUrl: string, modelId: string): void {
    if (!this.localOnly) throw new Error("addLocalFallbackProvider requires local-only mode (configureQwenLocalOnly first)");
    if (this.providers.some((provider) => provider.id === id)) throw new Error(`provider '${id}' already exists`);
    const priority = 1 + this.providers.filter((provider) => provider.id.startsWith("local")).length;
    this.providers.push({
      id,
      name: `Local fallback ${id}`,
      baseUrl,
      apiKeyEnvVar: "QWEN_API_KEY",
      models: (["reasoning", "fast", "cheap"] as ModelTier[]).map((tier) => ({
        id: modelId,
        tier,
        contextWindow: 8192,
        maxOutputTokens: 4096,
        costPerInputToken: 0,
        costPerOutputToken: 0,
        supportsTools: true,
        supportsVision: false,
        supportsStreaming: true,
      })),
      maxRequestsPerMinute: 100,
      maxTokensPerMinute: 200000,
      priority,
      enabled: true,
    });
    for (const tier of ["reasoning", "fast", "cheap"] as ModelTier[]) {
      this.tierDefaults[tier] = { ...this.tierDefaults[tier], fallbackOrder: [...this.tierDefaults[tier].fallbackOrder, id] };
    }
  }

  isLocalOnly(): boolean {
    return this.localOnly;
  }

  /** Configured (enabled-flag) providers with their first model id, regardless of temporary disablements. */
  listConfiguredProviders(): Array<{ id: string; baseUrl: string; modelId: string | undefined }> {
    return this.providers
      .filter((provider) => provider.enabled)
      .sort((a, b) => a.priority - b.priority)
      .map((provider) => ({ id: provider.id, baseUrl: provider.baseUrl, modelId: provider.models[0]?.id }));
  }

  overrideBaseUrl(providerId: string, baseUrl: string): void {
    const provider = this.providers.find((p) => p.id === providerId);
    if (provider) {
      provider.baseUrl = baseUrl;
    }
  }

  static fromConfig(configPath: string): ProviderRegistry {
    // E3.1: no implicit remote routing. The old branch that sent every tier to a non-loopback
    // "Qwen (Kaggle T4)" endpoint whenever QWEN_BASE_URL + QWEN_API_KEY were set is gone;
    // brain-local is the default (configureQwenLocalOnly); brain-kaggle is opt-in (configureKaggleBrain, E3.4).
    let providers = DEFAULT_PROVIDERS.map((provider) => deepCloneProvider(provider));
    let tierDefaults = DEFAULT_TIER_DEFAULTS;
    let emergencyStopCredits = DEFAULT_EMERGENCY_STOP_CREDITS;

    if (!fs.existsSync(configPath)) {
      return new ProviderRegistry(providers, tierDefaults, emergencyStopCredits);
    }

    try {
      const raw = JSON.parse(fs.readFileSync(configPath, "utf-8")) as ProviderConfigFile;
      const configuredProviders = normalizeProviders(raw.providers);
      if (configuredProviders.length > 0) {
        providers = configuredProviders;
      }

      if (raw.tierDefaults && typeof raw.tierDefaults === "object") {
        tierDefaults = {
          reasoning: normalizeTierDefault(raw.tierDefaults.reasoning, DEFAULT_TIER_DEFAULTS.reasoning),
          fast: normalizeTierDefault(raw.tierDefaults.fast, DEFAULT_TIER_DEFAULTS.fast),
          cheap: normalizeTierDefault(raw.tierDefaults.cheap, DEFAULT_TIER_DEFAULTS.cheap),
        };
      }

      const configuredEmergencyStop = raw.globalRateLimits?.emergencyStopCredits;
      if (typeof configuredEmergencyStop === "number" && configuredEmergencyStop > 0) {
        emergencyStopCredits = configuredEmergencyStop;
      }
    } catch {
      // Keep defaults if config is invalid.
    }

    return new ProviderRegistry(providers, tierDefaults, emergencyStopCredits);
  }

  resolveModel(tier: ModelTier, survivalMode = false): ResolvedModel {
    const candidates = this.resolveCandidates(tier, survivalMode);
    if (candidates.length === 0) {
      throw new Error(`No provider/model available for tier '${tier}'`);
    }
    return candidates[0];
  }

  resolveCandidates(tier: ModelTier, survivalMode = false): ResolvedModel[] {
    this.assertEmergencyPolicy();

    const effectiveTier = this.applySurvivalTier(tier, survivalMode);
    const orderedProviders = this.getProviderOrderForTier(effectiveTier);
    const results: ResolvedModel[] = [];

    for (const provider of orderedProviders) {
      if (!this.isProviderActive(provider)) {
        continue;
      }

      const model = provider.models.find((candidate) => candidate.tier === effectiveTier);
      if (!model) {
        continue;
      }

      results.push(this.buildResolvedModel(provider, model));
    }

    if (results.length > 0) {
      return results;
    }

    if (effectiveTier !== tier) {
      for (const provider of this.getProviderOrderForTier(tier)) {
        if (!this.isProviderActive(provider)) {
          continue;
        }

        const model = provider.models.find((candidate) => candidate.tier === tier);
        if (!model) {
          continue;
        }

        results.push(this.buildResolvedModel(provider, model));
      }
    }

    return results;
  }

  getModel(providerId: string, modelId: string): ResolvedModel {
    const provider = this.providers.find((candidate) => candidate.id === providerId);
    if (!provider) {
      throw new Error(`Unknown provider '${providerId}'`);
    }

    if (!this.isProviderActive(provider)) {
      throw new Error(`Provider '${providerId}' is disabled`);
    }

    const model = provider.models.find((candidate) => candidate.id === modelId);
    if (!model) {
      throw new Error(`Unknown model '${modelId}' on provider '${providerId}'`);
    }

    return this.buildResolvedModel(provider, model);
  }

  getProviders(): ProviderConfig[] {
    return this.providers
      .slice()
      .sort((a, b) => a.priority - b.priority)
      .map((provider) => ({
        ...deepCloneProvider(provider),
        enabled: this.isProviderActive(provider),
      }));
  }

  disableProvider(id: string, reason: string, durationMs: number): void {
    const provider = this.providers.find((candidate) => candidate.id === id);
    if (!provider) {
      return;
    }

    this.disablements.set(id, {
      reason,
      disabledUntil: Date.now() + Math.max(0, durationMs),
    });
  }

  enableProvider(id: string): void {
    this.disablements.delete(id);
  }

  private getProviderOrderForTier(tier: ModelTier): ProviderConfig[] {
    const preferred = this.tierDefaults[tier];
    const orderedIds = [
      preferred.preferredProvider,
      ...preferred.fallbackOrder,
      ...this.providers
        .slice()
        .sort((a, b) => a.priority - b.priority)
        .map((provider) => provider.id),
    ];

    const seen = new Set<string>();
    const orderedProviders: ProviderConfig[] = [];

    for (const id of orderedIds) {
      if (seen.has(id)) {
        continue;
      }
      seen.add(id);

      const provider = this.providers.find((candidate) => candidate.id === id);
      if (!provider) {
        continue;
      }

      orderedProviders.push(provider);
    }

    return orderedProviders;
  }

  private buildResolvedModel(provider: ProviderConfig, model: ModelConfig): ResolvedModel {
    const apiKey = this.resolveApiKey(provider);
    const isLocalProvider = provider.id === "local";
    const isKaggleBrain = provider.id === KAGGLE_BRAIN_PROVIDER_ID;
    const configuredTimeout = Number(process.env.QWEN_REQUEST_TIMEOUT_MS);
    const localTimeout = Number.isFinite(configuredTimeout) && configuredTimeout >= 1_000
      ? Math.min(Math.floor(configuredTimeout), 600_000)
      : 120_000;
    const client = new OpenAI({
      apiKey,
      baseURL: provider.baseUrl,
      ...(isLocalProvider ? { timeout: localTimeout, maxRetries: 0 } : {}),
      // brain-kaggle: same limits as the earlier remote Qwen client (180 s, one retry).
      ...(isKaggleBrain ? { timeout: 180_000, maxRetries: 1 } : {}),
    });

    return {
      provider: deepCloneProvider(provider),
      model: { ...model },
      client,
    };
  }

  private resolveApiKey(provider: ProviderConfig): string {
    const configured = process.env[provider.apiKeyEnvVar];
    if (typeof configured === "string" && configured.length > 0) {
      return configured;
    }

    if (provider.id === "local") {
      return "local";
    }

    return `missing-${provider.apiKeyEnvVar.toLowerCase()}`;
  }

  private isProviderActive(provider: ProviderConfig): boolean {
    if (!provider.enabled) {
      return false;
    }

    const disabled = this.disablements.get(provider.id);
    if (!disabled) {
      return true;
    }

    if (disabled.disabledUntil <= Date.now()) {
      this.disablements.delete(provider.id);
      return true;
    }

    return false;
  }

  private applySurvivalTier(tier: ModelTier, survivalMode: boolean): ModelTier {
    if (!survivalMode) {
      return tier;
    }

    if (tier === "reasoning") {
      return "fast";
    }

    if (tier === "fast") {
      return "cheap";
    }

    return tier;
  }

  private assertEmergencyPolicy(): void {
    // Local-only inference has no external compute spend and must remain
    // available even when Conway credits are low or exhausted.
    const enabledProviders = this.providers.filter((provider) => provider.enabled);
    if (enabledProviders.length > 0 && enabledProviders.every((provider) => provider.id === "local")) {
      return;
    }

    const rawCredits = process.env.AUTOMATON_CREDITS_BALANCE;
    if (!rawCredits) {
      return;
    }

    const credits = Number(rawCredits);
    if (!Number.isFinite(credits) || credits >= this.emergencyStopCredits) {
      return;
    }

    const taskType = (process.env.AUTOMATON_INFERENCE_TASK_TYPE || "").toLowerCase();
    const plannerCall = taskType.includes("planner") || taskType.includes("planning");

    if (!plannerCall) {
      throw new Error(
        `Emergency stop active (${credits} credits < ${this.emergencyStopCredits}); only planner calls are allowed`,
      );
    }
  }
}

function normalizeProviders(input: unknown): ProviderConfig[] {
  if (!Array.isArray(input)) {
    return [];
  }

  const defaultsById = new Map(DEFAULT_PROVIDERS.map((provider) => [provider.id, provider]));
  const normalized: ProviderConfig[] = [];

  for (const rawProvider of input) {
    if (!rawProvider || typeof rawProvider !== "object") {
      continue;
    }

    const candidate = rawProvider as Record<string, unknown>;
    const id = typeof candidate.id === "string" ? candidate.id : null;
    if (!id) {
      continue;
    }

    const fallback = defaultsById.get(id);
    const models = normalizeModels(candidate.models, fallback?.models ?? []);
    if (models.length === 0) {
      continue;
    }

    normalized.push({
      id,
      name: stringOr(candidate.name, fallback?.name ?? id),
      baseUrl: stringOr(candidate.baseUrl, fallback?.baseUrl ?? "https://api.openai.com/v1"),
      apiKeyEnvVar: stringOr(candidate.apiKeyEnvVar, fallback?.apiKeyEnvVar ?? "OPENAI_API_KEY"),
      models,
      maxRequestsPerMinute: numberOr(candidate.maxRequestsPerMinute, fallback?.maxRequestsPerMinute ?? 600),
      maxTokensPerMinute: numberOr(candidate.maxTokensPerMinute, fallback?.maxTokensPerMinute ?? 200000),
      priority: numberOr(candidate.priority, fallback?.priority ?? 100),
      enabled: booleanOr(candidate.enabled, fallback?.enabled ?? true),
    });
  }

  return normalized.sort((a, b) => a.priority - b.priority);
}

function normalizeModels(input: unknown, fallbackModels: ModelConfig[]): ModelConfig[] {
  if (!Array.isArray(input)) {
    return fallbackModels.map((model) => ({ ...model }));
  }

  const models: ModelConfig[] = [];

  for (const rawModel of input) {
    if (!rawModel || typeof rawModel !== "object") {
      continue;
    }

    const candidate = rawModel as Record<string, unknown>;
    const id = typeof candidate.id === "string" ? candidate.id : null;
    if (!id) {
      continue;
    }

    const fallbackById = fallbackModels.find((model) => model.id === id);
    const tier = normalizeTier(candidate.tier, fallbackById?.tier);
    const fallback =
      fallbackModels.find((model) => model.id === id && model.tier === tier) ||
      fallbackModels.find((model) => model.id === id) ||
      fallbackById;

    models.push({
      id,
      tier,
      contextWindow: numberOr(candidate.contextWindow, fallback?.contextWindow ?? 128000),
      maxOutputTokens: numberOr(candidate.maxOutputTokens, fallback?.maxOutputTokens ?? 8192),
      costPerInputToken: numberOr(candidate.costPerInputToken, fallback?.costPerInputToken ?? 0),
      costPerOutputToken: numberOr(candidate.costPerOutputToken, fallback?.costPerOutputToken ?? 0),
      supportsTools: booleanOr(candidate.supportsTools, fallback?.supportsTools ?? true),
      supportsVision: booleanOr(candidate.supportsVision, fallback?.supportsVision ?? false),
      supportsStreaming: booleanOr(candidate.supportsStreaming, fallback?.supportsStreaming ?? true),
    });
  }

  return models;
}

function normalizeTier(input: unknown, fallback: ModelTier | undefined): ModelTier {
  if (input === "reasoning" || input === "fast" || input === "cheap") {
    return input;
  }

  if (fallback) {
    return fallback;
  }

  return "fast";
}

function normalizeTierDefault(input: Partial<TierDefault> | undefined, fallback: TierDefault): TierDefault {
  const preferredProvider =
    typeof input?.preferredProvider === "string" && input.preferredProvider.length > 0
      ? input.preferredProvider
      : fallback.preferredProvider;

  const fallbackOrder = Array.isArray(input?.fallbackOrder)
    ? input.fallbackOrder.filter((id): id is string => typeof id === "string")
    : fallback.fallbackOrder;

  return {
    preferredProvider,
    fallbackOrder: fallbackOrder.filter((id) => id !== preferredProvider),
  };
}

function deepCloneProvider(provider: ProviderConfig): ProviderConfig {
  return {
    ...provider,
    models: provider.models.map((model) => ({ ...model })),
  };
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function booleanOr(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}
