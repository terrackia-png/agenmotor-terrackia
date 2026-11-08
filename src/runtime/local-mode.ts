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
