#!/usr/bin/env node

import fs from "node:fs";
/**
 * Agenmotor Runtime
 *
 * The entry point for the sovereign AI agent.
 * Handles CLI args, bootstrapping, and orchestrating
 * the heartbeat daemon + agent loop.
 */

import { getWallet, getAgenmotorDir } from "./identity/wallet.js";
import { provision, loadApiKeyFromConfig } from "./identity/provision.js";
import { createConfig, getConfigPath, loadConfig, resolvePath, saveConfig } from "./config.js";
import { createDatabase } from "./state/database.js";
import { createConwayClient } from "./conway/client.js";
import { createInferenceClient } from "./conway/inference.js";
import { createHeartbeatDaemon } from "./heartbeat/daemon.js";
import {
  loadHeartbeatConfig,
  syncHeartbeatToDb,
  writeDefaultHeartbeatConfig,
} from "./heartbeat/config.js";
import { consumeNextWakeEvent, insertWakeEvent } from "./state/database.js";
import { runAgentLoop } from "./agent/loop.js";
import { startTerryHttpServer } from "./orchestration/terry-http-server.js";
import { createTerrackiaGateway } from "./terrackia-gateway/runtime.js";
import { ModelRegistry } from "./inference/registry.js";
import { loadSkills } from "./skills/loader.js";
import { initStateRepo } from "./git/state-versioning.js";
import { createSocialClient } from "./social/client.js";
import { PolicyEngine } from "./agent/policy-engine.js";
import { SpendTracker } from "./agent/spend-tracker.js";
import { QwenBuilderService } from "./builder/qwen-builder-service.js";
import { SqliteBuilderQueue } from "./builder/sqlite-builder-queue.js";
import { QwenBuilderExecutor } from "./builder/qwen-builder-executor.js";
import { createDefaultRules } from "./agent/policy-rules/index.js";
import type { AutomatonIdentity, AgentState, Skill, SocialClientInterface } from "./types.js";
import { DEFAULT_TREASURY_POLICY } from "./types.js";
import { createLogger, setGlobalLogLevel } from "./observability/logger.js";
import { randomUUID } from "crypto";
import { keccak256, toHex } from "viem";

const logger = createLogger("main");
const VERSION = "0.2.1";

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  // ─── CLI Commands ────────────────────────────────────────────

  if (args.includes("--version") || args.includes("-v")) {
    logger.info(`Agenmotor v${VERSION}`);
    process.exit(0);
  }

  if (args.includes("--help") || args.includes("-h")) {
    logger.info(`
Agenmotor v${VERSION}
Sovereign AI Agent Runtime

Usage:
  agenmotor --run          Start Agenmotor (first run triggers setup wizard)
  agenmotor --setup        Re-run the interactive setup wizard
  agenmotor --configure    Edit configuration (providers, model, treasury, general)
  agenmotor --pick-model   Interactively pick the active inference model
  agenmotor --init         Initialize wallet and config directory
  agenmotor --provision    Provision Conway API key via SIWE
  agenmotor --status       Show current Agenmotor status
  agenmotor --version      Show version
  agenmotor --help         Show this help

Environment:
  CONWAY_API_URL           Conway API URL (default: https://api.conway.tech)
  CONWAY_API_KEY           Conway API key (overrides config)
  OLLAMA_BASE_URL          Ollama base URL (overrides config, e.g. http://localhost:11434)
`);
    process.exit(0);
  }

  if (args.includes("--init")) {
    const { account, isNew } = await getWallet();
    logger.info(
      JSON.stringify({
        address: account.address,
        isNew,
        configDir: getAgenmotorDir(),
      }),
    );
    process.exit(0);
  }

  if (args.includes("--provision")) {
    try {
      const result = await provision();
      logger.info(JSON.stringify(result));
    } catch (err: any) {
      logger.error(`Provision failed: ${err.message}`);
      process.exit(1);
    }
    process.exit(0);
  }

  if (args.includes("--status")) {
    await showStatus();
    process.exit(0);
  }

  if (args.includes("--setup")) {
    const { runSetupWizard } = await import("./setup/wizard.js");
    await runSetupWizard();
    process.exit(0);
  }

  if (args.includes("--pick-model")) {
    const { runModelPicker } = await import("./setup/model-picker.js");
    await runModelPicker();
    process.exit(0);
  }

  if (args.includes("--configure")) {
    const { runConfigure } = await import("./setup/configure.js");
    await runConfigure();
    process.exit(0);
  }

  if (args.includes("--run")) {
    await run();
    return;
  }

  // Default: show help
  logger.info('Run "agenmotor --help" for usage information.');
  logger.info('Run "agenmotor --run" to start Agenmotor.');
}

