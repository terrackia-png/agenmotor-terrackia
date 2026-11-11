import { randomUUID } from "node:crypto";
import { WalletLedger } from "./ledger.js";
import { AgentSpendPolicy, Currency, GatewayError, LedgerEntry } from "./types.js";
/** Agent wallet API: read balances and submit guarded, scheduled intents. Never executes without approval. */
export class AgentWallet {
  private schedules=new Map<string,{agentId:string;amountMinor:number;currency:Currency;purpose:string;runAt:string;status:"scheduled"|"due"|"cancelled"}>();
  constructor(private ledger:WalletLedger,private policies:Map<string,AgentSpendPolicy>){}
  getBalance(agentId:string,currency:Currency){if(!this.policies.get(agentId)?.enabled)throw new GatewayError("AGENT_WALLET_DISABLED","Wallet disabled",403);return {agentId,currency,balanceMinor:this.ledger.balance(agentId,currency)};}
  schedule(input:{agentId:string;amountMinor:number;currency:Currency;purpose:string;runAt:string}){
    const p=this.policies.get(input.agentId);if(!p?.enabled)throw new GatewayError("AGENT_WALLET_DISABLED","Wallet disabled",403);
    if(!p.allowedCurrencies.includes(input.currency)||input.amountMinor<=0||input.amountMinor>p.maxPerOrderMinor)throw new GatewayError("SCHEDULE_POLICY","Scheduled payment violates policy",403);
    const when=Date.parse(input.runAt);if(!Number.isFinite(when)||when<=Date.now())throw new GatewayError("SCHEDULE_TIME","Schedule must be in the future");
    const id=randomUUID();this.schedules.set(id,{...input,status:"scheduled"});return {id,...this.schedules.get(id)};
  }
  listSchedules(agentId:string){return [...this.schedules.entries()].filter(([,s])=>s.agentId===agentId).map(([id,s])=>({id,...s}));}
  cancelSchedule(agentId:string,id:string){const s=this.schedules.get(id);if(!s||s.agentId!==agentId)throw new GatewayError("SCHEDULE_NOT_FOUND","Schedule not found",404);if(s.status!=="scheduled")throw new GatewayError("SCHEDULE_STATE","Schedule cannot be cancelled",409);s.status="cancelled";return {id,...s};}
  /** Called by trusted scheduler; returns intents only. Human approval/order creation is still required. */
  dueIntents(now=Date.now()){const due=[] as Array<{scheduleId:string;agentId:string;amountMinor:number;currency:Currency;purpose:string}>;for(const [id,s] of this.schedules){if(s.status==="scheduled"&&Date.parse(s.runAt)<=now){s.status="due";due.push({scheduleId:id,agentId:s.agentId,amountMinor:s.amountMinor,currency:s.currency,purpose:s.purpose});}}return due;}
}
