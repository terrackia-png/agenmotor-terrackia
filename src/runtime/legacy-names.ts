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

/**
 * Reads an environment variable by its new name, accepting the deprecated name as an alias.
 * New name first; the old one alone works with a one-time deprecation warning; if both are set,
 * the new one wins and a one-time warning records that the old one was ignored.
 */
export function getEnvWithLegacy(
  newName: string,
  oldName: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const current = env[newName];
  const legacy = env[oldName];
  if (current) {
    if (legacy) warnBothNamesSet(oldName, newName);
    return current;
  }
  if (legacy) {
    warnDeprecatedName(oldName, newName);
    return legacy;
  }
  return undefined;
}

/** Log once per process that both names were set and the new one won. Returns true the first time. */
export function warnBothNamesSet(oldName: string, newName: string): boolean {
  const key = `${oldName}+${newName}`;
  if (issued.has(key)) return false;
  issued.add(key);
  logger.warn(`DEPRECATED: both '${newName}' and the old '${oldName}' are set; using '${newName}' and ignoring '${oldName}'.`);
  return true;
}

/** TERRY_SECURE_TOKEN, falling back to the deprecated JARVIS_SECURE_TOKEN (with a warning). */
export function getTerrySecureToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return getEnvWithLegacy("TERRY_SECURE_TOKEN", "JARVIS_SECURE_TOKEN", env);
}

/** Deprecated names used so far in this process (for tests and diagnostics). */
export function deprecatedNamesUsed(): string[] {
  return [...issued];
}

export function resetDeprecationWarningsForTests(): void {
  issued.clear();
}
