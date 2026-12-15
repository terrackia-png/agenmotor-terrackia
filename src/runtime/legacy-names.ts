/**
 * Deprecated JARVIS names (renamed to TERRY in E2). The old names keep working during the
 * transition, but each one logs a single deprecation warning per process.
 */
import { createLogger } from "../observability/logger.js";

const logger = createLogger("legacy-names");
const issued = new Set<string>();

/** Log once per process that a deprecated JARVIS name was used. Returns true the first time. */
export function warnDeprecatedName(oldName: string, newName: string): boolean {
  if (issued.has(oldName)) return false;
  issued.add(oldName);
  logger.warn(`DEPRECATED: '${oldName}' is the old JARVIS name; use '${newName}'. The old name will be removed in a future stage.`);
  return true;
}

/** TERRY_SECURE_TOKEN, falling back to the deprecated JARVIS_SECURE_TOKEN (with a warning). */
export function getTerrySecureToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.TERRY_SECURE_TOKEN) return env.TERRY_SECURE_TOKEN;
  if (env.JARVIS_SECURE_TOKEN) {
    warnDeprecatedName("JARVIS_SECURE_TOKEN", "TERRY_SECURE_TOKEN");
    return env.JARVIS_SECURE_TOKEN;
  }
  return undefined;
}

/** Deprecated names used so far in this process (for tests and diagnostics). */
export function deprecatedNamesUsed(): string[] {
  return [...issued];
}

export function resetDeprecationWarningsForTests(): void {
  issued.clear();
}
