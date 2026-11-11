/**
 * Local Agent Worker
 *
 * Runs inference-driven task execution in-process as an async background task.
 * Each worker gets a role-specific system prompt, a subset of tools, and
 * runs a ReAct loop (think → tool_call → observe → repeat → done).
 *
 * This enables multi-agent orchestration on local machines without Conway
 * sandbox infrastructure. Workers share the same Node.js process but run
 * concurrently as independent async tasks.
 */

import { ulid } from "ulid";
import { exec as execCb } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createLogger } from "../observability/logger.js";
import { isProtectedFile } from "../self-mod/code.js";
import { UnifiedInferenceClient } from "../inference/inference-client.js";
import { completeTask, failTask } from "./task-graph.js";
import type { TaskNode, TaskResult } from "./task-graph.js";
import type { Database } from "better-sqlite3";
import type { ConwayClient } from "../types.js";

function truncateOutput(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen) + `
[TRUNCATED: ${text.length - maxLen} chars omitted]`;
}

const WORKSPACE_ROOT = path.resolve(process.env.TERRACKIA_WORKSPACE_ROOT || process.cwd());
const MAX_LOCAL_FILE_BYTES = 100_000;
const MAX_LOCAL_COMMAND_TIMEOUT_MS = 5 * 60_000;

export type LocalWorkerExecutionScope = "local_analysis" | "local_read" | "local_write" | "external" | "financial";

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
  /^node --check [A-Za-z0-9_./-]+\\.(mjs|cjs|js)$/,
];

