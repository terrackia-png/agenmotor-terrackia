import { describe, expect, it } from "vitest";
import { validateLocalWorkerCommand } from "../../orchestration/local-worker.js";

describe("Local worker command allowlist", () => {
  it("allows local development checks and build commands", () => {
    expect(validateLocalWorkerCommand("pnpm run typecheck")).toBe("pnpm run typecheck");
    expect(validateLocalWorkerCommand("pnpm run build")).toBe("pnpm run build");
    expect(validateLocalWorkerCommand("git status --short")).toBe("git status --short");
    expect(validateLocalWorkerCommand("node --check apps/terrackia-base44/bridge/server.mjs"))
      .toBe("node --check apps/terrackia-base44/bridge/server.mjs");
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
