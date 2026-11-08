import { afterEach, describe, expect, it } from "vitest";
import { isLocalOnlyMode } from "../runtime/local-mode.js";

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
});

describe("local worker execution gate", () => {
  it("keeps workers disabled in local-only mode by default", async () => {
    const { isWorkerExecutionEnabled } = await import("../runtime/local-mode.js");
    expect(isWorkerExecutionEnabled({ AGENMOTOR_LOCAL_ONLY: "1" } as NodeJS.ProcessEnv)).toBe(false);
  });

  it("requires explicit Phase 2 opt-in in local-only mode", async () => {
    const { isWorkerExecutionEnabled } = await import("../runtime/local-mode.js");
    expect(isWorkerExecutionEnabled({
      AGENMOTOR_LOCAL_ONLY: "1",
      AGENMOTOR_WORKERS_ENABLED: "1",
    } as NodeJS.ProcessEnv)).toBe(true);
  });

  it("preserves standard runtime behavior outside local-only mode", async () => {
    const { isWorkerExecutionEnabled } = await import("../runtime/local-mode.js");
    expect(isWorkerExecutionEnabled({} as NodeJS.ProcessEnv)).toBe(true);
  });
});
