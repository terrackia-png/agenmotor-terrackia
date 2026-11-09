import { afterEach, describe, expect, it, vi } from "vitest";
import { isLocalOnlyMode, resolveAssistantApiHost, isToolExecutionEnabled, isWorkerExecutionEnabled } from "../runtime/local-mode.js";
import { LocalWorkerPool } from "../orchestration/local-worker.js";

describe("local-only runtime mode", () => {
  const previous = process.env.AGENMOTOR_LOCAL_ONLY;

  afterEach(() => {
    vi.unstubAllEnvs();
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
  it("keeps workers disabled in local-only mode by default", () => {
    expect(isWorkerExecutionEnabled({ AGENMOTOR_LOCAL_ONLY: "1" } as NodeJS.ProcessEnv)).toBe(false);
  });

  it("does not allow Phase 2 environment opt-in in local-only mode", () => {
    expect(isWorkerExecutionEnabled({
      AGENMOTOR_LOCAL_ONLY: "1",
      AGENMOTOR_WORKERS_ENABLED: "1",
    } as NodeJS.ProcessEnv)).toBe(false);
  });

  it.each(["1", "true", "yes"])("does not allow worker env overrides in local-only mode (%s)", (enabled) => {
    expect(isWorkerExecutionEnabled({
      AGENMOTOR_LOCAL_ONLY: "1",
      AGENMOTOR_WORKERS_ENABLED: enabled,
    } as NodeJS.ProcessEnv)).toBe(false);
  });

  it("blocks direct LocalWorkerPool.spawn calls in local-only mode", () => {
    vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "1");
    const pool = new LocalWorkerPool({
      db: {} as any,
      inference: {} as any,
      conway: {} as any,
      workerId: "regression-test",
    });
    expect(() => pool.spawn({ id: "task-1" } as any)).toThrow(/disabled pending central authorization/i);
    expect(pool.getActiveCount()).toBe(0);
  });

  it("blocks tool execution in local-only mode regardless of tool override variables", () => {
    expect(isToolExecutionEnabled({
      AGENMOTOR_LOCAL_ONLY: "1",
      AGENMOTOR_TOOLS_ENABLED: "1",
      AGENMOTOR_TOOL_EXECUTION_ENABLED: "true",
    } as NodeJS.ProcessEnv)).toBe(false);
  });

  it("allows tool execution in standard mode", () => {
    expect(isToolExecutionEnabled({} as NodeJS.ProcessEnv)).toBe(true);
  });

  it("preserves standard runtime behavior outside local-only mode", () => {
    expect(isWorkerExecutionEnabled({} as NodeJS.ProcessEnv)).toBe(true);
  });
});
