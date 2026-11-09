/**
 * Explicit runtime mode switches.
 *
 * Local-only mode must be opt-in: ordinary --run behavior remains unchanged.
 * It is intended for local Qwen/llama.cpp inference with no Conway API key.
 */
export function isLocalOnlyMode(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = env.AGENMOTOR_LOCAL_ONLY?.trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

/**
 * Local-only mode must never bind the assistant API to a LAN/public interface,
 * even when ASSISTANT_API_HOST is configured in the user's environment.
 */
export function resolveAssistantApiHost(env: NodeJS.ProcessEnv = process.env): string {
  if (isLocalOnlyMode(env)) return "127.0.0.1";
  return env.ASSISTANT_API_HOST?.trim() || "127.0.0.1";
}

/**
 * Local workers are enabled by default because their executor is constrained:
 * tasks must be assigned in SQLite, shell commands use a fixed allowlist, and
 * file access is confined to non-sensitive workspace folders. Operators can
 * disable the pool explicitly without weakening the tool boundary.
 */
export function isWorkerExecutionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const setting = env.AGENMOTOR_WORKERS_ENABLED?.trim().toLowerCase();
  return setting !== "0" && setting !== "false";
}
