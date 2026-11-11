import { randomUUID } from "node:crypto";
import { AgentSpendPolicy, Order, PaymentRail, Currency, GatewayError } from "./types.js";
import { validatePolicy } from "./policy.js";
export class OrderService {
  private orders = new Map<string,Order>();
  private keys = new Map<string,string>();
  constructor(private policies: Map<string,AgentSpendPolicy>, private usage: (agentId:string,currency:Currency)=>{dailyMinor:number;monthlyMinor:number}, private humanApprovalRequired = true) {}
  create(input: {agentId:string; idempotencyKey:string; amountMinor:number; currency:Currency; rail:PaymentRail; purpose:string; customerId?:string}): Order {
    const existing = this.keys.get(input.idempotencyKey); if(existing) return this.orders.get(existing)!;
    const policy=this.policies.get(input.agentId); validatePolicy(policy,input,this.usage(input.agentId,input.currency));
    const approvalRequired=this.humanApprovalRequired || !!policy?.requireHumanApproval;
    const now=new Date().toISOString(), id=randomUUID();
    const order:Order={...input,id,idempotencyKey:input.idempotencyKey,status:approvalRequired?"pending_approval":"approved",createdAt:now,updatedAt:now,approval:{required:approvalRequired}};
    this.orders.set(id,order); this.keys.set(input.idempotencyKey,id); return order;
  }
  approve(id:string,approver:string):Order { const o=this.get(id); if(o.status!=="pending_approval") throw new GatewayError("ORDER_STATE","Order is not awaiting approval",409); o.status="approved";o.approval={required:true,approvedBy:approver,approvedAt:new Date().toISOString()};o.updatedAt=new Date().toISOString();return o; }
  get(id:string):Order { const o=this.orders.get(id);if(!o)throw new GatewayError("ORDER_NOT_FOUND","Order not found",404);return o; }
  transition(id:string,next:Order["status"]):Order { const o=this.get(id); const allowed:Record<Order["status"],Order["status"][]>={created:["pending_approval","approved","cancelled"],pending_approval:["approved","rejected","cancelled"],approved:["processing","rejected","cancelled"],processing:["paid","failed"],paid:[],rejected:[],failed:["approved"],cancelled:[]};if(!allowed[o.status].includes(next))throw new GatewayError("ORDER_STATE",`Invalid transition ${o.status} -> ${next}`,409);o.status=next;o.updatedAt=new Date().toISOString();return o; }
}
