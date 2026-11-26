/** Terrackia Gateway domain contracts. No provider secrets or real funds in this module. */
export type Currency = "ARS" | "USD";
export type OrderStatus = "created" | "pending_approval" | "approved" | "processing" | "paid" | "rejected" | "failed" | "cancelled";
export type PaymentRail = "mercadopago" | "airtm" | "internal";
export interface Order {
  id: string; idempotencyKey: string; agentId: string; customerId?: string;
  amountMinor: number; currency: Currency; rail: PaymentRail; purpose: string;
  status: OrderStatus; createdAt: string; updatedAt: string;
  approval?: { required: boolean; approvedBy?: string; approvedAt?: string };
  providerRef?: string; metadata?: Record<string, string>;
}
export interface AgentSpendPolicy {
  agentId: string; enabled: boolean; requireHumanApproval: boolean;
  maxPerOrderMinor: number; dailyLimitMinor: number; monthlyLimitMinor: number;
  allowedCurrencies: Currency[]; allowedRails: PaymentRail[];
}
export interface LedgerEntry {
  id: string; accountId: string; orderId: string; currency: Currency;
  amountMinor: number; kind: "credit" | "debit" | "hold" | "release";
  source: string; createdAt: string;
}
export interface PaymentProvider {
  readonly rail: PaymentRail;
  createCheckout(order: Order): Promise<{ redirectUrl: string; providerRef: string }>;
  verifyWebhook?(rawBody: string, headers: Record<string,string>): Promise<boolean>;
}
export class GatewayError extends Error {
  constructor(public code: string, message: string, public httpStatus = 400) { super(message); this.name = "GatewayError"; }
}