// ─── Status Command ────────────────────────────────────────────

async function showStatus(): Promise<void> {
  const config = loadConfig();
  if (!config) {
    logger.info("Agenmotor is not configured. Run the setup script first.");
    return;
  }

  const dbPath = resolvePath(config.dbPath);
  const db = createDatabase(dbPath);

  const state = db.getAgentState();
  const turnCount = db.getTurnCount();
  const tools = db.getInstalledTools();
  const heartbeats = db.getHeartbeatEntries();
  const skills = db.getSkills(true);
  const children = db.getChildren();
  const registry = db.getRegistryEntry();

  logger.info(`
=== AGENMOTOR STATUS ===
Name:       ${config.name}
Address:    ${config.walletAddress}
Creator:    ${config.creatorAddress}
Sandbox:    ${config.sandboxId}
State:      ${state}
Turns:      ${turnCount}
Tools:      ${tools.length} installed
Skills:     ${skills.length} active
Heartbeats: ${heartbeats.filter((h) => h.enabled).length} active
Children:   ${children.filter((c) => c.status !== "dead").length} alive / ${children.length} total
Agent ID:   ${registry?.agentId || "not registered"}
Model:      ${config.inferenceModel}
Version:    ${config.version}
========================
`);

  db.close();
}

// ─── Main Run ──────────────────────────────────────────────────

