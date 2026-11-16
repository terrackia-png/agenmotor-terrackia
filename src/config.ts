/**
 * Agenmotor Configuration
 *
 * Loads and saves the Agenmotor configuration from ~/.agenmotor/agenmotor.json
 */

import fs from "fs";
import path from "path";
import { homedir } from "node:os";
import type { AgenmotorConfig, TreasuryPolicy, ModelStrategyConfig, SoulConfig } from "./types.js";
import type { Address } from "viem";
import { DEFAULT_CONFIG, DEFAULT_TREASURY_POLICY, DEFAULT_MODEL_STRATEGY_CONFIG, DEFAULT_SOUL_CONFIG } from "./types.js";
import { getAgenmotorDir } from "./identity/wallet.js";
import { loadApiKeyFromConfig } from "./identity/provision.js";
import { createLogger } from "./observability/logger.js";

const logger = createLogger("config");
const CONFIG_FILENAME = "agenmotor.json";

export function getConfigPath(): string {
  return path.join(getAgenmotorDir(), CONFIG_FILENAME);
}

/**
 * Load the Agenmotor config from disk.
 * Merges with defaults for any missing fields.
 */
export function loadConfig(): AgenmotorConfig | null {
  const configPath = getConfigPath();
  if (!fs.existsSync(configPath)) {
    return null;
  }

  try {
    const raw = JSON.parse(fs.readFileSync(configPath, "utf-8"));
    const apiKey = raw.conwayApiKey || loadApiKeyFromConfig();

    // Deep-merge treasury policy with defaults
    const treasuryPolicy: TreasuryPolicy = {
      ...DEFAULT_TREASURY_POLICY,
      ...(raw.treasuryPolicy ?? {}),
    };

    // Validate all treasury values are positive numbers
    for (const [key, value] of Object.entries(treasuryPolicy)) {
      if (key === "x402AllowedDomains") continue; // array, not number
      if (typeof value === "number" && (value < 0 || !Number.isFinite(value))) {
        logger.warn(`Invalid treasury value for ${key}: ${value}, using default`);
        (treasuryPolicy as any)[key] = (DEFAULT_TREASURY_POLICY as any)[key];
      }
    }

    // Deep-merge model strategy config with defaults
    const modelStrategy: ModelStrategyConfig = {
      ...DEFAULT_MODEL_STRATEGY_CONFIG,
      ...(raw.modelStrategy ?? {}),
    };

    // Deep-merge soul config with defaults
    const soulConfig: SoulConfig = {
      ...DEFAULT_SOUL_CONFIG,
      ...(raw.soulConfig ?? {}),
    };

    const configuredDbPath = raw.dbPath || DEFAULT_CONFIG.dbPath || "~/.agenmotor/terrackia.db";
    // Preserve an existing legacy database. If the old default has never been
    // created, new installations start at the Terrackia-specific database path.
    const dbPath = configuredDbPath === "~/.agenmotor/state.db" &&
      !fs.existsSync(path.join(getAgenmotorDir(), "state.db"))
      ? "~/.agenmotor/terrackia.db"
      : configuredDbPath;

    return {
      ...DEFAULT_CONFIG,
      ...raw,
      dbPath,
      conwayApiKey: apiKey,
      treasuryPolicy,
      modelStrategy,
      soulConfig,
    } as AgenmotorConfig;
  } catch {
    return null;
  }
}

/**
 * Save the Agenmotor config to disk.
 * Includes treasuryPolicy in the persisted config.
 */
export function saveConfig(config: AgenmotorConfig): void {
  const dir = getAgenmotorDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  const configPath = getConfigPath();
  const toSave = {
    ...config,
    treasuryPolicy: config.treasuryPolicy ?? DEFAULT_TREASURY_POLICY,
    modelStrategy: config.modelStrategy ?? DEFAULT_MODEL_STRATEGY_CONFIG,
    soulConfig: config.soulConfig ?? DEFAULT_SOUL_CONFIG,
  };
  fs.writeFileSync(configPath, JSON.stringify(toSave, null, 2), {
    mode: 0o600,
  });
}

