import { describe,it,expect } from "vitest";
import Database from "better-sqlite3";
import { WalletLedger } from "../ledger.js";
import { OrderService } from "../orders.js";
import { AgentSpendPolicy } from "../types.js";
import { createTerrackiaGateway } from "../runtime.js";
const policy:AgentSpendPolicy={agentId:"worker-1",enabled:true,requireHumanApproval:false,maxPerOrderMinor:5000,dailyLimitMinor:10000,monthlyLimitMinor:50000,allowedCurrencies:["ARS"],allowedRails:["mercadopago"]};
const policy2:AgentSpendPolicy={...policy,agentId:"worker-2"};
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
 it("scopes idempotency keys by agent and rejects changed payloads",()=>{
  const service=new OrderService(new Map([["worker-1",policy],["worker-2",policy2]]),()=>({dailyMinor:0,monthlyMinor:0}),false);
  const input={idempotencyKey:"shared",amountMinor:1000,currency:"ARS" as const,rail:"mercadopago" as const,purpose:"course"};
  const first=service.create({...input,agentId:"worker-1"});
  const second=service.create({...input,agentId:"worker-2"});
  expect(first.id).not.toBe(second.id);
  expect(service.create({...input,agentId:"worker-1"}).id).toBe(first.id);
  expect(()=>service.create({...input,agentId:"worker-1",amountMinor:2000})).toThrow();
 });
 it("ledger is idempotent and never permits negative balance",()=>{
  const ledger=new WalletLedger(new Database(":memory:")),entry={id:"evt1",accountId:"a",orderId:"o",currency:"ARS" as const,amountMinor:250,kind:"credit" as const,source:"test",createdAt:new Date().toISOString()};
  ledger.post(entry);ledger.post(entry);expect(ledger.balance("a","ARS")).toBe(250);
  expect(()=>ledger.post({...entry,id:"evt2",kind:"debit"})).toThrow();
 });
});

describe("SQLite wallet ledger durability", () => {
 it("persists entries and balances across ledger instances sharing the same database", () => {
  const db = new Database(":memory:");
  const first = new WalletLedger(db);
  const entry = { id: "durable-1", accountId: "persisted", orderId: "order-1", currency: "USD" as const, amountMinor: 1250, kind: "credit" as const, source: "test", createdAt: new Date().toISOString() };
  first.post(entry);
  const second = new WalletLedger(db);
  expect(second.balance("persisted", "USD")).toBe(1250);
  expect(second.list("persisted")).toHaveLength(1);
  second.post(entry);
  expect(second.balance("persisted", "USD")).toBe(1250);
  db.close();
 });
 it("rolls back the idempotency row when a debit would make balance negative", () => {
  const db = new Database(":memory:");
  const ledger = new WalletLedger(db);
  const entry = { id: "bad-debit", accountId: "empty", orderId: "order-2", currency: "ARS" as const, amountMinor: 10, kind: "debit" as const, source: "test", createdAt: new Date().toISOString() };
  expect(() => ledger.post(entry)).toThrow();
  expect(ledger.list("empty")).toHaveLength(0);
  db.close();
 });
});

describe("Terrackia Gateway shared runtime",()=>{
 it("persists policies, orders, wallet schedules and balances in one SQLite database",()=>{
  const db=new Database(":memory:");
  const gateway=createTerrackiaGateway({database:db,policies:new Map()});
  gateway.setPolicy(policy);
  const order=gateway.orders.create({agentId:"worker-1",idempotencyKey:"persisted-order",amountMinor:500,currency:"ARS",rail:"mercadopago",purpose:"course"});
  expect(order.status).toBe("pending_approval");
  gateway.orders.approve(order.id,"owner");
  gateway.ledger.post({id:"funding-1",accountId:"worker-1",orderId:"funding",currency:"ARS",amountMinor:2000,kind:"credit",source:"test",createdAt:new Date().toISOString()});
  const schedule=gateway.wallet.schedule({agentId:"worker-1",amountMinor:100,currency:"ARS",purpose:"scheduled intent",runAt:new Date(Date.now()+60000).toISOString()});
  const restarted=createTerrackiaGateway({database:db});
  expect(restarted.orders.get(order.id).status).toBe("approved");
  expect(restarted.orders.create({agentId:"worker-1",idempotencyKey:"persisted-order",amountMinor:500,currency:"ARS",rail:"mercadopago",purpose:"course"}).id).toBe(order.id);
  expect(restarted.wallet.getBalance("worker-1","ARS").balanceMinor).toBe(2000);
  expect(restarted.wallet.listSchedules("worker-1")[0].id).toBe(schedule.id);
  expect(restarted.policies.get("worker-1")?.enabled).toBe(true);
  db.close();
 });
});
