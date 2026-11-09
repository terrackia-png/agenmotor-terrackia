import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";

export type WorkerFileMode = "read" | "write";

export interface SafeWorkerCommand {
  executable: string;
  args: string[];
}

const SAFE_COMMANDS: Record<string, SafeWorkerCommand> = {
  "node --version": { executable: "node", args: ["--version"] },
  "pnpm --version": { executable: "pnpm", args: ["--version"] },
  "pnpm typecheck": { executable: "pnpm", args: ["typecheck"] },
  "git status --short": { executable: "git", args: ["status", "--short"] },
  "git diff --check": { executable: "git", args: ["diff", "--check"] },
  "git diff --stat": { executable: "git", args: ["diff", "--stat"] },
  "git log -5 --oneline": { executable: "git", args: ["log", "-5", "--oneline"] },
  "git branch --show-current": { executable: "git", args: ["branch", "--show-current"] },
};

const ACCESSIBLE_ROOTS = new Set(["src", "docs", "scripts"]);
const WRITABLE_ROOTS = new Set(["src", "docs"]);
const PROTECTED_WRITE_SEGMENTS = new Set(["identity", "conway", "heartbeat", "social", "policy-rules", "runtime", "state", "agent", "orchestration", "assistant", "inference", "observability", "tools", "auth", "security"]);
const PROTECTED_WRITE_FILES = new Set(["index.ts", "types.ts", "config.ts", "tools.ts", "loop.ts", "policy-engine.ts", "injection-defense.ts", "spend-tracker.ts", "gateway.ts", "jarvis-bridge.ts", "local-mode.ts", "local-worker.ts", "local-worker-security.ts", "orchestrator.ts", "task-graph.ts", "simple-tracker.ts", "database.ts", "schema.ts", "provider-registry.ts", "inference-client.ts"]);
const BLOCKED_SEGMENTS = new Set([".git", ".automaton", "node_modules", ".ssh", ".gnupg", "__tests__", "test", "tests"]);

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function isProtectedWritePath(relativePath: string): boolean {
  const segments = relativePath.split(path.sep).filter(Boolean);
  return segments.some((segment) => PROTECTED_WRITE_SEGMENTS.has(segment.toLowerCase()))
    || PROTECTED_WRITE_FILES.has(path.basename(relativePath).toLowerCase());
}

function isSensitivePath(relativePath: string): boolean {
  const segments = relativePath.split(/[\\/]+/).filter(Boolean);
  if (segments.some((segment) => BLOCKED_SEGMENTS.has(segment.toLowerCase()))) return true;
  if (segments.some((segment) => /\.(?:test|spec)\.[^.]+$/i.test(segment))) return true;
  return segments.some((segment) =>
    /^(?:\.env(?:\..*)?|.*(?:^|[._-])(?:wallet|secret|token|credential|credentials)(?:[._-].*)?|.*\.(?:pem|key|p12|pfx))$/i.test(segment)
    || /^(?:state|wallet)\.db$/i.test(segment),
  );
}

export function resolveSafeWorkerCommand(command: string): SafeWorkerCommand | null {
  const normalized = typeof command === "string" ? command.trim() : "";
  const match = SAFE_COMMANDS[normalized];
  return match ? { executable: match.executable, args: [...match.args] } : null;
}

