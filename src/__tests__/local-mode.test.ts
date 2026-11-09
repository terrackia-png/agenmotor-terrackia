import { afterEach, describe, expect, it } from "vitest";
import { isLocalOnlyMode, resolveAssistantApiHost } from "../runtime/local-mode.js";

describe("local-only runtime mode", () => {
  const previous = process.env.AGENMOTOR_LOCAL_ONLY;

  afterEach(() => {
    if (previous === undefined) delete process.env.AGENMOTOR_LOCAL_ONLY;
    else process.env.AGENMOTOR_LOCAL_ONLY = previous;
  });

  it("is disabled by default", () => {
    delete process.env.AGENMOTOR_LOCAL_ONLY;
    expect(isLocalOnlyMode()).toBe(false);
  });

  it.each(["1", "true", "TRUE", "yes"])("accepts explicit opt-in: %s", (value) => {
    process.env.AGENMOTOR_LOCAL_ONLY = value;
    expect(isLocalOnlyMode()).toBe(true);
  });

  it("does not enable local-only mode for arbitrary values", () => {
    process.env.AGENMOTOR_LOCAL_ONLY = "enabled-ish";
    expect(isLocalOnlyMode()).toBe(false);
  });

  it("forces the assistant API to loopback in local-only mode even if a LAN host is configured", () => {
    expect(resolveAssistantApiHost({
      AGENMOTOR_LOCAL_ONLY: "1",
      ASSISTANT_API_HOST: "0.0.0.0",
    } as NodeJS.ProcessEnv)).toBe("127.0.0.1");
  });

  it("preserves an explicitly configured host outside local-only mode", () => {
    expect(resolveAssistantApiHost({
      ASSISTANT_API_HOST: "0.0.0.0",
    } as NodeJS.ProcessEnv)).toBe("0.0.0.0");
  });
});

describe("local worker execution gate", () => {
  it("enables the secured local worker pool by default", async () => {
    const { isWorkerExecutionEnabled } = await import("../runtime/local-mode.js");
    expect(isWorkerExecutionEnabled({ AGENMOTOR_LOCAL_ONLY: "1" } as NodeJS.ProcessEnv)).toBe(true);
  });

  it("supports an explicit operator opt-out", async () => {
    const { isWorkerExecutionEnabled } = await import("../runtime/local-mode.js");
    expect(isWorkerExecutionEnabled({
      AGENMOTOR_LOCAL_ONLY: "1",
      AGENMOTOR_WORKERS_ENABLED: "0",
    } as NodeJS.ProcessEnv)).toBe(false);
    expect(isWorkerExecutionEnabled({
      AGENMOTOR_WORKERS_ENABLED: "false",
    } as NodeJS.ProcessEnv)).toBe(false);
  });

  it("preserves standard runtime behavior outside local-only mode", async () => {
    const { isWorkerExecutionEnabled } = await import("../runtime/local-mode.js");
    expect(isWorkerExecutionEnabled({} as NodeJS.ProcessEnv)).toBe(true);
  });
});
