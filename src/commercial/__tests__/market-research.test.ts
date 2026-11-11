import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { getMarketResearchSnapshot, initializeMarketResearch } from "../market-research.js";

describe("Terrackia market research persistence", () => {
  let db: InstanceType<typeof Database> | undefined;
  afterEach(() => { db?.close(); db = undefined; });

  it("stores the source registry, FlowKit candidate and required locales idempotently", () => {
    db = new Database(":memory:");
    initializeMarketResearch(db);
    initializeMarketResearch(db);
    const snapshot = getMarketResearchSnapshot(db) as {
      sources: unknown[]; candidates: Array<{ slug: string; status: string }>;
      locales: Array<{ locale: string }>;
      guardrails: { humanApprovalRequired: boolean; externalPublicationEnabled: boolean; paymentExecutionEnabled: boolean };
    };
    expect(snapshot.sources.length).toBeGreaterThanOrEqual(8);
    expect(snapshot.candidates).toHaveLength(1);
    expect(snapshot.candidates[0].slug).toBe("flowkit-local");
    expect(snapshot.candidates[0].status).toBe("concept-validation");
    expect(snapshot.locales.map((item) => item.locale)).toEqual(["en", "es", "pt-BR"]);
    expect(snapshot.guardrails).toEqual({
      humanApprovalRequired: true, externalPublicationEnabled: false, paymentExecutionEnabled: false
    });
  });
});
