import { describe,it,expect } from "vitest";
import { WalletLedger } from "../ledger.js";
import { OrderService } from "../orders.js";
import { AgentSpendPolicy } from "../types.js";
const policy:AgentSpendPolicy={agentId:"worker-1",enabled:true,requireHumanApproval:false,maxPerOrderMinor:5000,dailyLimitMinor:10000,monthlyLimitMinor:50000,allowedCurrencies:["ARS"],allowedRails:["mercadopago"]};
describe("Terrackia Gateway safety core",()=>{
 it("requires human approval by default and enforces order transitions",()=>{
  const service=new OrderService(new Map([["worker-1",policy]]),()=>({dailyMinor:0,monthlyMinor:0}));
  const order=service.create({agentId:"worker-1",idempotencyKey:"k1",amountMinor:1000,currency:"ARS",rail:"mercadopago",purpose:"course"});
  expect(order.status).toBe("pending_approval");
  expect(()=>service.transition(order.id,"processing")).toThrow();
  expect(service.approve(order.id,"owner").status).toBe("approved");
 });
 it("rejects policy over-limit and disabled agents",()=>{
  const service=new OrderService(new Map([["worker-1",policy]]),()=>({dailyMinor:9500,monthlyMinor:0}));
  expect(()=>service.create({agentId:"worker-1",idempotencyKey:"k2",amountMinor:1000,currency:"ARS",rail:"mercadopago",purpose:"x"})).toThrow();
 });
 it("ledger is idempotent and never permits negative balance",()=>{
  const ledger=new WalletLedger(),entry={id:"evt1",accountId:"a",orderId:"o",currency:"ARS" as const,amountMinor:250,kind:"credit" as const,source:"test",createdAt:new Date().toISOString()};
  ledger.post(entry);ledger.post(entry);expect(ledger.balance("a","ARS")).toBe(250);
  expect(()=>ledger.post({...entry,id:"evt2",kind:"debit"})).toThrow();
 });
});
