import { exec as execCb } from "node:child_process";
import { createHash } from "node:crypto";
import { ulid } from "ulid";
import { promises as fs } from "node:fs";
import path from "node:path";
import { isProtectedFile } from "../self-mod/code.js";
import type { Database } from "better-sqlite3";
import type { ModificationEntry } from "../types.js";

const WORKSPACE_ROOT = path.resolve(process.env.TERRACKIA_WORKSPACE_ROOT || process.cwd());
const MAX_LOCAL_FILE_BYTES = 100_000;
const MAX_LOCAL_COMMAND_TIMEOUT_MS = 5 * 60_000;

export type LocalWorkerExecutionScope = "local_analysis" | "local_read" | "local_write" | "external" | "financial";

export interface WorkspaceAuditStore {
  getRecentModifications(limit: number): Array<Pick<ModificationEntry, "timestamp">>;
  insertModification(entry: ModificationEntry): void;
}

export function createWorkspaceAuditStore(db: Database): WorkspaceAuditStore {
  // Keep isolated/local builder databases usable while matching the canonical schema.
  // On the main application database this is a no-op because CREATE_TABLES already created it.
  db.exec(`
    CREATE TABLE IF NOT EXISTS modifications (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      type TEXT NOT NULL,
      description TEXT NOT NULL,
      file_path TEXT,
      diff TEXT,
      reversible INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  return {
    getRecentModifications(limit) {
      const rows = db.prepare("SELECT timestamp FROM modifications ORDER BY timestamp DESC LIMIT ?")
        .all(limit) as Array<{ timestamp: string }>;
      return rows.reverse();
    },
    insertModification(entry) {
      db.prepare(`INSERT INTO modifications (id, timestamp, type, description, file_path, diff, reversible)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        entry.id, entry.timestamp, entry.type, entry.description,
        entry.filePath ?? null, entry.diff ?? null, entry.reversible ? 1 : 0,
      );
    },
  };
}

export function getLocalWorkerCapabilities(scope: LocalWorkerExecutionScope) {
  const localScope = scope === "local_analysis" || scope === "local_read" || scope === "local_write";
  return {
    canRunLocalCommands: localScope,
    canReadWorkspace: true,
    canWriteWorkspace: scope === "local_write",
  };
}

const SAFE_LOCAL_COMMANDS = [
  /^(pwd|ls|ls -la|git status|git status --short|git diff --check|git diff --stat|pnpm run typecheck|pnpm run build|pnpm exec tsc --noEmit|npm run build|npm --prefix apps\/terrackia-base44 run build|node --check apps\/terrackia-base44\/bridge\/server\.mjs)$/,
  /^ls [A-Za-z0-9_./-]+$/,
  /^git log -[1-9][0-9]? --oneline$/,
  /^node --check [A-Za-z0-9_./-]+\.(mjs|cjs|js)$/,
];

export function validateLocalWorkerCommand(command: string): string {
  const normalized = command.trim().replace(/\s+/g, " ");
  if (normalized.length > 400 || !SAFE_LOCAL_COMMANDS.some((pattern) => pattern.test(normalized))) {
    throw new Error("Blocked: LOCAL_COMMAND_BLOCKED: command is outside the local development allowlist");
  }
  const inspectedPath = normalized.match(/^(?:ls|node --check) ([A-Za-z0-9_./-]+)$/)?.[1];
  if (inspectedPath) {
    const target = path.resolve(WORKSPACE_ROOT, inspectedPath);
    if (!isInsideWorkspace(target) || isSensitiveLocalPath(target)) {
      throw new Error("Blocked: LOCAL_COMMAND_BLOCKED: inspection path is outside the safe workspace");
    }
  }
  return normalized;
}

function isInsideWorkspace(target: string): boolean {
  const relative = path.relative(WORKSPACE_ROOT, target);
  return relative === "" || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
}

function isSensitiveLocalPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  const parts = normalized.split("/");
  const base = parts[parts.length - 1] || "";
  return [".env", "wallet.json", "config.json", "automaton.json", ".npmrc", ".yarnrc.yml"].includes(base)
    || base.endsWith(".key")
    || base.endsWith(".pem")
    || base.startsWith("private-key")
    || parts.some((part) => [".ssh", ".gnupg", ".gpg", ".aws", ".azure", ".gcloud", ".kube", ".docker", ".git", "node_modules"].includes(part));
}

function resolveWorkspacePath(filePath: string): string {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new Error("Blocked: WORKSPACE_PATH_INVALID: file path is required");
  }
  const resolved = path.resolve(WORKSPACE_ROOT, filePath);
  if (!isInsideWorkspace(resolved)) {
    throw new Error("Blocked: WORKSPACE_PATH_BLOCKED: path escapes the configured workspace");
  }
  return resolved;
}

async function verifyExistingPath(resolved: string): Promise<string> {
  const stat = await fs.lstat(resolved);
  if (stat.isSymbolicLink()) {
    throw new Error("Blocked: WORKSPACE_SYMLINK_BLOCKED: symbolic links are not writable or readable by workers");
  }
  const real = await fs.realpath(resolved);
  if (!isInsideWorkspace(real)) {
    throw new Error("Blocked: WORKSPACE_PATH_BLOCKED: resolved path escapes the configured workspace");
  }
  return real;
}

