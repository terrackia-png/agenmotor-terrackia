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
