import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { AgentSpendPolicy, Order, PaymentRail, Currency, GatewayError } from "./types.js";
import { validatePolicy } from "./policy.js";

export class OrderService {
  private orders = new Map<string, Order>();
  private keys = new Map<string, string>();

  constructor(
    private policies: Map<string, AgentSpendPolicy>,
    private usage: (agentId: string, currency: Currency) => { dailyMinor: number; monthlyMinor: number },
    private humanApprovalRequired = true,
    private db?: Database.Database,
  ) {
    if (!db) return;
    db.exec("CREATE TABLE IF NOT EXISTS gateway_orders (" +
      "id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, idempotency_key TEXT NOT NULL, " +
      "status TEXT NOT NULL, currency TEXT NOT NULL, amount_minor INTEGER NOT NULL, " +
      "rail TEXT NOT NULL, order_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, " +
      "UNIQUE(agent_id,idempotency_key));");
    const rows = db.prepare("SELECT order_json FROM gateway_orders ORDER BY created_at").all() as Array<{order_json:string}>;
    for (const row of rows) {
      const order = JSON.parse(row.order_json) as Order;
      this.orders.set(order.id, order);
      this.keys.set(this.scopedKey(order.agentId, order.idempotencyKey), order.id);
    }
  }

  private scopedKey(agentId: string, key: string) { return agentId + ":" + key; }

  private persist(order: Order): void {
    if (!this.db) return;
    this.db.prepare(
      "INSERT INTO gateway_orders(id,agent_id,idempotency_key,status,currency,amount_minor,rail,order_json,created_at,updated_at) " +
      "VALUES(@id,@agentId,@idempotencyKey,@status,@currency,@amountMinor,@rail,@orderJson,@createdAt,@updatedAt) " +
      "ON CONFLICT(id) DO UPDATE SET status=excluded.status,order_json=excluded.order_json,updated_at=excluded.updated_at"
    ).run({id:order.id,agentId:order.agentId,idempotencyKey:order.idempotencyKey,status:order.status,
        currency:order.currency,amountMinor:order.amountMinor,rail:order.rail,orderJson:JSON.stringify(order),
        createdAt:order.createdAt,updatedAt:order.updatedAt});
  }

  create(input: {
    agentId: string; idempotencyKey: string; amountMinor: number; currency: Currency;
    rail: PaymentRail; purpose: string; customerId?: string;
  }): Order {
    const execute=()=>this.createInTransaction(input);
    return this.db ? this.db.transaction(execute).immediate() : execute();
  }

  private createInTransaction(input: {
    agentId: string; idempotencyKey: string; amountMinor: number; currency: Currency;
    rail: PaymentRail; purpose: string; customerId?: string;
  }): Order {
    if (!input.agentId?.trim() || !input.idempotencyKey?.trim() || !input.purpose?.trim())
      throw new GatewayError("ORDER_INPUT", "Agent, idempotency key and purpose are required");
    const scopedKey = this.scopedKey(input.agentId, input.idempotencyKey);
    const stored=this.db?.prepare("SELECT order_json FROM gateway_orders WHERE agent_id=? AND idempotency_key=?")
      .get(input.agentId,input.idempotencyKey) as {order_json:string}|undefined;
    const existingId = stored ? undefined : this.keys.get(scopedKey);
    if (stored || existingId) {
      const existing = stored ? JSON.parse(stored.order_json) as Order : this.orders.get(existingId!)!;
      const same = existing.amountMinor === input.amountMinor && existing.currency === input.currency
        && existing.rail === input.rail && existing.purpose === input.purpose && existing.customerId === input.customerId;
      if (!same) throw new GatewayError("IDEMPOTENCY_CONFLICT", "Idempotency key was already used with different order data", 409);
      this.orders.set(existing.id,existing);
      this.keys.set(scopedKey,existing.id);
      return {...existing};
    }
    const policy = this.policies.get(input.agentId);
    validatePolicy(policy, input, this.usage(input.agentId, input.currency));
    const approvalRequired = this.humanApprovalRequired || !!policy?.requireHumanApproval;
    const now = new Date().toISOString();
    const order: Order = {...input,id:randomUUID(),idempotencyKey:input.idempotencyKey,
      status:approvalRequired ? "pending_approval" : "approved",createdAt:now,updatedAt:now,
      approval:{required:approvalRequired}};
    this.persist(order);
    this.orders.set(order.id, order);
    this.keys.set(scopedKey, order.id);
    return {...order};
  }

  approve(id: string, approver: string): Order {
    const order = this.get(id);
    if (order.status !== "pending_approval") throw new GatewayError("ORDER_STATE", "Order is not awaiting approval", 409);
    if (!approver?.trim()) throw new GatewayError("APPROVER_REQUIRED", "Approver identity is required");
    const updated = {...order,status:"approved" as const,
      approval:{required:true,approvedBy:approver,approvedAt:new Date().toISOString()},updatedAt:new Date().toISOString()};
    this.persist(updated); this.orders.set(id,updated); return {...updated};
  }

  setProviderRef(id: string, providerRef: string): Order {
    const order=this.get(id);
    if(order.status!=="processing") throw new GatewayError("ORDER_STATE","Provider reference requires a processing order",409);
    if(!providerRef?.trim()) throw new GatewayError("PROVIDER_REFERENCE","Provider reference is required");
    const updated={...order,providerRef,updatedAt:new Date().toISOString()};
    this.persist(updated);this.orders.set(id,updated);return {...updated};
  }

  get(id: string): Order {
    const order=this.orders.get(id);
    if (!order) throw new GatewayError("ORDER_NOT_FOUND","Order not found",404);
    return {...order};
  }
  listForAgent(agentId: string): Order[] {
    return [...this.orders.values()].filter(o=>o.agentId===agentId).map(o=>({...o}));
  }

  transition(id: string, next: Order["status"]): Order {
    const order=this.get(id);
    const allowed:Record<Order["status"],Order["status"][]> = {
      created:["pending_approval","approved","cancelled"],pending_approval:["approved","rejected","cancelled"],
      approved:["processing","rejected","cancelled"],processing:["paid","failed"],paid:[],rejected:[],
      failed:["approved"],cancelled:[],
    };
    if (!allowed[order.status].includes(next))
      throw new GatewayError("ORDER_STATE", "Invalid transition "+order.status+" -> "+next,409);
    const updated={...order,status:next,updatedAt:new Date().toISOString()};
    this.persist(updated); this.orders.set(id,updated); return {...updated};
  }
}
