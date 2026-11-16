import { describe, expect, it } from "vitest";
import { createLocalOnlyConfig } from "../config.js";

describe("createLocalOnlyConfig", () => {
  it("creates a local Qwen runtime config without Conway credentials or spending allowance", () => {
    const walletAddress = "0x0000000000000000000000000000000000000001" as const;
    const config = createLocalOnlyConfig(walletAddress);

    expect(config.name).toBe("TERRACKIA");
    expect(config.walletAddress).toBe(walletAddress);
    expect(config.creatorAddress).toBe(walletAddress);
    expect(config.conwayApiKey).toBe("");
    expect(config.registeredWithConway).toBe(false);
    expect(config.sandboxId).toBe("");
    expect(config.treasuryPolicy?.maxSingleTransferCents).toBe(0);
    expect(config.treasuryPolicy?.maxHourlyTransferCents).toBe(0);
    expect(config.treasuryPolicy?.maxDailyTransferCents).toBe(0);
    expect(config.treasuryPolicy?.maxX402PaymentCents).toBe(0);
    expect(config.treasuryPolicy?.maxTransfersPerTurn).toBe(0);
    expect(config.treasuryPolicy?.maxInferenceDailyCents).toBe(0);
    expect(config.treasuryPolicy?.x402AllowedDomains).toEqual([]);
  });
});
