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
 * Local workers may run in local-only mode now that every worker tool is
 * routed through the central authorization ledger. Shell execution requires
 * a one-use human approval; workspace file writes remain path-confined.
 */
export function isWorkerExecutionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  // Workers remain disabled in local-only mode until authorization and sandboxing exist.
  // No environment variable may override this safety boundary.
  return !isLocalOnlyMode(env);
}

/**
 * Central execution gate. Local-only mode is inference-only until every tool
 * has a verified local implementation and authorization/approval enforcement.
 */
export function isToolExecutionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !isLocalOnlyMode(env);
}
