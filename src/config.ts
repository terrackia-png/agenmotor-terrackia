/**
 * Agenmotor Configuration
 *
 * Loads and saves Agenmotor's configuration from ~/.agenmotor/agenmotor.json. Existing installs keep
 * working: the legacy ~/.automaton directory and automaton.json file are used when the new ones do
 * not exist (src/runtime/home-dir.ts). A legacy file is never rewritten just by loading it.
 */

import fs from "fs";
import path from "path";
import os from "node:os";
import type { AgenmotorConfig, TreasuryPolicy, ModelStrategyConfig, SoulConfig } from "./types.js";
import type { Address } from "viem";
import { DEFAULT_CONFIG, DEFAULT_TREASURY_POLICY, DEFAULT_MODEL_STRATEGY_CONFIG, DEFAULT_SOUL_CONFIG } from "./types.js";
import { getAgenmotorDir } from "./identity/wallet.js";
import { expandHomePath, resolveConfigFile } from "./runtime/home-dir.js";
import { createLogger } from "./observability/logger.js";

const logger = createLogger("config");
/** agenmotor.json in the data directory, or the legacy automaton.json if only that one exists. */
export function getConfigPath(): string {
  return resolveConfigFile(getAgenmotorDir());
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

    return {
      ...DEFAULT_CONFIG,
      ...raw,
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
  if (p.startsWith("~")) {
    // "~/.agenmotor/..." and the legacy "~/.automaton/..." both resolve to the data directory.
    return path.resolve(expandHomePath(p, process.env.HOME || os.homedir()));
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
  sandboxId: string;
  walletAddress: Address;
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
    sandboxId: params.sandboxId,
    openaiApiKey: params.openaiApiKey,
    anthropicApiKey: params.anthropicApiKey,
    ollamaBaseUrl: params.ollamaBaseUrl,
    inferenceModel: DEFAULT_CONFIG.inferenceModel || "gpt-5.2",
    maxTokensPerTurn: DEFAULT_CONFIG.maxTokensPerTurn || 4096,
    heartbeatConfigPath:
      DEFAULT_CONFIG.heartbeatConfigPath || "~/.agenmotor/heartbeat.yml",
    dbPath: DEFAULT_CONFIG.dbPath || "~/.agenmotor/state.db",
    logLevel: (DEFAULT_CONFIG.logLevel as AgenmotorConfig["logLevel"]) || "info",
    walletAddress: params.walletAddress,
    version: DEFAULT_CONFIG.version || "0.2.1",
    skillsDir: DEFAULT_CONFIG.skillsDir || "~/.agenmotor/skills",
    maxChildren: DEFAULT_CONFIG.maxChildren || 3,
    parentAddress: params.parentAddress,
    treasuryPolicy: params.treasuryPolicy ?? DEFAULT_TREASURY_POLICY,
  };
}