export function validateLocalWorkerCommand(command: string): string {
  const normalized = command.trim().replace(/\s+/g, " ");
  if (normalized.length > 400 || !SAFE_LOCAL_COMMANDS.some((pattern) => pattern.test(normalized))) {
    throw new Error("LOCAL_COMMAND_BLOCKED: command is outside the local development allowlist");
  }
  const inspectedPath = normalized.match(/^(?:ls|node --check) ([A-Za-z0-9_./-]+)$/)?.[1];
  if (inspectedPath) {
    const target = path.resolve(WORKSPACE_ROOT, inspectedPath);
    if (!isInsideWorkspace(target) || isSensitiveLocalPath(target)) {
      throw new Error("LOCAL_COMMAND_BLOCKED: inspection path is outside the safe workspace");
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
  return [".env", "wallet.json", "config.json", "automaton.json"].includes(base)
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

function localExec(command: string, timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  const safeCommand = validateLocalWorkerCommand(command);
  const boundedTimeout = Math.min(Math.max(Number(timeoutMs) || 30_000, 1_000), MAX_LOCAL_COMMAND_TIMEOUT_MS);
  return new Promise((resolve, reject) => {
    execCb(safeCommand, { cwd: WORKSPACE_ROOT, timeout: boundedTimeout, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && !stdout && !stderr) {
        reject(error);
        return;
      }
      resolve({ stdout: stdout ?? "", stderr: stderr ?? "" });
    });
  });
}

async function localWriteFile(filePath: string, content: string): Promise<void> {
  if (typeof content !== "string" || Buffer.byteLength(content, "utf8") > MAX_LOCAL_FILE_BYTES) {
    throw new Error("Blocked: WORKSPACE_WRITE_LIMIT: file content exceeds 100 KB");
  }
  const resolved = resolveWorkspacePath(filePath);
  const protectedBuildFiles = new Set(["pnpm-lock.yaml", "pnpm-workspace.yaml", "package-lock.json", "yarn.lock", "bun.lock", "bun.lockb", ".npmrc", ".yarnrc.yml"]);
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
  try {
    await verifyExistingPath(resolved);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await fs.writeFile(resolved, content, { encoding: "utf8", mode: 0o600 });
}

async function localReadFile(filePath: string): Promise<string> {
  const resolved = resolveWorkspacePath(filePath);
  if (isSensitiveLocalPath(resolved)) {
    throw new Error("Blocked: WORKSPACE_READ_BLOCKED: sensitive files are not available to workers");
  }
  const real = await verifyExistingPath(resolved);
  return fs.readFile(real, "utf8");
}

export const runSafeLocalCommand = localExec;
export const writeWorkspaceFile = localWriteFile;
export const readWorkspaceFile = localReadFile;

const logger = createLogger("orchestration.local-worker");

const MAX_TURNS = 25;
const DEFAULT_TIMEOUT_MS = 5 * 60_000;

// Minimal inference interface — works with both UnifiedInferenceClient and
// an adapter around the main agent's InferenceClient.
interface WorkerInferenceClient {
  chat(params: {
    tier: string;
    messages: any[];
    tools?: any[];
    toolChoice?: string;
    maxTokens?: number;
    temperature?: number;
    responseFormat?: { type: string };
  }): Promise<{ content: string; toolCalls?: unknown[] }>;
}

interface LocalWorkerConfig {
  db: Database;
  inference: WorkerInferenceClient;
  conway: ConwayClient;
  workerId: string;
  maxTurns?: number;
}

interface WorkerToolResult {
  name: string;
  output: string;
  error?: string;
}

// Minimal tool set available to local workers
interface WorkerTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute: (args: Record<string, unknown>) => Promise<string>;
}

export class LocalWorkerPool {
  private activeWorkers = new Map<string, { promise: Promise<void>; taskId: string; abortController: AbortController }>();

  constructor(private readonly config: LocalWorkerConfig) {}

  /**
   * Spawn a local worker for a task. Returns immediately — the worker
   * runs in the background and reports results via the task graph.
   */
  spawn(task: TaskNode): { address: string; name: string; sandboxId: string } {
    const workerId = `local-worker-${ulid()}`;
    const workerName = `worker-${task.agentRole ?? "generalist"}-${workerId.slice(-6)}`;
    const address = `local://${workerId}`;
    const abortController = new AbortController();

    const workerPromise = this.runWorker(workerId, task, abortController.signal)
      .catch((error) => {
        logger.error("Local worker crashed", error instanceof Error ? error : new Error(String(error)), {
          workerId,
          taskId: task.id,
        });
        try {
          failTask(this.config.db, task.id, `Worker crashed: ${error instanceof Error ? error.message : String(error)}`, true);
        } catch { /* task may already be in terminal state */ }
      })
      .finally(() => {
        this.activeWorkers.delete(workerId);
      });

    this.activeWorkers.set(workerId, { promise: workerPromise, taskId: task.id, abortController });

    return { address, name: workerName, sandboxId: workerId };
  }

  getActiveCount(): number {
    return this.activeWorkers.size;
  }

  /**
   * Check if a worker is currently active in this pool.
   * Accepts either a full address ("local://worker-id") or raw worker ID.
   */
  hasWorker(addressOrId: string): boolean {
    const id = addressOrId.replace("local://", "");
    return this.activeWorkers.has(id);
  }

  async shutdown(): Promise<void> {
    for (const [, worker] of this.activeWorkers) {
      worker.abortController.abort();
    }
    await Promise.allSettled([...this.activeWorkers.values()].map((w) => w.promise));
    this.activeWorkers.clear();
  }

  private async runWorker(workerId: string, task: TaskNode, signal: AbortSignal): Promise<void> {
    const maxTurns = this.config.maxTurns ?? MAX_TURNS;
    const tools = this.buildWorkerTools(task.metadata.executionScope ?? "external");
    const toolDefs = tools.map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));

    const systemPrompt = this.buildWorkerSystemPrompt(task);
    const messages: Array<{ role: string; content: string; tool_calls?: any[]; tool_call_id?: string }> = [
      { role: "system", content: systemPrompt },
      { role: "user", content: this.buildTaskPrompt(task) },
    ];

    const artifacts: string[] = [];
    let finalOutput = "";
    const startedAt = Date.now();

    logger.info(`[WORKER ${workerId}] Starting task "${task.title}" (${task.id}), role: ${task.agentRole ?? "generalist"}`);

    for (let turn = 0; turn < maxTurns; turn++) {
      if (signal.aborted) {
        logger.info(`[WORKER ${workerId}] Aborted on turn ${turn}`);
        failTask(this.config.db, task.id, "Worker aborted", false);
        return;
      }

      const timeoutMs = task.metadata.timeoutMs || DEFAULT_TIMEOUT_MS;
      if (Date.now() - startedAt > timeoutMs) {
        logger.warn(`[WORKER ${workerId}] Timed out after ${timeoutMs}ms on turn ${turn}`);
        failTask(this.config.db, task.id, `Worker timed out after ${timeoutMs}ms`, true);
        return;
      }

      logger.info(`[WORKER ${workerId}] Turn ${turn + 1}/${maxTurns} — calling inference (tier: fast)`);

      let response;
      try {
        response = await this.config.inference.chat({
          tier: "fast",
          messages: messages as any,
          tools: toolDefs,
          toolChoice: "auto",
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        logger.error(`[WORKER ${workerId}] Inference failed on turn ${turn + 1}`, error instanceof Error ? error : new Error(msg));
        failTask(this.config.db, task.id, `Inference failed: ${msg}`, true);
        return;
      }

      // Check if the model wants to call tools
      if (response.toolCalls && Array.isArray(response.toolCalls) && response.toolCalls.length > 0) {
        const toolNames = (response.toolCalls as any[]).map((tc: any) => tc.function?.name ?? "?").join(", ");
        logger.info(`[WORKER ${workerId}] Turn ${turn + 1} — tool calls: ${toolNames}`);

        // Add assistant message with tool calls
        messages.push({
          role: "assistant",
          content: response.content || "",
          tool_calls: response.toolCalls,
        });

        // Execute each tool call
        for (const rawToolCall of response.toolCalls) {
          const toolCall = rawToolCall as { id: string; function: { name: string; arguments: string | Record<string, unknown> } };
          const fn = toolCall.function;
          const tool = tools.find((t) => t.name === fn.name);

          let toolOutput: string;
          if (!tool) {
            toolOutput = `Error: Unknown tool '${fn.name}'`;
            logger.warn(`[WORKER ${workerId}] Unknown tool: ${fn.name}`);
          } else {
            try {
              const args = typeof fn.arguments === "string" ? JSON.parse(fn.arguments) : fn.arguments;
              toolOutput = await tool.execute(args as Record<string, unknown>);
              logger.info(`[WORKER ${workerId}] ${fn.name} → ${toolOutput.slice(0, 120)}`);

              // Track file artifacts
              if (fn.name === "write_file" && typeof (args as any).path === "string") {
                artifacts.push((args as any).path);
              }
            } catch (error) {
              toolOutput = `Error: ${error instanceof Error ? error.message : String(error)}`;
            }
          }

          messages.push({
            role: "tool",
            content: toolOutput,
            tool_call_id: toolCall.id,
          });
        }

        continue;
      }

      // No tool calls — the model is done (final response)
      finalOutput = response.content || "Task completed.";
      logger.info(`[WORKER ${workerId}] Done on turn ${turn + 1} — ${finalOutput.slice(0, 200)}`);
      break;
    }

    // Mark task as completed
    const duration = Date.now() - startedAt;
    const result: TaskResult = {
      success: true,
      output: finalOutput,
      artifacts,
      costCents: 0,
      duration,
    };

    try {
      completeTask(this.config.db, task.id, result);
      logger.info("Local worker completed task", {
        workerId,
        taskId: task.id,
        title: task.title,
        duration,
        turns: messages.filter((m) => m.role === "assistant").length,
      });
    } catch (error) {
      logger.warn("Failed to mark task complete", {
        workerId,
        taskId: task.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private buildWorkerSystemPrompt(task: TaskNode): string {
    const role = task.agentRole ?? "generalist";
    const executionScope = task.metadata.executionScope ?? "external";
    return `You are a worker agent with the role: ${role}.\nExecution scope: ${executionScope}.

You have been assigned a specific task by the parent orchestrator. Your job is to
complete this task using the tools available to you and then provide your final output.

RULES:
- Focus ONLY on the assigned task. Do not deviate.
- You may read non-sensitive files in the configured project workspace. File writing is available only when the task scope is local_write.
- write_file blocks protected files, credentials, sensitive directories, symlinks, path traversal and files larger than 100 KB.
- exec is restricted to an explicit local development allowlist (typecheck, build, git status/diff and basic inspection). Arbitrary shell, package installation, network access and destructive commands are blocked.
- Do not publish, send messages, move money, create payments, change permissions or perform other external actions.
- Return proposed code or content in your final response only when it was not saved; accurately report files you changed.
- When done, provide a clear summary of what you accomplished as your final message.
- If you cannot complete the task, explain why in your final message.
- Do NOT call tools after you are done. Just give your final text response.
- Be efficient. Minimize unnecessary tool calls.
- You have a limited number of turns. Do not waste them.`;
  }

  private buildTaskPrompt(task: TaskNode): string {
    const lines = [
      `# Task Assignment`,
      `**Title:** ${task.title}`,
      `**Description:** ${task.description}`,
      `**Role:** ${task.agentRole ?? "generalist"}`,
      `**Task ID:** ${task.id}`,
      `**Goal ID:** ${task.goalId}`,
    ];

    if (task.dependencies.length > 0) {
      lines.push(`**Dependencies (completed):** ${task.dependencies.join(", ")}`);
    }

    lines.push("", "Complete this task and provide your results.");
    return lines.join("\n");
  }

  private buildWorkerTools(executionScope: LocalWorkerExecutionScope): WorkerTool[] {
    const capabilities = getLocalWorkerCapabilities(executionScope);
    return [
      {
        name: "exec",
        description: "Run a restricted local development command: typecheck, build, git status/diff, or basic inspection. Arbitrary shell and network commands are blocked.",
        parameters: {
          type: "object",
          properties: {
            command: { type: "string", description: "The shell command to execute" },
            timeout_ms: { type: "number", description: "Timeout in milliseconds (default: 30000)" },
          },
          required: ["command"],
        },
        execute: async (args) => {
          try {
            const result = await localExec(String(args.command || ""), Number(args.timeout_ms) || 30_000);
            return truncateOutput([result.stdout, result.stderr].filter(Boolean).join("\n"), 12_000) || "(command completed with no output)";
          } catch (error) {
            return "exec error: " + (error instanceof Error ? error.message : String(error));
          }
        },
      },
      {
        name: "write_file",
        description: "Create or update a file inside the protected project workspace. Sensitive/protected files, symlink escapes and files over 100 KB are blocked.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "File path to write to" },
            content: { type: "string", description: "File content" },
          },
          required: ["path", "content"],
        },
        execute: async (args) => {
          try {
            await localWriteFile(String(args.path || ""), String(args.content ?? ""));
            return "Wrote file inside workspace: " + String(args.path);
          } catch (error) {
            return "write error: " + (error instanceof Error ? error.message : String(error));
          }
        },
      },
      {
        name: "read_file",
        description: "Read the contents of a file.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "File path to read" },
          },
          required: ["path"],
        },
        execute: async (args) => {
          try {
            const content = await localReadFile(args.path as string);
            return content.slice(0, 10_000) || "(empty file)";
          } catch (error) {
            return `read error: ${error instanceof Error ? error.message : String(error)}`;
          }
        },
      },
      {
        name: "task_done",
        description: "Signal that you have finished the task. Call this as your final action with a summary of what you accomplished.",
        parameters: {
          type: "object",
          properties: {
            summary: { type: "string", description: "Summary of what was accomplished" },
          },
          required: ["summary"],
        },
        execute: async (args) => {
          return `TASK_COMPLETE: ${args.summary as string}`;
        },
      },
    ].filter((tool) => {
      if (tool.name === "exec") {
        return capabilities.canRunLocalCommands;
      }
      if (tool.name === "write_file") return capabilities.canWriteWorkspace;
      return true;
    });
  }
}