/**
 * Resolve ~ paths to absolute paths.
 */
export function resolvePath(p: string): string {
  if (p === "~/.agenmotor" || p.startsWith("~/.agenmotor/") || p.startsWith("~/.agenmotor\\\\")) {
    const suffix = p.slice("~/.agenmotor".length).replace(/^[/\\\\]/, "");
    return suffix ? path.join(getAgenmotorDir(), suffix) : getAgenmotorDir();
  }
  if (p.startsWith("~")) {
    return path.join(process.env.HOME || homedir(), p.slice(1));
  }
  return p;
}

/**
 * Create a fresh config from setup wizard inputs.
 */
export function createConfig(params: {
  name: string;
  genesisPrompt: string;
  creatorMessage?: string;
  creatorAddress: Address;
  registeredWithConway: boolean;
  sandboxId: string;
  walletAddress: Address;
  apiKey: string;
  openaiApiKey?: string;
  anthropicApiKey?: string;
  ollamaBaseUrl?: string;
  parentAddress?: Address;
  treasuryPolicy?: TreasuryPolicy;
}): AgenmotorConfig {
  return {
    name: params.name,
    genesisPrompt: params.genesisPrompt,
    creatorMessage: params.creatorMessage,
    creatorAddress: params.creatorAddress,
    registeredWithConway: params.registeredWithConway,
    sandboxId: params.sandboxId,
    conwayApiUrl:
      DEFAULT_CONFIG.conwayApiUrl || "https://api.conway.tech",
    conwayApiKey: params.apiKey,
    openaiApiKey: params.openaiApiKey,
    anthropicApiKey: params.anthropicApiKey,
    ollamaBaseUrl: params.ollamaBaseUrl,
    inferenceModel: DEFAULT_CONFIG.inferenceModel || "gpt-5.2",
    maxTokensPerTurn: DEFAULT_CONFIG.maxTokensPerTurn || 4096,
    heartbeatConfigPath:
      DEFAULT_CONFIG.heartbeatConfigPath || "~/.agenmotor/heartbeat.yml",
    dbPath: DEFAULT_CONFIG.dbPath || "~/.agenmotor/terrackia.db",
    logLevel: (DEFAULT_CONFIG.logLevel as AgenmotorConfig["logLevel"]) || "info",
    walletAddress: params.walletAddress,
    version: DEFAULT_CONFIG.version || "0.2.1",
    skillsDir: DEFAULT_CONFIG.skillsDir || "~/.agenmotor/skills",
    maxChildren: DEFAULT_CONFIG.maxChildren || 3,
    parentAddress: params.parentAddress,
    treasuryPolicy: params.treasuryPolicy ?? DEFAULT_TREASURY_POLICY,
  };
}


/**
 * Create a safe first-run configuration for the local Terrackia runtime.
 * It deliberately has no Conway credentials, remote sandbox, or spending
 * allowance. Existing config files are never replaced by this helper.
 */
export function createLocalOnlyConfig(walletAddress: Address): AgenmotorConfig {
  const zeroSpendPolicy: TreasuryPolicy = {
    ...DEFAULT_TREASURY_POLICY,
    maxSingleTransferCents: 0,
    maxHourlyTransferCents: 0,
    maxDailyTransferCents: 0,
    minimumReserveCents: 0,
    maxX402PaymentCents: 0,
    x402AllowedDomains: [],
    maxTransfersPerTurn: 0,
    maxInferenceDailyCents: 0,
    requireConfirmationAboveCents: 0,
  };

  return createConfig({
    name: "TERRACKIA",
    genesisPrompt: [
      "You are the local Terrackia runtime coordinator.",
      "Use only the configured local Qwen inference endpoint.",
      "TERRY is the advisor and human-approval bridge; Qwen is the constructor.",
      "Never initiate payments, transfers, publishing, account connections, or external actions.",
      "All file writes and sensitive operations must follow the explicit human-approval policy.",
    ].join("\\n"),
    creatorAddress: walletAddress,
    registeredWithConway: false,
    sandboxId: "",
    walletAddress,
    apiKey: "",
    treasuryPolicy: zeroSpendPolicy,
  });
}
