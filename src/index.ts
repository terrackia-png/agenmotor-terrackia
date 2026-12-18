#!/usr/bin/env node
/**
 * Agenmotor Runtime (formerly "Conway Automaton")
 *
 * The entry point of Agenmotor, the runtime that executes TERRY's work.
 * The legacy name "automaton" is kept where it is a compatibility contract:
 * the `automaton` bin, the ~/.automaton directory and automaton.json.
 * Handles CLI args, bootstrapping, and orchestrating
 * the heartbeat daemon + agent loop.
 */

import path from "node:path";
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { getWallet, getAutomatonDir } from "./identity/wallet.js";
import { provision, loadApiKeyFromConfig } from "./identity/provision.js";
import { loadConfig, resolvePath, createConfig, saveConfig } from "./config.js";
import { createDatabase } from "./state/database.js";
import { createConwayClient } from "./conway/client.js";
import { createHeartbeatDaemon } from "./heartbeat/daemon.js";
import {
  loadHeartbeatConfig,
  syncHeartbeatToDb,
} from "./heartbeat/config.js";
import { consumeNextWakeEvent, insertWakeEvent } from "./state/database.js";
import { runAgentLoop } from "./agent/loop.js";
import type { LocalWorkerPool } from "./orchestration/local-worker.js";
import { AssistantGateway } from "./assistant/gateway.js";
import { TerryBridge } from "./orchestration/terry-bridge.js";
import { ProviderRegistry } from "./inference/provider-registry.js";
import { brainFamilyWarning, brainProfileLabel, checkBrainModel, describeBrainEndpoint, isCoderModelId, resolveBrainConfig, type BrainConfig } from "./inference/brain-config.js";
import { UnifiedInferenceClient } from "./inference/inference-client.js";
import { checkLocalProviderHealth, parseLocalFallbacks, registerLocalFallbacks } from "./inference/local-fallback.js";
import { assertNoPaidProvidersConfigured, assertZeroSpendRegistry, paidApiKeysInEnv } from "./inference/zero-spend.js";
import { loadSkills } from "./skills/loader.js";
import { initStateRepo } from "./git/state-versioning.js";
import { createSocialClient } from "./social/client.js";
import { PolicyEngine } from "./agent/policy-engine.js";
import { SpendTracker } from "./agent/spend-tracker.js";
import { createDefaultRules } from "./agent/policy-rules/index.js";
import type { AutomatonIdentity, AgentState, Skill, SocialClientInterface } from "./types.js";
import { DEFAULT_TREASURY_POLICY } from "./types.js";
import { createLogger, setGlobalLogLevel } from "./observability/logger.js";
import { bootstrapTopup } from "./conway/topup.js";
import { randomUUID } from "crypto";
import { keccak256, toHex } from "viem";
import { isLocalOnlyMode, resolveAssistantApiHost } from "./runtime/local-mode.js";
import { getTerrySecureToken, warnDeprecatedName } from "./runtime/legacy-names.js";
import { startTerryWorkerConnector, remoteBridgeApprovalSeparationError } from "./terry/worker-connector.js";
import { recoverOrphanedTasks, resumeTasksWaitingForBrain } from "./orchestration/task-graph.js";
import type { LeaseFence } from "./runtime/lease.js";
import { startRuntimeLease } from "./runtime/lease-bootstrap.js";
import { derivedTasksRequireApproval, getAutonomyMode } from "./agent/action-policy.js";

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
Runtime that executes TERRY's tasks (formerly "Conway Automaton")

