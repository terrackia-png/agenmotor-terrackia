import { access, link, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LocalWorkerPool,
  parseWorkerTemperature,
  ensureWorkspaceParentDirectories,
  ensureWorkspaceReadPathHasNoLinks,
  isProtectedWorkspaceWritePath,
  isSafeWorkspaceFileMetadata,
  writeWorkspaceFileSafely,
} from "../orchestration/local-worker.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

function createTask(id: string): any {
  return {
    id,
    title: "Lifecycle test",
    description: "Exercise worker lifecycle controls",
    goalId: "goal-test",
    agentRole: "generalist",
    dependencies: [],
    metadata: { timeoutMs: 30_000 },
  };
}

describe("LocalWorkerPool workspace write protection", () => {
  it.each([
    "src/orchestration/terry-bridge.ts",
    "src/orchestration/jarvis-bridge.ts",
    "src/agent/tool-authorization.ts",
    ".github/workflows/ci.yml",
    ".env.local",
    "keys/private-key.pem",
    "certs/client.key",
    "keys/private-key",
    "node_modules/vitest/index.js",
    "node_modules/.bin/vitest",
    ".pnpm/store/package/index.js",
    "dist/index.js",
    "build/runtime.js",
    "vendor/dependency.js",
    ".pnpmfile.cjs",
    "pnpm-workspace.yaml",
    "tsconfig.build.json",
    "vitest.config.mts",
    "vite.config.ts",
    "jest.config.js",
  ])("blocks protected path %s", (filePath) => {
    expect(isProtectedWorkspaceWritePath(filePath)).toBe(true);
  });

  it.each(["src/features/report.ts", "docs/key-rotation.md"])(
    "allows ordinary workspace path %s",
    (filePath) => {
      expect(isProtectedWorkspaceWritePath(filePath)).toBe(false);
    },
  );
});

