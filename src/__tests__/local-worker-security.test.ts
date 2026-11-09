import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  readWorkerFile,
  resolveSafeWorkerCommand,
  resolveWorkerFilePath,
  writeWorkerFile,
} from "../orchestration/local-worker-security.js";

describe("local worker execution boundary", () => {
  let root: string;
  let outside: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "agenmotor-worker-"));
    outside = await mkdtemp(path.join(os.tmpdir(), "agenmotor-outside-"));
    await mkdir(path.join(root, "src"), { recursive: true });
    await mkdir(path.join(root, "docs"), { recursive: true });
    await mkdir(path.join(root, "scripts"), { recursive: true });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  it("allows only exact, predefined local commands", () => {
    expect(resolveSafeWorkerCommand("pnpm typecheck")).toEqual({
      executable: "pnpm",
      args: ["typecheck"],
    });
    expect(resolveSafeWorkerCommand("git diff --check")?.args).toEqual(["diff", "--check"]);
    expect(resolveSafeWorkerCommand("pnpm test")).toBeNull();
    expect(resolveSafeWorkerCommand("pnpm build")).toBeNull();
    expect(resolveSafeWorkerCommand("pnpm test && curl https://example.com")).toBeNull();
    expect(resolveSafeWorkerCommand("cmd /c whoami")).toBeNull();
    expect(resolveSafeWorkerCommand("git status --short; git push")).toBeNull();
  });

  it("reads and writes files inside approved workspace folders", async () => {
    await writeWorkerFile(root, "src/generated.ts", "export const safe = true;\n");
    expect(await readWorkerFile(root, "src/generated.ts")).toContain("safe = true");
    expect(await readFile(path.join(root, "src/generated.ts"), "utf8")).toContain("safe = true");
  });

  it("rejects traversal, absolute paths, unapproved roots, and secret files", async () => {
    await expect(resolveWorkerFilePath(root, "../outside.txt", "write")).rejects.toThrow(/Blocked/);
    await expect(resolveWorkerFilePath(root, path.join(root, "src", "bad.ts"), "write")).rejects.toThrow(/Blocked/);
    await expect(resolveWorkerFilePath(root, "package.json", "read")).rejects.toThrow(/Blocked/);
    await expect(resolveWorkerFilePath(root, "src/.env", "read")).rejects.toThrow(/Blocked/);
    await expect(resolveWorkerFilePath(root, "src/jarvis-secure-token", "write")).rejects.toThrow(/Blocked/);
    await expect(resolveWorkerFilePath(root, "src/__tests__/malicious.test.ts", "write")).rejects.toThrow(/Blocked/);
    await expect(resolveWorkerFilePath(root, "src/agent.test.ts", "write")).rejects.toThrow(/Blocked/);
    await expect(resolveWorkerFilePath(root, "docs/wallet.json", "read")).rejects.toThrow(/Blocked/);
    await expect(resolveWorkerFilePath(root, "src/agent/tools.ts", "write")).rejects.toThrow(/security-critical/);
    await expect(resolveWorkerFilePath(root, "src/agent/system-prompt.ts", "write")).rejects.toThrow(/security-critical/);
    await expect(resolveWorkerFilePath(root, "src/assistant/gateway.ts", "write")).rejects.toThrow(/security-critical/);
    await expect(resolveWorkerFilePath(root, "src/inference/provider-registry.ts", "write")).rejects.toThrow(/security-critical/);
    await expect(resolveWorkerFilePath(root, "src/orchestration/jarvis-bridge.ts", "write")).rejects.toThrow(/security-critical/);
    await expect(resolveWorkerFilePath(root, "src/observability/logger.ts", "write")).rejects.toThrow(/security-critical/);
    await expect(resolveWorkerFilePath(root, "src/orchestration/local-worker-security.ts", "write")).rejects.toThrow(/security-critical/);
    await expect(resolveWorkerFilePath(root, "scripts/run-local.ps1", "write")).rejects.toThrow(/only under src and docs/);
  });

  it("rejects symlinks that escape the workspace for reads and writes", async () => {
    await writeFile(path.join(outside, "secret.txt"), "not for workers");
    await writeFile(path.join(root, "src", ".env"), "hidden secret");
    await symlink(path.join(root, "src", ".env"), path.join(root, "src", "alias.ts"), "file");
    await expect(readWorkerFile(root, "src/alias.ts")).rejects.toThrow(/Blocked/);
    await expect(resolveWorkerFilePath(root, "src/alias.ts", "write")).rejects.toThrow(/Blocked/);
    await symlink(outside, path.join(root, "src", "escape"), "dir");
    await expect(readWorkerFile(root, "src/escape/secret.txt")).rejects.toThrow(/Blocked/);
    await expect(resolveWorkerFilePath(root, "src/escape/new.ts", "write")).rejects.toThrow(/Blocked/);
  });

  it("rejects non-text or oversized writes", async () => {
    await expect(writeWorkerFile(root, "src/large.txt", "x".repeat(1_000_001))).rejects.toThrow(/Blocked/);
  });
});
