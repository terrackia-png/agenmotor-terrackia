import { createHmac, timingSafeEqual } from "node:crypto";
import { OrderService } from "../orders.js";
import { GatewayError } from "../types.js";

/**
 * Verify the provider notification and settle the matching order.
 * A customer purchase is revenue for the merchant, not spendable agent-wallet
 * credit. Agent balances are managed separately by the internal ledger.
 */
export function createMercadoPagoWebhook(input: {
  orders: OrderService;
  accessToken?: string;
  secret?: string;
  apiBase?: string;
  onApprovedPayment?: (input: { paymentId: string; orderId: string; amountMinor: number; currency: "ARS" }) => void;
}) {
  const base = input.apiBase ?? "https://api.mercadopago.com";

  return async function handle(rawBody: string, headers: Record<string, string>) {
    const signature = headers["x-signature"] ?? headers["X-Signature"];
    const requestId = headers["x-request-id"] ?? headers["X-Request-Id"];
    const ts = signature?.match(/ts=([^,]+)/)?.[1];
    const v1 = signature?.match(/v1=([^,]+)/)?.[1];

    let event: any;
    try {
      event = JSON.parse(rawBody);
    } catch {
      throw new GatewayError("WEBHOOK_JSON", "Invalid webhook body", 400);
    }

    const paymentId = String(event?.data?.id ?? "");
    if (!input.secret || !ts || !v1 || !requestId || !paymentId) {
      throw new GatewayError("WEBHOOK_SIGNATURE", "Missing signature fields", 401);
    }

    const manifest = `id:${paymentId};request-id:${requestId};ts:${ts};`;
    const expected = createHmac("sha256", input.secret).update(manifest).digest("hex");
    let valid = false;
    try {
      const supplied = Buffer.from(v1, "hex");
      const digest = Buffer.from(expected, "hex");
      valid = supplied.length === digest.length && timingSafeEqual(digest, supplied);
    } catch {
      valid = false;
    }
    if (!valid) throw new GatewayError("WEBHOOK_SIGNATURE", "Invalid signature", 401);
    if (!input.accessToken) {
      throw new GatewayError("MP_NOT_CONFIGURED", "Payment verification unavailable", 503);
    }

    const response = await fetch(`${base}/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: `Bearer ${input.accessToken}` },
    });
    if (!response.ok) {
      throw new GatewayError("MP_VERIFY_FAILED", "Could not verify payment with Mercado Pago", 502);
    }

    const payment = await response.json() as {
      id: number;
      status: string;
      external_reference?: string;
      currency_id: string;
      transaction_amount: number;
      metadata?: { order_id?: string; agent_id?: string };
    };

    if (payment.status !== "approved") {
      return { accepted: true, settled: false, status: payment.status };
    }

    const orderId = payment.metadata?.order_id ?? payment.external_reference;
    const agentId = payment.metadata?.agent_id;
    if (!orderId || !agentId || payment.currency_id !== "ARS"
      || !Number.isFinite(payment.transaction_amount) || payment.transaction_amount <= 0) {
      throw new GatewayError("MP_PAYMENT_DATA", "Verified payment lacks expected order metadata", 422);
    }

    const order = input.orders.get(orderId);
    if (order.agentId !== agentId || order.rail !== "mercadopago" || order.currency !== "ARS") {
      throw new GatewayError("MP_ORDER_MISMATCH", "Payment does not match the expected order", 409);
    }
    if (Math.round(payment.transaction_amount * 100) !== order.amountMinor) {
      throw new GatewayError("MP_AMOUNT_MISMATCH", "Verified payment amount does not match the order", 409);
    }

    // Idempotent webhook delivery: an already-settled order is acknowledged
    // without creating a second ledger credit or mutating agent spendable funds.
    if (order.status === "paid") {
      return { accepted: true, settled: true, duplicate: true, paymentId: String(payment.id), orderId };
    }
    if (order.status !== "processing") {
      throw new GatewayError("MP_ORDER_STATE", "Order must be processing before payment settlement", 409);
    }

    if (input.onApprovedPayment) {
      input.onApprovedPayment({paymentId:String(payment.id),orderId,amountMinor:Math.round(payment.transaction_amount*100),currency:"ARS"});
    } else {
      input.orders.transition(orderId, "paid");
    }
    return { accepted: true, settled: true, duplicate: false, paymentId: String(payment.id), orderId };
  };
}
