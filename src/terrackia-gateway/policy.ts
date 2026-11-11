import { AgentSpendPolicy, Currency, Order, PaymentRail, GatewayError } from "./types.js";
export interface PolicyUsage { dailyMinor: number; monthlyMinor: number; }
export function validatePolicy(policy: AgentSpendPolicy | undefined, order: Pick<Order,"agentId"|"amountMinor"|"currency"|"rail">, usage: PolicyUsage): void {
  if (!policy || !policy.enabled) throw new GatewayError("AGENT_WALLET_DISABLED","Wallet is disabled for this agent",403);
  if (!Number.isSafeInteger(order.amountMinor) || order.amountMinor <= 0) throw new GatewayError("INVALID_AMOUNT","Amount must be positive integer minor units");
  if (!policy.allowedCurrencies.includes(order.currency as Currency)) throw new GatewayError("CURRENCY_DENIED","Currency not allowed",403);
  if (!policy.allowedRails.includes(order.rail as PaymentRail)) throw new GatewayError("RAIL_DENIED","Payment rail not allowed",403);
  if (order.rail === "mercadopago" && order.currency !== "ARS") throw new GatewayError("MP_CURRENCY","Mercado Pago checkout currently accepts ARS only");
  if (order.rail === "airtm") throw new GatewayError("AIRTM_INBOUND_ONLY","Airtm is an inbound USD receiving rail, not an outbound order checkout",405);
  if (order.amountMinor > policy.maxPerOrderMinor) throw new GatewayError("ORDER_LIMIT","Per-order limit exceeded",403);
  if (usage.dailyMinor + order.amountMinor > policy.dailyLimitMinor) throw new GatewayError("DAILY_LIMIT","Daily agent spend limit exceeded",403);
  if (usage.monthlyMinor + order.amountMinor > policy.monthlyLimitMinor) throw new GatewayError("MONTHLY_LIMIT","Monthly agent spend limit exceeded",403);
}
