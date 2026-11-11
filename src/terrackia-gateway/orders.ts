import { randomUUID } from "node:crypto";
import { AgentSpendPolicy, Order, PaymentRail, Currency, GatewayError } from "./types.js";
import { validatePolicy } from "./policy.js";

export class OrderService {
  private orders = new Map<string, Order>();
  private keys = new Map<string, string>();

  constructor(
    private policies: Map<string, AgentSpendPolicy>,
    private usage: (agentId: string, currency: Currency) => { dailyMinor: number; monthlyMinor: number },
    private humanApprovalRequired = true,
  ) {}

  create(input: {
    agentId: string;
    idempotencyKey: string;
    amountMinor: number;
    currency: Currency;
    rail: PaymentRail;
    purpose: string;
    customerId?: string;
  }): Order {
    if (!input.agentId?.trim() || !input.idempotencyKey?.trim() || !input.purpose?.trim()) {
      throw new GatewayError("ORDER_INPUT", "Agent, idempotency key and purpose are required");
    }

    // Idempotency is scoped to the authenticated agent; one agent cannot retrieve
    // another agent's order by reusing its key.
    const scopedKey = `${input.agentId}:${input.idempotencyKey}`;
    const existingId = this.keys.get(scopedKey);
    if (existingId) {
      const existing = this.orders.get(existingId)!;
      const sameRequest = existing.amountMinor === input.amountMinor
        && existing.currency === input.currency
        && existing.rail === input.rail
        && existing.purpose === input.purpose
        && existing.customerId === input.customerId;
      if (!sameRequest) {
        throw new GatewayError("IDEMPOTENCY_CONFLICT", "Idempotency key was already used with different order data", 409);
      }
      return existing;
    }

    const policy = this.policies.get(input.agentId);
    validatePolicy(policy, input, this.usage(input.agentId, input.currency));
    const approvalRequired = this.humanApprovalRequired || !!policy?.requireHumanApproval;
    const now = new Date().toISOString();
    const id = randomUUID();
    const order: Order = {
      ...input,
      id,
      idempotencyKey: input.idempotencyKey,
      status: approvalRequired ? "pending_approval" : "approved",
      createdAt: now,
      updatedAt: now,
      approval: { required: approvalRequired },
    };
    this.orders.set(id, order);
    this.keys.set(scopedKey, id);
    return order;
  }

  approve(id: string, approver: string): Order {
    const order = this.get(id);
    if (order.status !== "pending_approval") {
      throw new GatewayError("ORDER_STATE", "Order is not awaiting approval", 409);
    }
    if (!approver?.trim()) throw new GatewayError("APPROVER_REQUIRED", "Approver identity is required");
    order.status = "approved";
    order.approval = { required: true, approvedBy: approver, approvedAt: new Date().toISOString() };
    order.updatedAt = new Date().toISOString();
    return order;
  }

  get(id: string): Order {
    const order = this.orders.get(id);
    if (!order) throw new GatewayError("ORDER_NOT_FOUND", "Order not found", 404);
    return order;
  }

  listForAgent(agentId: string): Order[] {
    return [...this.orders.values()].filter((order) => order.agentId === agentId);
  }

  transition(id: string, next: Order["status"]): Order {
    const order = this.get(id);
    const allowed: Record<Order["status"], Order["status"][]> = {
      created: ["pending_approval", "approved", "cancelled"],
      pending_approval: ["approved", "rejected", "cancelled"],
      approved: ["processing", "rejected", "cancelled"],
      processing: ["paid", "failed"],
      paid: [],
      rejected: [],
      failed: ["approved"],
      cancelled: [],
    };
    if (!allowed[order.status].includes(next)) {
      throw new GatewayError("ORDER_STATE", `Invalid transition ${order.status} -> ${next}`, 409);
    }
    order.status = next;
    order.updatedAt = new Date().toISOString();
    return order;
  }
}
