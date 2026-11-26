import { describe, expect, it } from "vitest";
import { getLocalWorkerCapabilities, validateLocalWorkerCommand } from "../../orchestration/local-workspace.js";

describe("Local worker command allowlist", () => {
  it("allows local development checks and build commands", () => {
    expect(validateLocalWorkerCommand("pnpm run typecheck")).toBe("pnpm run typecheck");
    expect(validateLocalWorkerCommand("pnpm run build")).toBe("pnpm run build");
    expect(validateLocalWorkerCommand("git status --short")).toBe("git status --short");
    expect(validateLocalWorkerCommand("node --check apps/terrackia-base44/bridge/server.mjs"))
      .toBe("node --check apps/terrackia-base44/bridge/server.mjs");
  });

  it("blocks inspection paths outside the workspace and sensitive files", () => {
    expect(() => validateLocalWorkerCommand("node --check ../outside.js")).toThrow("LOCAL_COMMAND_BLOCKED");
    expect(() => validateLocalWorkerCommand("node --check .env")).toThrow("LOCAL_COMMAND_BLOCKED");
    expect(() => validateLocalWorkerCommand("ls ../")).toThrow("LOCAL_COMMAND_BLOCKED");
  });

  it("grants only scope-bounded tools to local workers", () => {
    expect(getLocalWorkerCapabilities("local_analysis")).toEqual({
      canRunLocalCommands: true,
      canReadWorkspace: true,
      canWriteWorkspace: false,
    });
    expect(getLocalWorkerCapabilities("local_write")).toEqual({
      canRunLocalCommands: true,
      canReadWorkspace: true,
      canWriteWorkspace: true,
    });
    expect(getLocalWorkerCapabilities("external").canRunLocalCommands).toBe(false);
    expect(getLocalWorkerCapabilities("external").canWriteWorkspace).toBe(false);
    expect(getLocalWorkerCapabilities("financial").canWriteWorkspace).toBe(false);
  });

  it("blocks arbitrary shell, network, package installation and test execution", () => {
    for (const command of [
      "curl https://example.com",
      "pnpm install",
      "pnpm test",
      "pnpm run typecheck && curl https://example.com",
      "rm -rf .",
      "powershell.exe",
    ]) {
      expect(() => validateLocalWorkerCommand(command)).toThrow("LOCAL_COMMAND_BLOCKED");
    }
  });
});
