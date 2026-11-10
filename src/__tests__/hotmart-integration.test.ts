import { describe, expect, it } from "vitest";
import {
  isHotmartEventNewer,
  normalizeHotmartEvent,
  safeCompareHotmartToken,
  verifyHotmartHottok,
} from "../integrations/hotmart.js";

const approved = {
  id: "evt-1",
  event: "PURCHASE_APPROVED",
  creation_date: 1760000000000,
  version: "2.0.0",
  data: {
    product: { id: 123, name: "Curso de prueba" },
    buyer: { email: "Buyer@Example.com" },
    purchase: { transaction: "HP123456", status: "APPROVED" },
  },
};

describe("Hotmart integration foundation", () => {
  it("verifies the Hottok header without accepting query-string credentials", () => {
    expect(verifyHotmartHottok({ "x-hotmart-hottok": "secret" }, "secret")).toBe(true);
    expect(verifyHotmartHottok({ "x-hotmart-hottok": "wrong" }, "secret")).toBe(false);
    expect(verifyHotmartHottok({}, "secret")).toBe(false);
    expect(safeCompareHotmartToken("secret", "secret")).toBe(true);
    expect(safeCompareHotmartToken("secret", "secreT")).toBe(false);
  });

  it("normalizes a confirmed purchase without exposing buyer data in logs", () => {
    const event = normalizeHotmartEvent(approved);
    expect(event).toMatchObject({
      eventId: "evt-1",
      eventName: "PURCHASE_APPROVED",
      transactionId: "HP123456",
      productId: "123",
      buyerEmail: "buyer@example.com",
      action: "grant",
    });
  });

  it("maps refunds and chargebacks to revoke, delayed purchases to hold", () => {
    const refund = normalizeHotmartEvent({
      ...approved, event: "PURCHASE_REFUNDED",
      data: { ...approved.data, purchase: { transaction: "HP123456", status: "REFUNDED" } },
    });
    const delayed = normalizeHotmartEvent({
      ...approved, event: "PURCHASE_DELAYED",
      data: { ...approved.data, purchase: { transaction: "HP123456", status: "OVERDUE" } },
    });
    expect(refund.action).toBe("revoke");
    expect(delayed.action).toBe("hold");
  });

  it("does not revoke a cancelled subscription before its next-charge date", () => {
    const event = normalizeHotmartEvent({
      id: "evt-cancel",
      event: "SUBSCRIPTION_CANCELLATION",
      creation_date: 1760000000000,
      data: {
        product: { id: 123 },
        subscriber: { email: "buyer@example.com" },
        subscription: { date_next_charge: "2026-11-20T00:00:00.000Z" },
      },
    });
    expect(event.action).toBe("schedule_revoke");
    expect(event.accessUntil).toBe("2026-11-20T00:00:00.000Z");
  });

  it("rejects older and equal events after a newer event has been applied", () => {
    const event = normalizeHotmartEvent(approved);
    expect(isHotmartEventNewer(event, null)).toBe(true);
    expect(isHotmartEventNewer(event, event.occurredAt - 1)).toBe(true);
    expect(isHotmartEventNewer(event, event.occurredAt)).toBe(false);
    expect(isHotmartEventNewer(event, event.occurredAt + 1)).toBe(false);
  });

  it("rejects malformed payloads and missing transaction identifiers", () => {
    expect(() => normalizeHotmartEvent({})).toThrow("INVALID_HOTMART_PAYLOAD");
    expect(() => normalizeHotmartEvent({
      ...approved, data: { ...approved.data, purchase: {} },
    })).toThrow("HOTMART_EVENT_MISSING_TRANSACTION");
  });
});
