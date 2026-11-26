import { afterEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { OrderService } from "../orders.js";
import { createMercadoPagoWebhook } from "../webhooks/mercadopago.js";
import { AgentSpendPolicy } from "../types.js";

const policy: AgentSpendPolicy = {
  agentId: "worker-1",
  enabled: true,
  requireHumanApproval: false,
  maxPerOrderMinor: 500000,
  dailyLimitMinor: 1000000,
  monthlyLimitMinor: 5000000,
  allowedCurrencies: ["ARS"],
  allowedRails: ["mercadopago"],
};

function signedHeaders(paymentId: string, secret: string) {
  const requestId = "request-1";
  const ts = "1700000000";
  const manifest = `id:${paymentId};request-id:${requestId};ts:${ts};`;
  const signature = createHmac("sha256", secret).update(manifest).digest("hex");
  return { "x-request-id": requestId, "x-signature": `ts=${ts},v1=${signature}` };
}

describe("Mercado Pago order settlement", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("settles a verified order without crediting the agent wallet", async () => {
    const orders = new OrderService(new Map([["worker-1", policy]]), () => ({ dailyMinor: 0, monthlyMinor: 0 }), false);
    const order = orders.create({
      agentId: "worker-1",
      idempotencyKey: "purchase-1",
      amountMinor: 125000,
      currency: "ARS",
      rail: "mercadopago",
      purpose: "Terrackia course",
    });
    orders.transition(order.id, "processing");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 123,
        status: "approved",
        external_reference: order.id,
        currency_id: "ARS",
        transaction_amount: 1250,
        metadata: { order_id: order.id, agent_id: "worker-1" },
      }),
    }));

    const webhook = createMercadoPagoWebhook({ orders, accessToken: "test-token", secret: "test-secret" });
    const body = JSON.stringify({ data: { id: "123" } });
    const headers = signedHeaders("123", "test-secret");

    const first = await webhook(body, headers);
    const duplicate = await webhook(body, headers);
    expect(first.settled).toBe(true);
    expect(duplicate.duplicate).toBe(true);
    expect(orders.get(order.id).status).toBe("paid");
  });

  it("rejects a provider payment whose amount differs from the order", async () => {
    const orders = new OrderService(new Map([["worker-1", policy]]), () => ({ dailyMinor: 0, monthlyMinor: 0 }), false);
    const order = orders.create({
      agentId: "worker-1",
      idempotencyKey: "purchase-2",
      amountMinor: 125000,
      currency: "ARS",
      rail: "mercadopago",
      purpose: "Terrackia course",
    });
    orders.transition(order.id, "processing");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 124,
        status: "approved",
        external_reference: order.id,
        currency_id: "ARS",
        transaction_amount: 999,
        metadata: { order_id: order.id, agent_id: "worker-1" },
      }),
    }));

    const webhook = createMercadoPagoWebhook({ orders, accessToken: "test-token", secret: "test-secret" });
    await expect(webhook(JSON.stringify({ data: { id: "124" } }), signedHeaders("124", "test-secret"))).rejects.toThrow();
    expect(orders.get(order.id).status).toBe("processing");
  });
});
