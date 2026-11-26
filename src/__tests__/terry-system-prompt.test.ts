import { describe, expect, it } from "vitest";
import { buildWakeupPrompt } from "../agent/system-prompt.js";
import type { AutomatonConfig, AutomatonDatabase, AutomatonIdentity, FinancialState } from "../types.js";

describe("Terry system identity", () => {
  it("starts with Terry and does not invent a credit or survival budget", () => {
    const prompt = buildWakeupPrompt({
      identity: {} as AutomatonIdentity,
      config: { creatorMessage: "Continue local Terrackia development" } as AutomatonConfig,
      financial: {} as FinancialState,
      db: { getTurnCount: () => 0 } as unknown as AutomatonDatabase,
    });

    expect(prompt).toContain("Your name is Terry");
    expect(prompt).toContain("protected workspace development");
    expect(prompt).not.toContain("USDC");
    expect(prompt).not.toContain("compute credits");
    expect(prompt).not.toContain("survival plan");
  });
});