export async function runSafeLocalCommand(command: string, timeoutMs = 30_000): Promise<{ stdout: string; stderr: string }> {
  const safeCommand = validateLocalWorkerCommand(command);

  // "ls <path>" is part of the builder's verification contract. Implement this
  // narrow form with Node's filesystem APIs so it behaves identically on
  // Windows and POSIX instead of depending on the host shell's command names.
  const fileInspection = safeCommand.match(/^ls ([A-Za-z0-9_./-]+)$/);
  if (fileInspection) {
    const resolved = resolveWorkspacePath(fileInspection[1]);
    const real = await verifyExistingPath(resolved);
    const stat = await fs.stat(real);
    const kind = stat.isFile() ? "file" : stat.isDirectory() ? "directory" : "filesystem entry";
    return { stdout: `Verified ${kind} exists: ${fileInspection[1]}`, stderr: "" };
  }

  const boundedTimeout = Math.min(Math.max(Number(timeoutMs) || 30_000, 1_000), MAX_LOCAL_COMMAND_TIMEOUT_MS);
  return new Promise((resolve, reject) => {
    execCb(safeCommand, { cwd: WORKSPACE_ROOT, timeout: boundedTimeout, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        reject(error);
        return;
      }
      resolve({ stdout: stdout ?? "", stderr: stderr ?? "" });
    });
  });
}

export async function writeWorkspaceFile(filePath: string, content: string, auditStore: WorkspaceAuditStore, reason = "Local agent workspace edit"): Promise<void> {
  if (typeof content !== "string" || Buffer.byteLength(content, "utf8") > MAX_LOCAL_FILE_BYTES) {
    throw new Error("Blocked: WORKSPACE_WRITE_LIMIT: file content exceeds 100 KB");
  }
  const resolved = resolveWorkspacePath(filePath);
  const protectedBuildFiles = new Set(["pnpm-lock.yaml", "pnpm-workspace.yaml", "package-lock.json", "yarn.lock", "bun.lock", "bun.lockb", ".npmrc", ".yarnrc.yml", "tsconfig.json", "vite.config.ts", "vite.config.js", "vite.config.mjs", "vite.config.cjs", "postcss.config.js", "postcss.config.cjs", "tailwind.config.js", "tailwind.config.ts", "babel.config.js", "babel.config.cjs", "webpack.config.js", "rollup.config.js", "next.config.js", "next.config.mjs"]);
  const basename = path.basename(resolved).toLowerCase();
  if (isProtectedFile(resolved) || isSensitiveLocalPath(resolved) || protectedBuildFiles.has(basename)) {
    throw new Error("Blocked: WORKSPACE_WRITE_BLOCKED: target is a protected or sensitive file");
  }

  let ancestor = path.dirname(resolved);
  while (true) {
    try {
      const realAncestor = await fs.realpath(ancestor);
      if (!isInsideWorkspace(realAncestor)) {
        throw new Error("Blocked: WORKSPACE_PATH_BLOCKED: parent resolves outside workspace");
      }
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = path.dirname(ancestor);
      if (parent === ancestor) throw error;
      ancestor = parent;
    }
  }

  await fs.mkdir(path.dirname(resolved), { recursive: true });
  const realParent = await fs.realpath(path.dirname(resolved));
  if (!isInsideWorkspace(realParent)) {
    throw new Error("Blocked: WORKSPACE_PATH_BLOCKED: parent resolves outside workspace");
  }
  const recent = auditStore.getRecentModifications(20);
  if (recent.length >= 20 && new Date(recent[0].timestamp).getTime() > Date.now() - 60 * 60 * 1000) {
    throw new Error("Blocked: WORKSPACE_RATE_LIMIT: maximum 20 local code writes per hour");
  }

  let previousContent: string | null = null;
  try {
    const realTarget = await verifyExistingPath(resolved);
    previousContent = await fs.readFile(realTarget, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (previousContent === content) return;

  await fs.writeFile(resolved, content, { encoding: "utf8", mode: 0o600 });
  try {
    const oldHash = previousContent === null ? "new-file" : createHash("sha256").update(previousContent).digest("hex");
    const newHash = createHash("sha256").update(content).digest("hex");
    const entry: ModificationEntry = {
      id: ulid(),
      timestamp: new Date().toISOString(),
      type: "code_edit",
      description: reason.slice(0, 300),
      filePath: resolved,
      diff: oldHash + " -> " + newHash + " (" + Buffer.byteLength(content, "utf8") + " bytes)",
      reversible: false,
    };
    auditStore.insertModification(entry);
  } catch {
    try {
      if (previousContent === null) {
        await fs.unlink(resolved);
      } else {
        await fs.writeFile(resolved, previousContent, "utf8");
      }
    } catch {
      throw new Error("Blocked: WORKSPACE_AUDIT_FAILED: audit insert and rollback both failed; inspect the workspace before retrying");
    }
    throw new Error("Blocked: WORKSPACE_AUDIT_FAILED: local write rolled back because the audit log could not be recorded");
  }
}

export async function readWorkspaceFile(filePath: string): Promise<string> {
  const resolved = resolveWorkspacePath(filePath);
  if (isSensitiveLocalPath(resolved)) {
    throw new Error("Blocked: WORKSPACE_READ_BLOCKED: sensitive files are not available to workers");
  }
  const real = await verifyExistingPath(resolved);
  return fs.readFile(real, "utf8");
}
