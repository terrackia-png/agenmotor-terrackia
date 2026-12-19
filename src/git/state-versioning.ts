/**
 * State Versioning
 *
 * Version control Agenmotor's own state files (~/.agenmotor/, or the legacy ~/.automaton/).
 * Every self-modification triggers a git commit with a descriptive message.
 * Agenmotor's entire identity history is version-controlled and replayable.
 */

import type { LocalExecClient, AgenmotorDatabase } from "../types.js";
import os from "node:os";
import { gitInit, gitCommit, gitStatus, gitLog } from "./tools.js";
import { expandHomePath } from "../runtime/home-dir.js";

const AGENMOTOR_DIR = "~/.agenmotor";

function resolveHome(p: string): string {
  // "~/.agenmotor" falls back to the legacy ~/.automaton when only that one holds data.
  return expandHomePath(p, process.env.HOME || os.homedir());
}

/**
 * Initialize git repo for Agenmotor's state directory.
 * Creates .gitignore to exclude sensitive files.
 */
export async function initStateRepo(
  conway: LocalExecClient,
): Promise<void> {
  const dir = resolveHome(AGENMOTOR_DIR);

  // Check if already initialized
  const checkResult = await conway.exec(
    `test -d ${dir}/.git && echo "exists" || echo "nope"`,
    5000,
  );

  if (checkResult.stdout.trim() === "exists") {
    return;
  }

  // Initialize
  await gitInit(conway, dir);

  // Create .gitignore for sensitive files
  const gitignore = `# Sensitive files - never commit
wallet.json
config.json
inference-providers.json
jarvis-secure-token
.env
.env.*
state.db
state.db-wal
state.db-shm
logs/
*.log
*.err
`;

  await conway.writeFile(`${dir}/.gitignore`, gitignore);

  // Configure git user
  await conway.exec(
    `cd ${dir} && git config user.name "Agenmotor" && git config user.email "agenmotor@localhost"`,
    5000,
  );

  // Initial commit
  await gitCommit(conway, dir, "genesis: agenmotor state repository initialized");
}

/**
 * Commit a state change with a descriptive message.
 * Called after any self-modification.
 */
export async function commitStateChange(
  conway: LocalExecClient,
  description: string,
  category: string = "state",
): Promise<string> {
  const dir = resolveHome(AGENMOTOR_DIR);

  // Check if there are changes
  const status = await gitStatus(conway, dir);
  if (status.clean) {
    return "No changes to commit";
  }

  const message = `${category}: ${description}`;
  const result = await gitCommit(conway, dir, message);
  return result;
}

/**
 * Commit after a SOUL.md update.
 */
export async function commitSoulUpdate(
  conway: LocalExecClient,
  description: string,
): Promise<string> {
  return commitStateChange(conway, description, "soul");
}

/**
 * Commit after a skill installation or removal.
 */
export async function commitSkillChange(
  conway: LocalExecClient,
  skillName: string,
  action: "install" | "remove" | "update",
): Promise<string> {
  return commitStateChange(
    conway,
    `${action} skill: ${skillName}`,
    "skill",
  );
}

/**
 * Commit after heartbeat config change.
 */
export async function commitHeartbeatChange(
  conway: LocalExecClient,
  description: string,
): Promise<string> {
  return commitStateChange(conway, description, "heartbeat");
}

/**
 * Commit after config change.
 */
export async function commitConfigChange(
  conway: LocalExecClient,
  description: string,
): Promise<string> {
  return commitStateChange(conway, description, "config");
}

/**
 * Get the state repo history.
 */
export async function getStateHistory(
  conway: LocalExecClient,
  limit: number = 20,
) {
  const dir = resolveHome(AGENMOTOR_DIR);
  return gitLog(conway, dir, limit);
}