export async function resolveWorkerFilePath(
  workspaceRoot: string,
  requestedPath: string,
  mode: WorkerFileMode,
): Promise<string> {
  if (typeof requestedPath !== "string" || requestedPath.length === 0 || requestedPath.length > 240 || requestedPath.includes("\0")) {
    throw new Error("Blocked: invalid workspace path");
  }
  if (path.isAbsolute(requestedPath) || path.win32.isAbsolute(requestedPath)) {
    throw new Error("Blocked: absolute paths are not allowed");
  }

  const normalized = path.normalize(requestedPath);
  const segments = normalized.split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0 || segments.some((segment) => segment === ".." || segment === ".")) {
    throw new Error("Blocked: path traversal is not allowed");
  }
  if (!ACCESSIBLE_ROOTS.has(segments[0])) {
    throw new Error("Blocked: workers may access only src, docs, and scripts");
  }
  if (mode === "write" && !WRITABLE_ROOTS.has(segments[0])) {
    throw new Error("Blocked: workers may write only under src and docs");
  }
  if (isSensitivePath(normalized)) {
    throw new Error("Blocked: sensitive workspace paths are not accessible");
  }
  if (mode === "write" && isProtectedWritePath(normalized)) {
    throw new Error("Blocked: security-critical runtime files are read-only to workers");
  }

  const root = await fs.realpath(workspaceRoot);
  const candidate = path.resolve(root, normalized);
  if (!isInside(root, candidate) || candidate === root) {
    throw new Error("Blocked: path is outside the workspace");
  }

  if (mode === "read") {
    const resolved = await fs.realpath(candidate);
    const resolvedRelative = path.relative(root, resolved);
    if (!isInside(root, resolved) || resolved === root || isSensitivePath(resolvedRelative)) {
      throw new Error("Blocked: read path escapes the workspace or targets sensitive data");
    }
    const stat = await fs.stat(resolved);
    if (!stat.isFile()) throw new Error("Blocked: only regular files can be read");
    return resolved;
  }

  // Validate the nearest existing ancestor before creating missing directories.
  let ancestor = path.dirname(candidate);
  while (true) {
    try {
      const realAncestor = await fs.realpath(ancestor);
      if (!isInside(root, realAncestor)) {
        throw new Error("Blocked: write path escapes the workspace");
      }
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = path.dirname(ancestor);
      if (parent === ancestor) throw new Error("Blocked: cannot resolve workspace parent");
      ancestor = parent;
    }
  }

  await fs.mkdir(path.dirname(candidate), { recursive: true });
  const realParent = await fs.realpath(path.dirname(candidate));
  if (!isInside(root, realParent) || isSensitivePath(path.relative(root, realParent)) || isProtectedWritePath(path.relative(root, realParent))) {
    throw new Error("Blocked: write path escapes the workspace or targets a protected folder");
  }

  try {
    const existing = await fs.realpath(candidate);
    const existingRelative = path.relative(root, existing);
    if (!isInside(root, existing) || existing === root || isSensitivePath(existingRelative) || isProtectedWritePath(existingRelative)) {
      throw new Error("Blocked: write target escapes the workspace or targets sensitive data");
    }
    const stat = await fs.stat(existing);
    if (!stat.isFile()) throw new Error("Blocked: only regular files can be overwritten");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  return candidate;
}

export async function readWorkerFile(workspaceRoot: string, requestedPath: string): Promise<string> {
  const resolved = await resolveWorkerFilePath(workspaceRoot, requestedPath, "read");
  return fs.readFile(resolved, "utf8");
}

export async function writeWorkerFile(
  workspaceRoot: string,
  requestedPath: string,
  content: string,
): Promise<void> {
  if (typeof content !== "string" || Buffer.byteLength(content, "utf8") > 1_000_000) {
    throw new Error("Blocked: file content must be text smaller than 1 MB");
  }
  const resolved = await resolveWorkerFilePath(workspaceRoot, requestedPath, "write");
  await fs.writeFile(resolved, content, { encoding: "utf8", flag: "w" });
}

export async function executeSafeWorkerCommand(
  command: string,
  timeoutMs = 30_000,
  cwd = process.cwd(),
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const safeCommand = resolveSafeWorkerCommand(command);
  if (!safeCommand) {
    throw new Error("Blocked: command is not in the local worker allowlist");
  }

  const timeout = Number.isFinite(timeoutMs) ? Math.max(1_000, Math.min(Math.floor(timeoutMs), 120_000)) : 30_000;
  return new Promise((resolve, reject) => {
    const executable = process.platform === "win32" ? "cmd.exe" : safeCommand.executable;
    const args = process.platform === "win32"
      ? ["/d", "/s", "/c", [safeCommand.executable, ...safeCommand.args].join(" ")]
      : safeCommand.args;
    execFile(executable, args, {
      cwd,
      timeout,
      windowsHide: true,
      maxBuffer: 1_000_000,
      shell: false,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", CI: "1" },
    }, (error, stdout, stderr) => {
      const errorCode = (error as NodeJS.ErrnoException | null)?.code;
      const exitCode = typeof errorCode === "number" ? errorCode : error ? 1 : 0;
      if (error && !stdout && !stderr && typeof errorCode !== "number") {
        reject(error);
        return;
      }
      resolve({ stdout: stdout ?? "", stderr: stderr || (error ? error.message : ""), exitCode });
    });
  });
}
