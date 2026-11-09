import { describe, expect, it } from "vitest";
import { createFinancialRules } from "../agent/policy-rules/financial.js";
import { DEFAULT_TREASURY_POLICY } from "../types.js";

const guardedTools = [
  "transfer_credits",
  "fund_child",
  "x402_fetch",
  "topup_credits",
  "register_erc8004",
  "spawn_child",
  "publish_product",
  "publish_course",
  "publish_content",
  "publish_hotmart_product",
  "publish_to_hotmart",
  "hotmart_publish_product",
  "pay_invoice",
  "pay_supplier",
  "send_payment",
  "transfer_funds",
  "send_money",
  "make_payment",
  "withdraw",
  "withdraw_funds",
  "payout",
  "create_payout",
  "refund_payment",
  "issue_refund",
  "refund_sale",
];

describe("outbound financial action approval boundary", () => {
  const rule = createFinancialRules(DEFAULT_TREASURY_POLICY)
    .find((candidate) => candidate.id === "financial.human_approval_required");

  it("blocks every configured outbound financial and product-publication tool", () => {
    expect(rule).toBeDefined();
    for (const name of guardedTools) {
      const result = rule!.evaluate({
        tool: { name, riskLevel: "dangerous", category: "financial" },
        args: {},
        context: {},
        turnContext: { inputSource: "creator", turnToolCallCount: 0, sessionSpend: {} },
      } as any);
      expect(result?.action, name).toBe("deny");
      expect(result?.reasonCode, name).toBe("HUMAN_APPROVAL_REQUIRED");
    }
  });

  it("does not classify incoming sale receipts as outbound payments", () => {
    const names = (rule!.appliesTo as { by: string; names?: string[] }).names ?? [];
    expect(names).not.toContain("sale_received");
    expect(names).not.toContain("payment_received");
    expect(names).not.toContain("hotmart_sale_approved");
    for (const name of ["sale_received", "payment_received", "hotmart_sale_approved", "capture_payment"]) {
      const result = rule!.evaluate({
        tool: { name, riskLevel: "safe", category: "financial" },
        args: {},
        context: {},
        turnContext: { inputSource: "system", turnToolCallCount: 0, sessionSpend: {} },
      } as any);
      expect(result, name).toBeNull();
    }
  });
});