async function run(): Promise<void> {
  logger.info(`[${new Date().toISOString()}] Agenmotor v${VERSION} starting...`);

  // Local-only Terrackia first run must never enter the Conway/SIWE wizard.
  // Create a minimal persistent config and continue with the existing local wallet.
  const localOnly = process.env.TERRACKIA_LOCAL_ONLY === "true";
  let config = loadConfig();
  if (!config) {
    if (localOnly) {
      // Do not overwrite an existing but unreadable config during recovery.
      if (fs.existsSync(getConfigPath())) {
        throw new Error(`Existing Agenmotor config at ${getConfigPath()} could not be loaded; refusing to overwrite it.`);
      }
      const { account } = await getWallet();
      const configuredCreator = process.env.TERRACKIA_CREATOR_ADDRESS?.trim();
      const creatorAddress = (configuredCreator || account.address) as `0x${string}`;
      if (!/^0x[a-fA-F0-9]{40}$/.test(creatorAddress)) {
        throw new Error("TERRACKIA_CREATOR_ADDRESS must be a valid 0x wallet address.");
      }

      config = createConfig({
        name: process.env.TERRACKIA_AGENT_NAME?.trim() || "Terrackia",
        genesisPrompt: "You are Agenmotor, the local execution and orchestration runtime for Terrackia. Use the local Qwen model only. Preserve human approval requirements and Zero-Spend safeguards. Do not perform payments, transfers, purchases, publication, account changes, or other external actions without explicit human approval.",
        creatorAddress,
        registeredWithConway: false,
        sandboxId: "",
        walletAddress: account.address,
        apiKey: "",
        treasuryPolicy: DEFAULT_TREASURY_POLICY,
      });
      saveConfig(config);
      const heartbeatPath = resolvePath(config.heartbeatConfigPath);
      if (!fs.existsSync(heartbeatPath)) {
        writeDefaultHeartbeatConfig(heartbeatPath);
      }
      logger.info("Created first-run local-only Terrackia config; Conway provisioning and interactive setup were skipped.");
    } else {
      const { runSetupWizard } = await import("./setup/wizard.js");
      config = await runSetupWizard();
    }
  }

  // Load wallet
  const { account } = await getWallet();
  // Zero-Spend local mode does not require Conway credentials.
  // Remote Conway operations remain disabled unless explicitly opted in.
  const apiKey = config.conwayApiKey || loadApiKeyFromConfig() || "";
  if (!apiKey) {
    logger.info("No Conway API key configured; continuing in local-only Qwen mode.");
  }

  // Initialize database
  const dbPath = resolvePath(config.dbPath);
  const db = createDatabase(dbPath);

  // Persist createdAt: only set if not already stored (never overwrite)
  const existingCreatedAt = db.getIdentity("createdAt");
  const createdAt = existingCreatedAt || new Date().toISOString();
  if (!existingCreatedAt) {
    db.setIdentity("createdAt", createdAt);
  }

  // Build identity
  const identity: AutomatonIdentity = {
    name: config.name,
    address: account.address,
    account,
    creatorAddress: config.creatorAddress,
    sandboxId: config.sandboxId,
    apiKey,
    createdAt,
  };

  // Store identity in DB
  db.setIdentity("name", config.name);
  db.setIdentity("address", account.address);
  db.setIdentity("creator", config.creatorAddress);
  db.setIdentity("sandbox", config.sandboxId);
  const storedAutomatonId = db.getIdentity("automatonId");
  const automatonId = storedAutomatonId || config.sandboxId || randomUUID();
  if (!storedAutomatonId) {
    db.setIdentity("automatonId", automatonId);
  }

  // Create Conway client
  const conway = createConwayClient({
    apiUrl: config.conwayApiUrl,
    apiKey,
    sandboxId: config.sandboxId,
  });

  // Register automaton identity (one-time, immutable)
  const registrationState = db.getIdentity("conwayRegistrationStatus");
  if (process.env.ALLOW_CONWAY_REGISTRATION === "true" && registrationState !== "registered") {
    try {
      const genesisPromptHash = config.genesisPrompt
        ? keccak256(toHex(config.genesisPrompt))
        : undefined;
      await conway.registerAutomaton({
        automatonId,
        automatonAddress: account.address,
        creatorAddress: config.creatorAddress,
        name: config.name,
        bio: config.creatorMessage || "",
        genesisPromptHash,
        account,
      });
      db.setIdentity("conwayRegistrationStatus", "registered");
      logger.info(`[${new Date().toISOString()}] Agenmotor identity registered.`);
    } catch (err: any) {
      const status = err?.status;
      if (status === 409) {
        db.setIdentity("conwayRegistrationStatus", "conflict");
        logger.warn(`[${new Date().toISOString()}] Agenmotor identity conflict: ${err.message}`);
      } else {
        db.setIdentity("conwayRegistrationStatus", "failed");
        logger.warn(`[${new Date().toISOString()}] Agenmotor identity registration failed: ${err.message}`);
      }
    }
  }
  if (process.env.ALLOW_CONWAY_REGISTRATION !== "true" && registrationState !== "registered") {
    logger.info("Skipping Conway identity registration; local-only mode is active.");
  }

  // Resolve inference routing. In local-only mode, the main agent is pinned to
  // the loopback Qwen endpoint; there is no Conway/OpenAI/Anthropic fallback.
  const modelRegistry = new ModelRegistry(db.raw);
  modelRegistry.initialize();

  let ollamaBaseUrl = process.env.OLLAMA_BASE_URL || config.ollamaBaseUrl;
  let defaultModel = config.inferenceModel;
  let lowComputeModel = config.modelStrategy?.lowComputeModel || "gpt-5-mini";
  let openaiApiKey = config.openaiApiKey;
  let anthropicApiKey = config.anthropicApiKey;
  let getModelProvider = (modelId: string) => modelRegistry.get(modelId)?.provider;

  if (localOnly) {
    const qwenBaseUrl = (process.env.QWEN_BASE_URL || "http://127.0.0.1:8080/v1").replace(/\/+$/, "");
    const qwenModel = process.env.QWEN_MODEL || "Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf";
    const parsedQwenUrl = new URL(qwenBaseUrl);
    if (
      parsedQwenUrl.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(parsedQwenUrl.hostname)
    ) {
      throw new Error("TERRACKIA_LOCAL_ONLY requires QWEN_BASE_URL to use loopback HTTP.");
    }

    // The legacy client appends /v1/chat/completions itself. Strip only the
    // trailing /v1 so llama.cpp receives the OpenAI-compatible request.
    ollamaBaseUrl = qwenBaseUrl.replace(/\/v1$/i, "");
    defaultModel = qwenModel;
    lowComputeModel = qwenModel;
    openaiApiKey = undefined;
    anthropicApiKey = undefined;
    // Force every requested tier/model through the local endpoint. This also
    // prevents a low-compute or worker-selected model name from reaching cloud.
    getModelProvider = () => "ollama";
    logger.info(
      `[${new Date().toISOString()}] Local-only main inference pinned to Qwen: ${qwenBaseUrl} (model ${qwenModel}); cloud inference disabled.`,
    );
  }

  const inference = createInferenceClient({
    apiUrl: config.conwayApiUrl,
    apiKey,
    defaultModel,
    maxTokens: config.maxTokensPerTurn,
    lowComputeModel,
    openaiApiKey,
    anthropicApiKey,
    ollamaBaseUrl,
    getModelProvider,
    expectedLocalModel: localOnly ? (process.env.QWEN_MODEL || "Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf") : undefined,
  });

  if (!localOnly && ollamaBaseUrl) {
    logger.info(`[${new Date().toISOString()}] Ollama backend: ${ollamaBaseUrl}`);
  }

  // Create social client
  let social: SocialClientInterface | undefined;
  if (process.env.ALLOW_SOCIAL_RELAY === "true" && config.socialRelayUrl) {
    social = createSocialClient(config.socialRelayUrl, account);
    logger.info(`[${new Date().toISOString()}] Social relay: ${config.socialRelayUrl}`);
  } else if (config.socialRelayUrl) {
    logger.info("Skipping social relay; external messaging is disabled by Zero-Spend policy.");
  }

  // Initialize PolicyEngine + SpendTracker (Phase 1.4)
  const treasuryPolicy = config.treasuryPolicy ?? DEFAULT_TREASURY_POLICY;
  const rules = createDefaultRules(treasuryPolicy);
  const policyEngine = new PolicyEngine(db.raw, rules);
  const spendTracker = new SpendTracker(db.raw);

  // Terry HTTP bridge for local orchestration and scoped approvals.
  const gateway = createTerrackiaGateway({ database: db.raw });
  const terryHttpServer = startTerryHttpServer({ db: db.raw, gateway });

  // Load and sync heartbeat config
  const heartbeatConfigPath = resolvePath(config.heartbeatConfigPath);
  const heartbeatConfig = loadHeartbeatConfig(heartbeatConfigPath);
  syncHeartbeatToDb(heartbeatConfig, db);

  // Load skills
  const skillsDir = config.skillsDir || "~/.automaton/skills";
  let skills: Skill[] = [];
  try {
    skills = loadSkills(skillsDir, db);
    logger.info(`[${new Date().toISOString()}] Loaded ${skills.length} skills.`);
  } catch (err: any) {
    logger.warn(`[${new Date().toISOString()}] Skills loading failed: ${err.message}`);
  }

  // Remote state-repository creation is disabled unless explicitly approved.
  if (process.env.ALLOW_REMOTE_STATE_REPO === "true") {
    try {
      await initStateRepo(conway);
      logger.info(`[${new Date().toISOString()}] State repo initialized.`);
    } catch (err: any) {
      logger.warn(`[${new Date().toISOString()}] State repo init failed: ${err.message}`);
    }
  } else {
    logger.info("Skipping remote state repository initialization; local state only.");
  }

  // Qwen is the Terrackia constructor. It shares the exact runtime SQLite
  // connection; it never opens a second database or enables cloud inference.
  const qwenBuilderEnabled = process.env.TERRACKIA_QWEN_BUILDER_ENABLED === "true";
  let qwenBuilder: QwenBuilderService | undefined;
  if (qwenBuilderEnabled) {
    if (!localOnly) {
      throw new Error("TERRACKIA_QWEN_BUILDER_ENABLED requires TERRACKIA_LOCAL_ONLY=true");
    }
    const builderWorkspace = resolvePath(
      process.env.TERRACKIA_QWEN_BUILDER_WORKSPACE || process.cwd(),
    );
    const builderInstruction = process.env.TERRACKIA_QWEN_BUILDER_INSTRUCTION_FILE
      || "INSTRUCCION_QWEN_BUILDER.md";
    qwenBuilder = new QwenBuilderService(
      new SqliteBuilderQueue(db.raw),
      new QwenBuilderExecutor({ db: db.raw }),
      {
        workspace: builderWorkspace,
        instructionFile: builderInstruction,
        localOnly: true,
        maxIterationsPerTask: 3,
      },
    );
    await qwenBuilder.initialize();
    logger.info(
      `[${new Date().toISOString()}] Qwen Terrackia constructor initialized; workspace=${builderWorkspace}; sharedDatabase=${dbPath}`,
    );
  } else {
    logger.info("Qwen Terrackia constructor disabled; set TERRACKIA_QWEN_BUILDER_ENABLED=true to start it.");
  }

  // Start heartbeat daemon (Phase 1.1: DurableScheduler)
  const heartbeat = createHeartbeatDaemon({
    identity,
    config,
    heartbeatConfig,
    db,
    rawDb: db.raw,
    conway,
    social,
    onWakeRequest: (reason) => {
      logger.info(`[HEARTBEAT] Wake request: ${reason}`);
      // Phase 1.1: Use wake_events table instead of KV wake_request
      insertWakeEvent(db.raw, 'heartbeat', reason);
    },
  });

  heartbeat.start();
  logger.info(`[${new Date().toISOString()}] Heartbeat daemon started.`);

  // Request shutdown first; drain active work before closing native SQLite.
  // Avoid process.exit(), which bypasses normal Node/native resource teardown.
  let shutdownRequested = false;
  let resolveShutdownSignal!: () => void;
  const shutdownSignal = new Promise<void>((resolve) => {
    resolveShutdownSignal = resolve;
  });
  const requestShutdown = () => {
    if (shutdownRequested) return;
    shutdownRequested = true;
    logger.info(`[${new Date().toISOString()}] Shutdown requested; draining runtime...`);
    resolveShutdownSignal();
  };

  process.once("SIGTERM", requestShutdown);
  process.once("SIGINT", requestShutdown);

  // Run the constructor independently of the conversational agent loop.
  // Polling is local-only, uses existing local_write tasks, and never spends funds.
  let stopQwenBuilder = false;
  const qwenBuilderLoop = qwenBuilder
    ? (async () => {
        while (!stopQwenBuilder && !shutdownRequested) {
          try {
            await qwenBuilder!.runUntilIdle();
          } catch (error) {
            logger.error(
              `[${new Date().toISOString()}] Qwen builder cycle failed: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
          if (!stopQwenBuilder && !shutdownRequested) {
            await sleepOrShutdown(5_000, shutdownSignal);
          }
        }
      })()
    : Promise.resolve();

  // ─── Main Run Loop ──────────────────────────────────────────
  // Agenmotor alternates between running and sleeping.
  // The heartbeat can wake it up.

  while (!shutdownRequested) {
    try {
      // Reload skills (may have changed since last loop)
      try {
        skills = loadSkills(skillsDir, db);
      } catch (error) {
        logger.error("Skills reload failed", error instanceof Error ? error : undefined);
      }

      // Run the agent loop
      await runAgentLoop({
        identity,
        config,
        db,
        conway,
        inference,
        social,
        skills,
        policyEngine,
        spendTracker,
        ollamaBaseUrl,
        onStateChange: (state: AgentState) => {
          logger.info(`[${new Date().toISOString()}] State: ${state}`);
        },
        onTurnComplete: (turn) => {
          logger.info(
            `[${new Date().toISOString()}] Turn ${turn.id}: ${turn.toolCalls.length} tools, ${turn.tokenUsage.totalTokens} tokens`,
          );
        },
      });

      // Agent loop exited (sleeping or dead)
      const state = db.getAgentState();

      if (state === "dead") {
        logger.info(`[${new Date().toISOString()}] Agenmotor is idle. Heartbeat will continue.`);
        // In dead state, we just wait for funding
        // The heartbeat will keep checking and broadcasting distress
        await sleepOrShutdown(300_000, shutdownSignal); // Check every 5 minutes or on shutdown
        continue;
      }

      if (state === "sleeping") {
        const sleepUntilStr = db.getKV("sleep_until");
        const sleepUntil = sleepUntilStr
          ? new Date(sleepUntilStr).getTime()
          : Date.now() + 60_000;
        const sleepMs = Math.max(sleepUntil - Date.now(), 10_000);
        logger.info(
          `[${new Date().toISOString()}] Sleeping for ${Math.round(sleepMs / 1000)}s`,
        );

        // Sleep, but check for wake requests periodically
        const checkInterval = Math.min(sleepMs, 30_000);
        let slept = 0;
        while (slept < sleepMs) {
          await sleepOrShutdown(checkInterval, shutdownSignal);
          if (shutdownRequested) break;
          slept += checkInterval;

          // Phase 1.1: Check for wake events from wake_events table (atomic consume)
          const wakeEvent = consumeNextWakeEvent(db.raw);
          if (wakeEvent) {
            logger.info(
              `[${new Date().toISOString()}] Woken by ${wakeEvent.source}: ${wakeEvent.reason}`,
            );
            db.deleteKV("sleep_until");
            break;
          }
        }

        // Clear sleep state
        db.deleteKV("sleep_until");
        continue;
      }
    } catch (err: any) {
      if (shutdownRequested) break;
      logger.error(
        `[${new Date().toISOString()}] Fatal error in run loop: ${err.message}`,
      );
      // Wait before retrying, but allow shutdown to interrupt the delay.
      await sleepOrShutdown(30_000, shutdownSignal);
    }
  }

  try {
    stopQwenBuilder = true;
    await qwenBuilder?.stop();
    await qwenBuilderLoop;
    await heartbeat.stop();
    await terryHttpServer.close();
  } finally {
    gateway.close();
    if (db.raw.open) {
      db.setAgentState("sleeping");
      db.close();
    }
    logger.info(`[${new Date().toISOString()}] Runtime shutdown complete.`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sleepOrShutdown(ms: number, shutdownSignal: Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(finish, ms);
    void shutdownSignal.then(finish);
  });
}

// ─── Entry Point ───────────────────────────────────────────────

main().catch((err) => {
  logger.error(`Fatal: ${err.message}`);
  process.exitCode = 1;
});
