import { describe,it,expect } from "vitest";
import Database from "better-sqlite3";
import { AgentWallet } from "../agent-wallet.js";
import { WalletLedger } from "../ledger.js";
import { AgentSpendPolicy } from "../types.js";
const p:AgentSpendPolicy={agentId:"a",enabled:true,requireHumanApproval:true,maxPerOrderMinor:1000,dailyLimitMinor:1000,monthlyLimitMinor:5000,allowedCurrencies:["ARS"],allowedRails:["internal"]};
describe("AgentWallet",()=>it("schedules intents but only emits due items (never executes)",()=>{
 const wallet=new AgentWallet(new WalletLedger(new Database(":memory:")),new Map([["a",p]]));
 const s=wallet.schedule({agentId:"a",amountMinor:100,currency:"ARS",purpose:"test",runAt:new Date(Date.now()+60000).toISOString()});
 expect(s.status).toBe("scheduled");expect(wallet.dueIntents()).toHaveLength(0);
 expect(wallet.listSchedules("a")).toHaveLength(1);
}));
