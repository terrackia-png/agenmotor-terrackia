/**
 * Agenmotor's data directory and config file, with the legacy names as fallback (MAESTRO section 15, PR B).
 *
 * Lookup order: the directory that holds state.db first (~/.agenmotor if both do); if neither does,
 * ~/.agenmotor only when it holds a config file, otherwise the legacy ~/.automaton when that one does;
 * see resolveAgenmotorHome() for the case where neither holds data.
 * An empty ~/.agenmotor never hides an existing profile. Nothing here moves, copies or deletes user data: planHomeMigration()
 * only lists what a migration would copy, and running a real migration needs a separate order.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const AGENMOTOR_HOME_DIRNAME = ".agenmotor";
export const LEGACY_HOME_DIRNAME = ".automaton";
export const AGENMOTOR_CONFIG_FILENAME = "agenmotor.json";
export const LEGACY_CONFIG_FILENAME = "automaton.json";

/** Home directory used by the runtime: HOME first (tests and temp profiles), then the OS home. */
export function homeBase(env: NodeJS.ProcessEnv = process.env): string {
  return env.HOME || os.homedir();
}

export const STATE_DB_FILENAME = "state.db";
const DATA_FILES = [STATE_DB_FILENAME, AGENMOTOR_CONFIG_FILENAME, LEGACY_CONFIG_FILENAME];

/** A data directory holds data when it has state.db or a config file (agenmotor.json or automaton.json). */
export function hasAgenmotorData(dir: string): boolean {
  return DATA_FILES.some((file) => fs.existsSync(path.join(dir, file)));
}

/**
 * Data directory to use:
 * 1. the directory that holds state.db (~/.agenmotor if both do): a config file alone never wins
 *    over the directory that has the database;
 * 2. neither holds state.db: ~/.agenmotor if it holds a config file;
 * 3. else the legacy ~/.automaton if it holds a config file;
 * 4. neither holds data: the directory that already has wallet.json, so no new wallet is generated
 *    (~/.agenmotor if both have one);
 * 5. else the legacy ~/.automaton if it exists; else ~/.agenmotor (fresh install).
 */
export function resolveAgenmotorHome(home: string = homeBase()): string {
  const primary = path.join(home, AGENMOTOR_HOME_DIRNAME);
  const legacy = path.join(home, LEGACY_HOME_DIRNAME);
  if (fs.existsSync(path.join(primary, STATE_DB_FILENAME))) return primary;
  if (fs.existsSync(path.join(legacy, STATE_DB_FILENAME))) return legacy;
  if (hasAgenmotorData(primary)) return primary;
  if (hasAgenmotorData(legacy)) return legacy;
  if (fs.existsSync(path.join(primary, "wallet.json"))) return primary;
  if (fs.existsSync(legacy)) return legacy;
  return primary;
}

const DATA_DIR_PREFIX = /^~[\\/]\.(agenmotor|automaton)(?=$|[\\/])/;

/**
 * Expands "~" paths. "~/.agenmotor/..." and the legacy "~/.automaton/..." both point to the resolved
 * data directory, so configs written before the rename keep working. Other "~/..." paths go to home.
 */
export function expandHomePath(p: string, home: string = homeBase()): string {
  const match = DATA_DIR_PREFIX.exec(p);
  if (match) return path.join(resolveAgenmotorHome(home), p.slice(match[0].length));
  if (p === "~") return home;
  if (p.startsWith("~/") || p.startsWith("~\\")) return path.join(home, p.slice(2));
  return p;
}

/** agenmotor.json if it exists in dir, else the legacy automaton.json if it exists, else agenmotor.json. */
export function resolveConfigFile(dir: string): string {
  const primary = path.join(dir, AGENMOTOR_CONFIG_FILENAME);
  if (fs.existsSync(primary)) return primary;
  const legacy = path.join(dir, LEGACY_CONFIG_FILENAME);
  if (fs.existsSync(legacy)) return legacy;
  return primary;
}

export interface HomeMigrationPlan {
  source: string;
  target: string;
  /** Files that a migration would copy (relative to source). */
  copy: string[];
  /** Files skipped because the target already has them. */
  skip: string[];
  /** Why there is nothing to do, when that is the case. */
  note?: string;
}

/**
 * Lists what copying ~/.automaton into ~/.agenmotor would do. Read-only: it never writes, moves or
 * deletes anything. automaton.json would be copied as agenmotor.json.
 */
export function planHomeMigration(home: string = homeBase()): HomeMigrationPlan {
  const source = path.join(home, LEGACY_HOME_DIRNAME);
  const target = path.join(home, AGENMOTOR_HOME_DIRNAME);
  const plan: HomeMigrationPlan = { source, target, copy: [], skip: [] };
  if (!fs.existsSync(source)) {
    plan.note = `${source} does not exist: nothing to migrate.`;
    return plan;
  }
  const walk = (rel: string): void => {
    for (const entry of fs.readdirSync(path.join(source, rel), { withFileTypes: true })) {
      const relPath = rel ? path.join(rel, entry.name) : entry.name;
      if (entry.isDirectory()) { walk(relPath); continue; }
      const targetRel = relPath === LEGACY_CONFIG_FILENAME ? AGENMOTOR_CONFIG_FILENAME : relPath;
      (fs.existsSync(path.join(target, targetRel)) ? plan.skip : plan.copy).push(relPath);
    }
  };
  walk("");
  plan.copy.sort();
  plan.skip.sort();
  return plan;
}