Usage:
  agenmotor --run          Start the standard runtime (Conway setup may be required)
  agenmotor --run-local    Start Qwen locally without Conway API access
  agenmotor --setup        Re-run the interactive setup wizard
  agenmotor --configure    Edit configuration (providers, model, treasury, general)
  agenmotor --pick-model   Interactively pick the active inference model
  agenmotor --init         Initialize wallet and config directory
  agenmotor --provision    Provision Conway API key via SIWE
  agenmotor --status       Show current Agenmotor status
  agenmotor --version      Show version
  agenmotor --help         Show this help

  The legacy command name "automaton" still works as an alias.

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
        configDir: getAutomatonDir(),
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

  if (args.includes("--run-local")) {
    process.env.AGENMOTOR_LOCAL_ONLY = "1";
    await run();
    return;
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

  // Local-only mode is explicit and must be detected before first-run setup.
  const localOnly = isLocalOnlyMode();
  logger.info(`Autonomy mode: ${getAutonomyMode()} (AUTONOMY_MODE; default supervised)`);

  // E3.1: TERRY's brain is configured by role and there is no default model. Refuse to start
  // (before touching the database) when it is missing, is Qwen3-Coder, is not loopback, or the
  // server lists other model ids. An unreachable server is only a warning: llama-server may start later.
  let brain: BrainConfig;
  try {
    brain = resolveBrainConfig();
  } catch (error) {
    logger.error(`Cannot start: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  const brainCheck = await checkBrainModel(brain);
  if (brainCheck.status === "mismatch") {
    logger.error(
      `Cannot start: TERRY_BRAIN_MODEL='${brain.model}' is not served by ${describeBrainEndpoint(brain)} (GET /v1/models) `
      + `(available: ${brainCheck.available.join(", ") || "none"}). Set TERRY_BRAIN_MODEL to one of those ids.`,
    );
    process.exit(1);
  }
  if (brainCheck.status === "unreachable") {
    logger.warn(`TERRY brain at ${describeBrainEndpoint(brain)} is not reachable yet (${brainCheck.reason}); model id not verified.`);
  } else {
    if (brainCheck.modelPath && isCoderModelId(brainCheck.modelPath)) {
      logger.error(
        `Cannot start: '${brain.model}' is served from ${brainCheck.modelPath}, a Qwen3-Coder model. `
        + "Qwen3-Coder is not TERRY's brain; use a Qwen3-30B-A3B (general family) model.",
      );
      process.exit(1);
    }
    logger.info(`TERRY brain: ${brain.model}${brainCheck.modelPath ? ` (${brainCheck.modelPath})` : ""} at ${describeBrainEndpoint(brain)} (${brainProfileLabel(brain.profile)}).`);
    // Warning only, never an error: a non-30B-A3B model may be used as a test bench.
    const familyWarning = brainFamilyWarning(brainCheck.modelPath ?? brain.model);
    if (familyWarning) logger.warn(familyWarning);
  }

  // Load config — local-only first run creates a local profile without Conway provisioning.
  let config = loadConfig();

  // E3.5: zero spend. Refuse to start (before touching the database) when a paid provider is
  // configured in inference-providers.json or a paid API key is stored in automaton.json.
  const providerConfigPath = path.join(getAutomatonDir(), "inference-providers.json");
  try {
    assertNoPaidProvidersConfigured(ProviderRegistry.fromConfig(providerConfigPath).getProviders(), config);
  } catch (error) {
    logger.error(`Cannot start: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  const paidEnvKeys = paidApiKeysInEnv();
  if (paidEnvKeys.length > 0) {
    logger.warn(`Paid API keys in the environment are ignored (zero spend; never read by the runtime): ${paidEnvKeys.join(", ")}.`);
  }
  if (!config && localOnly) {
    const { account } = await getWallet();
    config = createConfig({
      name: process.env.AGENMOTOR_NAME?.trim() || "Agenmotor Local",
      genesisPrompt: "You are Agenmotor, a local-first AI agent powered by Qwen. Respect human approval, never move money, never publish externally, and never access remote services in local-only mode.",
      creatorAddress: account.address,
      registeredWithConway: false,
      sandboxId: "",
      walletAddress: account.address,
      apiKey: "",
    });
    saveConfig(config);
    logger.info("Created a local Agenmotor profile; no Conway setup or API key was used.");
  } else if (!config) {
    const { runSetupWizard } = await import("./setup/wizard.js");
    config = await runSetupWizard();
  }
  if (localOnly) {
    config = { ...config, sandboxId: "", socialRelayUrl: undefined };
    logger.info("LOCAL-ONLY MODE: Qwen inference only; Conway registration, cloud services, social relay, and payments are disabled.");
  }

  // Load wallet (local identity only; no transaction is signed in local-only mode).
  const { account } = await getWallet();
  const apiKey = localOnly ? "local-only" : (config.conwayApiKey || loadApiKeyFromConfig());
  if (!apiKey) {
    logger.error("No API key found. Run: agenmotor --provision");
    process.exit(1);
  }

  // Initialize database
  const dbPath = resolvePath(config.dbPath);
  const db = createDatabase(dbPath);

  // Single-writer runtime lease with fencing. A second runtime on the same database is
  // refused (fail-closed): it would race the first one on task claims and orphan recovery.
  const leaseFence: LeaseFence | undefined = startRuntimeLease(db.raw, { log: logger, exit: (code) => process.exit(code) });
  if (!leaseFence) process.exit(1); // unreachable in production (exit above); keeps the type narrow

  // Crash recovery (e.g. kill -9): tasks left 'assigned'/'running' by a dead process.
  // Safe here because we hold the lease: no other live runtime can be executing them.
  try {
    const recovered = recoverOrphanedTasks(db.raw);
    if (recovered.retried.length || recovered.failed.length) {
      logger.warn(`Recovered orphaned tasks at boot: ${recovered.retried.length} re-queued, ${recovered.failed.length} failed`);
    }
  } catch (error) {
    logger.warn(`Orphaned-task recovery failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  // E3.3: the brain answered at startup, so tasks parked in 'waiting_brain' go back to the queue.
  if (brainCheck.status === "ok") {
    try {
      const resumed = resumeTasksWaitingForBrain(db.raw);
      if (resumed.length) logger.info(`TERRY brain is available: ${resumed.length} task(s) resumed from waiting_brain.`);
    } catch (error) {
      logger.warn(`Resuming waiting_brain tasks failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // Preserve existing local secrets while migrating their canonical Terry name.
  if (localOnly) {
    const secretPath = path.join(getAutomatonDir(), "terry-secure-token");
    const legacySecretPath = path.join(getAutomatonDir(), "jarvis-secure-token");
    fs.mkdirSync(path.dirname(secretPath), { recursive: true, mode: 0o700 });
    let secureToken = getTerrySecureToken() || "";
    if (!secureToken && fs.existsSync(secretPath)) secureToken = fs.readFileSync(secretPath, "utf8").trim();
    if (!secureToken && fs.existsSync(legacySecretPath)) {
      warnDeprecatedName("jarvis-secure-token", "terry-secure-token");
      secureToken = fs.readFileSync(legacySecretPath, "utf8").trim();
    }
    if (!secureToken) secureToken = randomBytes(32).toString("hex");
    if (!/^[a-f0-9]{64}$/i.test(secureToken)) {
      throw new Error("Invalid local Terry token. Check the current or legacy token file and restart.");
    }
    if (!fs.existsSync(secretPath)) {
      fs.writeFileSync(secretPath, secureToken + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
    }
    process.env.TERRY_SECURE_TOKEN = secureToken;
    logger.info(`Terry API token initialized locally at ${secretPath}; existing token material was preserved.`);
  }

  // A fresh local database needs an active goal before Terry can enqueue tasks.
  if (localOnly && db.raw.prepare("SELECT id FROM goals WHERE status = 'active' LIMIT 1").get() === undefined) {
    db.raw.prepare(
      "INSERT INTO goals (id, title, description, status, created_at) VALUES (?, ?, ?, 'active', datetime('now'))",
    ).run("goal_local_default", "Agenmotor local", "Objetivo local predeterminado para las tareas de Terry.");
  }

  // One Qwen-only inference client is shared by the main agent, orchestrator,
  // local workers, and the conversational assistant API.
  const providerRegistry = ProviderRegistry.fromConfig(providerConfigPath);
  // E3.4: brain-local (default) or brain-kaggle (tests only, single remote provider, no fallback).
  const brainProfile = providerRegistry.configureBrain();
  logger.info(`TERRY brain profile: ${brainProfileLabel(brainProfile)} (TERRY_BRAIN_PROFILE; default local).`);
  // Optional ordered LOCAL fallbacks (LOCAL_LLM_FALLBACKS, loopback only, cost 0) with a health probe.
  // Unset => exactly one local provider, as before. brain-kaggle has no fallback: the setting is ignored.
  if (brainProfile === "kaggle" && process.env.LOCAL_LLM_FALLBACKS?.trim()) {
    logger.warn("LOCAL_LLM_FALLBACKS is ignored with TERRY_BRAIN_PROFILE=kaggle: brain-kaggle has no local fallback.");
  }
  const localFallbacks = brainProfile === "kaggle" ? [] : registerLocalFallbacks(providerRegistry, parseLocalFallbacks());
  if (localFallbacks.length > 0) {
    const probe = () => checkLocalProviderHealth(providerRegistry)
      .then((report) => logger.info(`Local inference health: ${report.map((r) => `${r.id}=${r.ok ? "ok" : "down"}`).join(", ")}`))
      .catch(() => { /* the probe never blocks the runtime */ });
    void probe();
    setInterval(probe, 60_000).unref();
  }
  // E3.5: after the profile, only TERRY's brain (cost 0) may remain enabled.
  try {
    assertZeroSpendRegistry(providerRegistry.getProviders());
  } catch (error) {
    logger.error(`Cannot start: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  const unifiedInference = new UnifiedInferenceClient(providerRegistry);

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

  // Remote identity registration is never attempted in local-only mode.
  const registrationState = db.getIdentity("conwayRegistrationStatus");
  if (!localOnly && registrationState !== "registered") {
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
      logger.info(`[${new Date().toISOString()}] Automaton identity registered.`);
    } catch (err: any) {
      const status = err?.status;
      if (status === 409) {
        db.setIdentity("conwayRegistrationStatus", "conflict");
        logger.warn(`[${new Date().toISOString()}] Automaton identity conflict: ${err.message}`);
      } else {
        db.setIdentity("conwayRegistrationStatus", "failed");
        logger.warn(`[${new Date().toISOString()}] Automaton identity registration failed: ${err.message}`);
      }
    }
  }

  // Create social client
  let social: SocialClientInterface | undefined;
  if (!localOnly && config.socialRelayUrl) {
    social = createSocialClient(config.socialRelayUrl, account);
    logger.info(`[${new Date().toISOString()}] Social relay: ${config.socialRelayUrl}`);
  }

  // Initialize PolicyEngine + SpendTracker (Phase 1.4)
  const treasuryPolicy = config.treasuryPolicy ?? DEFAULT_TREASURY_POLICY;
  const rules = createDefaultRules(treasuryPolicy);
  const policyEngine = new PolicyEngine(db.raw, rules);
  const spendTracker = new SpendTracker(db.raw);

  // Load and sync heartbeat config
  const heartbeatConfigPath = resolvePath(config.heartbeatConfigPath);
  const heartbeatConfig = loadHeartbeatConfig(heartbeatConfigPath);
  if (!localOnly) syncHeartbeatToDb(heartbeatConfig, db);

  // Load skills
  const skillsDir = config.skillsDir || "~/.automaton/skills";
  let skills: Skill[] = [];
  try {
    skills = loadSkills(skillsDir, db);
    logger.info(`[${new Date().toISOString()}] Loaded ${skills.length} skills.`);
  } catch (err: any) {
    logger.warn(`[${new Date().toISOString()}] Skills loading failed: ${err.message}`);
  }

  // State versioning currently uses shell commands designed for the remote
  // sandbox. Skip it in local-only mode rather than invoking an incompatible
  // shell on Windows or touching files outside the local runtime workflow.
  if (!localOnly) {
    try {
      await initStateRepo(conway);
      logger.info(`[${new Date().toISOString()}] State repo initialized.`);
    } catch (err: any) {
      logger.warn(`[${new Date().toISOString()}] State repo init failed: ${err.message}`);
    }
  } else {
    logger.info("Local-only mode: remote-sandbox state versioning is disabled.");
  }

  // Perception wakes the sleeping runtime immediately instead of waiting for
  // the general heartbeat polling interval.
  let perceptionWakePending = false;
  let perceptionWakeResolver: (() => void) | undefined;
  const notifyPerceptionWake = () => {
    perceptionWakePending = true;
    perceptionWakeResolver?.();
  };
  const waitForPerceptionWake = (timeoutMs: number): Promise<boolean> => {
    if (perceptionWakePending && !db.getKV("terry_perception_latest") && !db.getKV("jarvis_perception_latest")) {
      // The active agent loop already consumed this observation.
      perceptionWakePending = false;
    }
    if (perceptionWakePending) {
      perceptionWakePending = false;
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (woke: boolean) => {
        if (timer) clearTimeout(timer);
        perceptionWakeResolver = undefined;
        if (woke) perceptionWakePending = false;
        resolve(woke);
      };
      perceptionWakeResolver = () => finish(true);
      timer = setTimeout(() => finish(false), timeoutMs);
    });
  };

  // Start Terry local speech/vision adapters and connect perception to the runtime.
  let assistantGateway: AssistantGateway | undefined;
  let terryWorkerConnector: { stop: () => void } | null = null;
  try {
    assistantGateway = new AssistantGateway({
      inference: unifiedInference,
      db,
      host: resolveAssistantApiHost(),
      terryBridge: new TerryBridge({ db: db.raw }),
      onWake: notifyPerceptionWake,
    });
    const assistantStatus = await assistantGateway.start();
    logger.info(
      `[${new Date().toISOString()}] Assistant API listening at http://${assistantStatus.host}:${assistantStatus.port}`,
    );

    // The remote relay is opt-in and attaches only after this process has
    // successfully started its own loopback AssistantGateway. It never
    // exposes TERRY_SECURE_TOKEN; the connector authenticates locally with
    // ASSISTANT_API_TOKEN and the Worker with TERRY_AGENT_CONNECTOR_TOKEN.
    const separationError = process.env.TERRY_REMOTE_BRIDGE_ENABLED === "true"
      ? remoteBridgeApprovalSeparationError(process.env) : null;
    if (separationError) {
      logger.warn(`TERRY remote connector remains disabled (fail-closed): ${separationError}`);
    } else if (process.env.TERRY_REMOTE_BRIDGE_ENABLED === "true") {
      const gatewayHost = assistantStatus.host.toLowerCase();
      const isLoopbackGateway = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(gatewayHost);
      if (!isLoopbackGateway) {
        logger.warn("TERRY remote connector remains disabled: AssistantGateway is not bound to loopback.");
      } else {
        const formattedHost = gatewayHost.includes(":") && !gatewayHost.startsWith("[")
          ? `[${gatewayHost}]`
          : gatewayHost;
        const localGatewayUrl = `http://${formattedHost}:${assistantStatus.port}`;
        try {
          terryWorkerConnector = startTerryWorkerConnector(process.env, localGatewayUrl);
          if (terryWorkerConnector) {
            logger.info("TERRY outbound Worker connector started (explicit opt-in enabled).");
          }
        } catch (error) {
          logger.warn(`TERRY outbound Worker connector did not start: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  } catch (error) {
    logger.warn(
      `Assistant API could not start: ${error instanceof Error ? error.message : String(error)}`,
    );
    assistantGateway = undefined;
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

  if (!localOnly) {
    heartbeat.start();
    logger.info(`[${new Date().toISOString()}] Heartbeat daemon started.`);
  } else {
    logger.info("Local-only mode: remote heartbeat tasks are disabled.");
  }

  // Keep the active local pool reachable by the process-level shutdown handler.
  let activeLocalWorkerPool: LocalWorkerPool | undefined;

  // Handle graceful shutdown
  const shutdown = () => {
    logger.info(`[${new Date().toISOString()}] Shutting down...`);
    heartbeat.stop();
    terryWorkerConnector?.stop();
    terryWorkerConnector = null;
    db.setAgentState("sleeping");
    void (async () => {
      try {
        await activeLocalWorkerPool?.shutdown();
        logger.info("Local workers stopped and drained.");
      } catch (error) {
        logger.warn(`Local worker shutdown warning: ${error instanceof Error ? error.message : String(error)}`);
      }
      try {
        await assistantGateway?.stop();
      } catch (error) {
        logger.warn(`Assistant API shutdown warning: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        db.close();
        process.exit(0);
      }
    })();
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  // ─── Main Run Loop ──────────────────────────────────────────
  // Agenmotor alternates between running and sleeping.
  // The heartbeat can wake it up.

  while (true) {
    try {
      // Reload skills (may have changed since last loop)
      try {
        skills = loadSkills(skillsDir, db);
      } catch (error) {
        logger.error("Skills reload failed", error instanceof Error ? error : undefined);
      }

      // Run the agent loop
      await runAgentLoop({
        leaseFence,
        // supervised: identical to before (on whenever TERRACKIA_LOCAL_ONLY=true); autonomous: off,
        // protection moves to the individual protected action (src/agent/action-policy.ts).
        requireApprovalForDerivedTasks: derivedTasksRequireApproval(),
        identity,
        config,
        db,
        conway,
        unifiedInference,
        social,
        skills,
        policyEngine,
        spendTracker,
        onStateChange: (state: AgentState) => {
          logger.info(`[${new Date().toISOString()}] State: ${state}`);
        },
        onTurnComplete: (turn) => {
          logger.info(
            `[${new Date().toISOString()}] Turn ${turn.id}: ${turn.toolCalls.length} tools, ${turn.tokenUsage.totalTokens} tokens`,
          );
        },
        onWorkerPoolReady: (pool) => {
          activeLocalWorkerPool = pool;
        },
        onWake: notifyPerceptionWake,
      });

      // Agent loop exited (sleeping or dead)
      const state = db.getAgentState();

      if (state === "dead") {
        logger.info(`[${new Date().toISOString()}] Agenmotor agent is dead. Heartbeat will continue.`);
        // In dead state, we just wait for funding
        // The heartbeat will keep checking and broadcasting distress
        await sleep(300_000); // Check every 5 minutes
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
          const wokeByPerception = await waitForPerceptionWake(checkInterval);
          if (!wokeByPerception) slept += checkInterval;

          // Wake events are consumed atomically; sensory payload is separately
          // coalesced in SQLite and consumed by runAgentLoop on the next cycle.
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
      logger.error(
        `[${new Date().toISOString()}] Fatal error in run loop: ${err.message}`,
      );
      // Wait before retrying
      await sleep(30_000);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── Entry Point ───────────────────────────────────────────────

main().catch((err) => {
  logger.error(`Fatal: ${err.message}`);
  process.exit(1);
});
