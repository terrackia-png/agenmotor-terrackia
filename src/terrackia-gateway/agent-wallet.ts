import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { WalletLedger } from "./ledger.js";
import { AgentSpendPolicy, Currency, GatewayError } from "./types.js";

/** Durable agent wallet. Scheduled records are intents only and never execute payments. */
export class AgentWallet {
  private schedules=new Map<string,{agentId:string;amountMinor:number;currency:Currency;purpose:string;runAt:string;status:"scheduled"|"due"|"cancelled"}>();
  constructor(private ledger:WalletLedger,private policies:Map<string,AgentSpendPolicy>,private db?:Database.Database) {
    if (!db) return;
    db.exec("CREATE TABLE IF NOT EXISTS wallet_schedules (" +
      "id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, amount_minor INTEGER NOT NULL, currency TEXT NOT NULL, " +
      "purpose TEXT NOT NULL, run_at TEXT NOT NULL, status TEXT NOT NULL);");
    const rows=db.prepare("SELECT id,agent_id,amount_minor,currency,purpose,run_at,status FROM wallet_schedules").all() as Array<Record<string,string|number>>;
    for(const r of rows) this.schedules.set(String(r.id),{
      agentId:String(r.agent_id),amountMinor:Number(r.amount_minor),currency:r.currency as Currency,
      purpose:String(r.purpose),runAt:String(r.run_at),status:r.status as "scheduled"|"due"|"cancelled"
    });
  }
  private persist(id:string,s:{agentId:string;amountMinor:number;currency:Currency;purpose:string;runAt:string;status:"scheduled"|"due"|"cancelled"}) {
    this.db?.prepare("INSERT INTO wallet_schedules(id,agent_id,amount_minor,currency,purpose,run_at,status) VALUES(?,?,?,?,?,?,?) " +
      "ON CONFLICT(id) DO UPDATE SET status=excluded.status").run(id,s.agentId,s.amountMinor,s.currency,s.purpose,s.runAt,s.status);
  }
  getBalance(agentId:string,currency:Currency) {
    if(!this.policies.get(agentId)?.enabled)throw new GatewayError("AGENT_WALLET_DISABLED","Wallet disabled",403);
    return {agentId,currency,balanceMinor:this.ledger.balance(agentId,currency)};
  }
  schedule(input:{agentId:string;amountMinor:number;currency:Currency;purpose:string;runAt:string}) {
    const p=this.policies.get(input.agentId);
    if(!p?.enabled)throw new GatewayError("AGENT_WALLET_DISABLED","Wallet disabled",403);
    if(!Number.isSafeInteger(input.amountMinor)||!p.allowedCurrencies.includes(input.currency)||input.amountMinor<=0||input.amountMinor>p.maxPerOrderMinor)
      throw new GatewayError("SCHEDULE_POLICY","Scheduled payment violates policy",403);
    const when=Date.parse(input.runAt);
    if(!Number.isFinite(when)||when<=Date.now())throw new GatewayError("SCHEDULE_TIME","Schedule must be in the future");
    if(!input.purpose?.trim())throw new GatewayError("SCHEDULE_PURPOSE","Schedule purpose is required");
    const id=randomUUID(),s={...input,status:"scheduled" as const};
    this.persist(id,s);this.schedules.set(id,s);return {id,...s};
  }
  listSchedules(agentId:string){return [...this.schedules.entries()].filter(([,s])=>s.agentId===agentId).map(([id,s])=>({id,...s}));}
  cancelSchedule(agentId:string,id:string) {
    const s=this.schedules.get(id);
    if(!s||s.agentId!==agentId)throw new GatewayError("SCHEDULE_NOT_FOUND","Schedule not found",404);
    if(s.status!=="scheduled")throw new GatewayError("SCHEDULE_STATE","Schedule cannot be cancelled",409);
    const updated={...s,status:"cancelled" as const};this.persist(id,updated);this.schedules.set(id,updated);return {id,...updated};
  }
  /** Scheduler emits intents only; an OrderService + human approval is still required. */
  dueIntents(now=Date.now()) {
    const due=[] as Array<{scheduleId:string;agentId:string;amountMinor:number;currency:Currency;purpose:string}>;
    for(const [id,s] of this.schedules)if(s.status==="scheduled"&&Date.parse(s.runAt)<=now){
      const updated={...s,status:"due" as const};this.persist(id,updated);this.schedules.set(id,updated);
      due.push({scheduleId:id,agentId:s.agentId,amountMinor:s.amountMinor,currency:s.currency,purpose:s.purpose});
    }
    return due;
  }
}
