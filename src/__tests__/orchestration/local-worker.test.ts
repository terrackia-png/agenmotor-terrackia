import { describe, expect, it } from "vitest";
import { isPathWithinWorkspace } from "../../orchestration/local-worker.js";

describe("local worker workspace boundary", () => {
  it("allows files inside a POSIX workspace and rejects traversal", () => {
    expect(isPathWithinWorkspace("/work/agenmotor", "/work/agenmotor/src/index.ts", "linux")).toBe(true);
    expect(isPathWithinWorkspace("/work/agenmotor", "/work/secret.txt", "linux")).toBe(false);
    expect(isPathWithinWorkspace("/work/agenmotor", "/work/agenmotor-evil/file.ts", "linux")).toBe(false);
  });

  it("compares Windows paths case-insensitively", () => {
    expect(isPathWithinWorkspace("C:\\Work\\Agenmotor", "c:\\work\\agenmotor\\src\\index.ts", "win32")).toBe(true);
    expect(isPathWithinWorkspace("C:\\Work\\Agenmotor", "C:\\Work\\Secrets\\wallet.json", "win32")).toBe(false);
  });
});