describe("LocalWorkerPool filesystem confinement", () => {
  it("rejects hard-linked files before worker reads or writes", async () => {
    const directory = await mkdtemp(join(tmpdir(), "agenmotor-hardlink-"));
    try {
      const original = join(directory, "original.txt");
      const alias = join(directory, "workspace-alias.txt");
      await writeFile(original, "private data", { encoding: "utf8", mode: 0o600 });
      expect(isSafeWorkspaceFileMetadata(await lstat(original))).toBe(true);

      await link(original, alias);
      const linkedMetadata = await lstat(alias);
      expect(linkedMetadata.nlink).toBeGreaterThan(1);
      expect(isSafeWorkspaceFileMetadata(linkedMetadata)).toBe(false);
      await expect(ensureWorkspaceReadPathHasNoLinks(directory, alias)).rejects.toThrow(/non-hard-linked workspace file/i);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")("does not create directories through a symlinked workspace parent", async () => {
    const root = await mkdtemp(join(tmpdir(), "agenmotor-workspace-"));
    const outside = await mkdtemp(join(tmpdir(), "agenmotor-outside-"));
    try {
      await symlink(outside, join(root, "escape"), "dir");
      await expect(
        ensureWorkspaceParentDirectories(root, join(root, "escape", "created")),
      ).rejects.toThrow(/symbolic-link or non-directory workspace parent/i);
      await expect(access(join(outside, "created"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});

  it.skipIf(process.platform === "win32")("rejects symlinked files and parent directories before worker reads", async () => {
    const root = await mkdtemp(join(tmpdir(), "agenmotor-read-links-"));
    try {
      const targetDirectory = await mkdtemp(join(root, "target-"));
      const target = join(targetDirectory, "safe.txt");
      await writeFile(target, "safe workspace content", { encoding: "utf8" });
      const fileAlias = join(root, "file-alias.txt");
      const directoryAlias = join(root, "directory-alias");
      await symlink(target, fileAlias);
      await symlink(targetDirectory, directoryAlias, "dir");

      await expect(ensureWorkspaceReadPathHasNoLinks(root, target)).resolves.toBeUndefined();
      await expect(ensureWorkspaceReadPathHasNoLinks(root, fileAlias)).rejects.toThrow(/symbolic-link workspace reads/i);
      await expect(
        ensureWorkspaceReadPathHasNoLinks(root, join(directoryAlias, "safe.txt")),
      ).rejects.toThrow(/symbolic-link workspace reads/i);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

describe("LocalWorkerPool safe workspace writes", () => {
  it.skipIf(process.platform === "win32")("does not create files through a symlinked parent directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "agenmotor-write-parent-"));
    const outside = await mkdtemp(join(tmpdir(), "agenmotor-write-parent-outside-"));
    try {
      await symlink(outside, join(root, "escape"), "dir");
      await expect(
        writeWorkspaceFileSafely(root, join(root, "escape", "created.txt"), "blocked"),
      ).rejects.toThrow();
      await expect(access(join(outside, "created.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== "win32")("rejects Windows junction parents before creating files", async () => {
    const root = await mkdtemp(join(tmpdir(), "agenmotor-write-junction-"));
    const outside = await mkdtemp(join(tmpdir(), "agenmotor-write-junction-outside-"));
    try {
      await symlink(outside, join(root, "escape"), "junction");
      await expect(writeWorkspaceFileSafely(root, join(root, "escape", "created.txt"), "blocked")).rejects.toThrow(/symbolic links, junctions, and reparse points|resolves through a junction/i);
      await expect(access(join(outside, "created.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform !== "linux")("rejects a FIFO without blocking while opening it", async () => {
    const root = await mkdtemp(join(tmpdir(), "agenmotor-write-fifo-"));
    try {
      const fifo = join(root, "named-pipe");
      execFileSync("mkfifo", [fifo]);
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await expect(Promise.race([
          writeWorkspaceFileSafely(root, fifo, "must not be written"),
          new Promise<never>((_resolve, reject) => {
            timeout = setTimeout(() => reject(new Error("FIFO write authorization timed out")), 2_000);
          }),
        ])).rejects.toThrow();
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("writes existing regular files through the validated file handle", async () => {
    const root = await mkdtemp(join(tmpdir(), "agenmotor-safe-write-"));
    try {
      const target = join(root, "report.txt");
      await writeFile(target, "before", { encoding: "utf8" });
      await writeWorkspaceFileSafely(root, target, "after");
      expect(await readFile(target, "utf8")).toBe("after");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")("does not overwrite a symlink target", async () => {
    const root = await mkdtemp(join(tmpdir(), "agenmotor-write-symlink-"));
    const outside = await mkdtemp(join(tmpdir(), "agenmotor-write-outside-"));
    try {
      const target = join(outside, "private.txt");
      const alias = join(root, "alias.txt");
      await writeFile(target, "private", { encoding: "utf8" });
      await symlink(target, alias);
      await expect(writeWorkspaceFileSafely(root, alias, "overwritten")).rejects.toThrow();
      expect(await readFile(target, "utf8")).toBe("private");
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("rejects path traversal outside the workspace", async () => {
    const root = await mkdtemp(join(tmpdir(), "agenmotor-traversal-"));
    const outside = await mkdtemp(join(tmpdir(), "agenmotor-traversal-outside-"));
    try {
      const escaped = join(outside, "escaped.txt");
      await expect(writeWorkspaceFileSafely(root, escaped, "blocked")).rejects.toThrow(/outside the workspace/i);
      await expect(access(escaped)).rejects.toMatchObject({ code: "ENOENT" });
    } finally { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
  });

  it.skipIf(process.platform !== "win32")("accepts case-insensitive paths for existing Windows workspace components", async () => {
    const root = await mkdtemp(join(tmpdir(), "agenmotor-win-case-"));
    try {
      const actualDirectory = join(root, "NestedDir");
      const actualFile = join(actualDirectory, "Report.txt");
      await mkdir(actualDirectory);
      await writeFile(actualFile, "before", { encoding: "utf8" });

      const differentlyCasedCandidate = join(root, "nesteddir", "REPORT.TXT");
      await writeWorkspaceFileSafely(root, differentlyCasedCandidate, "after");
      expect(await readFile(actualFile, "utf8")).toBe("after");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== "win32")("handles concurrent creation of the same Windows workspace directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "agenmotor-win-mkdir-race-"));
    try {
      await Promise.all(Array.from({ length: 8 }, (_, index) =>
        writeWorkspaceFileSafely(root, join(root, "shared", `worker-${index}.txt`), `worker-${index}`),
      ));
      for (let index = 0; index < 8; index += 1) {
        expect(await readFile(join(root, "shared", `worker-${index}.txt`), "utf8")).toBe(`worker-${index}`);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== "win32")("writes a nested Windows workspace file", async () => {
    const root = await mkdtemp(join(tmpdir(), "agenmotor-win-write-"));
    try { const target = join(root, "nested", "report.txt"); await writeWorkspaceFileSafely(root, target, "safe"); expect(await readFile(target, "utf8")).toBe("safe"); }
    finally { await rm(root, { recursive: true, force: true }); }
  });
  it("does not overwrite a hard-linked target", async () => {
    const root = await mkdtemp(join(tmpdir(), "agenmotor-write-hardlink-"));
    const outside = await mkdtemp(join(tmpdir(), "agenmotor-write-hardlink-outside-"));
    try {
      const target = join(outside, "private.txt");
      const alias = join(root, "alias.txt");
      await writeFile(target, "private", { encoding: "utf8" });
      await link(target, alias);
      await expect(writeWorkspaceFileSafely(root, alias, "overwritten")).rejects.toThrow(/non-hard-linked workspace file/i);
      expect(await readFile(target, "utf8")).toBe("private");
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

});

describe("LocalWorkerPool lifecycle", () => {
  it("bounds concurrency, exposes worker state, and cancels an in-flight inference", async () => {
    vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "0");
    const inference = {
      chat: vi.fn(({ signal }: { signal?: AbortSignal }) => new Promise<{ content: string; toolCalls?: unknown[] }>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      })),
    };
    const pool = new LocalWorkerPool({
      db: {} as any,
      inference,
      conway: {} as any,
      workerId: "lifecycle-test",
      maxConcurrentWorkers: 1,
    });

    const worker = pool.spawn(createTask("task-1"));
    expect(pool.getActiveCount()).toBe(1);
    expect(pool.hasWorker(worker.address)).toBe(true);
    expect(pool.getSnapshot()).toMatchObject([{ taskId: "task-1", status: "running" }]);
    expect(() => pool.spawn(createTask("task-2"))).toThrow(/capacity reached/i);

    // Let the deferred worker enter its inference call before testing cancellation.
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(inference.chat).toHaveBeenCalledOnce();
    expect(pool.cancelTask("task-1")).toBe(1);
    expect(pool.getSnapshot()[0]?.status).toBe("stopping");
    await pool.waitForIdle();

    expect(pool.getActiveCount()).toBe(0);
    expect(pool.hasWorker(worker.address)).toBe(false);
    expect(inference.chat).toHaveBeenCalledTimes(1);
  });

  it("makes shutdown idempotent and rejects new workers after shutdown begins", async () => {
    vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "0");
    const inference = {
      chat: vi.fn(({ signal }: { signal?: AbortSignal }) => new Promise<{ content: string; toolCalls?: unknown[] }>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      })),
    };
    const pool = new LocalWorkerPool({
      db: {} as any,
      inference,
      conway: {} as any,
      workerId: "shutdown-test",
    });

    pool.spawn(createTask("task-shutdown"));
    const firstShutdown = pool.shutdown();
    const secondShutdown = pool.shutdown();
    expect(firstShutdown).toBe(secondShutdown);
    await firstShutdown;

    expect(pool.getActiveCount()).toBe(0);
    expect(() => pool.spawn(createTask("late-task"))).toThrow(/shutting down/i);
  });
  it("routes messages only between active local workers", async () => {
    vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "0");
    const inference = {
      chat: vi.fn(({ signal }: { signal?: AbortSignal }) => new Promise<{ content: string; toolCalls?: unknown[] }>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      })),
    };
    const pool = new LocalWorkerPool({
      db: {} as any,
      inference,
      conway: {} as any,
      workerId: "messaging-test",
      maxConcurrentWorkers: 2,
    });

    const sender = pool.spawn(createTask("task-sender"));
    const recipient = pool.spawn(createTask("task-recipient"));
    expect(pool.sendInternalMessage(sender.sandboxId, recipient.sandboxId, "Review the dependency graph.")).toBe(true);
    expect(pool.receiveInternalMessages(recipient.sandboxId)).toMatchObject([
      { fromWorkerId: sender.sandboxId, toWorkerId: recipient.sandboxId, content: "Review the dependency graph." },
    ]);
    expect(pool.sendInternalMessage(sender.sandboxId, "local://missing-worker", "hello")).toBe(false);

    await pool.shutdown();
    expect(pool.getActiveCount()).toBe(0);
  });

});

describe("LocalWorkerPool task_done completion", () => {
  async function runWithModel(responses: Array<{ content: string; toolCalls?: unknown[] }>, temperature?: number) {
    const { createInMemoryDb } = await import("./orchestration/test-db.js");
    const { createGoal } = await import("../orchestration/task-graph.js");
    const db = createInMemoryDb();
    const goal = createGoal(db as any, "task_done goal", "worker completion semantics");
    db.prepare(
      "INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at) VALUES (?, ?, ?, ?, 'assigned', 'generalist', datetime('now'))",
    ).run("task-done-1", goal.id, "Compute", "Compute 17 * 23");
    let call = 0;
    const inference = { chat: vi.fn(async () => responses[Math.min(call++, responses.length - 1)]) };
    const pool = new LocalWorkerPool({ db: db as any, inference, conway: {} as any, workerId: "task-done-test", maxTurns: 6, temperature });
    pool.spawn({ ...createTask("task-done-1"), goalId: goal.id });
    await pool.waitForIdle();
    const row = db.prepare("SELECT status, result FROM task_graph WHERE id = 'task-done-1'").get() as { status: string; result: string | null };
    db.close();
    return { row, inference };
  }

  const taskDoneCall = (summary: string) => ({
    content: "",
    toolCalls: [{ id: "call-1", type: "function", function: { name: "task_done", arguments: JSON.stringify({ summary }) } }],
  });

  it("completes the task when the model calls task_done, without spending further turns", async () => {
    vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "0");
    const { row, inference } = await runWithModel([taskDoneCall("Computed 17 * 23 = 391.")]);
    expect(inference.chat).toHaveBeenCalledTimes(1);
    expect(row.status).toBe("completed");
    expect(JSON.parse(row.result!)).toMatchObject({ success: true, output: "Computed 17 * 23 = 391." });
  });

  it("still completes on a plain final answer with no tool calls", async () => {
    vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "0");
    const { row, inference } = await runWithModel([{ content: "391" }]);
    expect(inference.chat).toHaveBeenCalledTimes(1);
    expect(row.status).toBe("completed");
    expect(JSON.parse(row.result!).output).toBe("391");
  });

  it("sends no temperature when none is configured (provider default, previous behaviour)", async () => {
    vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "0");
    const { inference } = await runWithModel([{ content: "391" }]);
    expect(inference.chat.mock.calls[0][0]).not.toHaveProperty("temperature");
  });

  it("sends the configured temperature on every worker inference call", async () => {
    vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "0");
    const { inference } = await runWithModel([{ content: "391" }], 0);
    expect(inference.chat.mock.calls[0][0]).toMatchObject({ temperature: 0 });
  });
});

describe("parseWorkerTemperature", () => {
  it.each([[undefined], [""], ["  "]])("treats %j as unset without warning", (raw) => {
    expect(parseWorkerTemperature(raw as string | undefined)).toEqual({ invalid: false });
  });

  it.each([["0", 0], ["0.2", 0.2], ["1.2", 1.2]])("accepts %s", (raw, value) => {
    expect(parseWorkerTemperature(raw)).toEqual({ value, invalid: false });
  });

  it.each([["-0.1"], ["1.3"], ["abc"], ["NaN"], ["Infinity"]])("rejects %s as invalid", (raw) => {
    expect(parseWorkerTemperature(raw)).toEqual({ invalid: true });
  });
});
