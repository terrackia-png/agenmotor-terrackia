import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { AgentSpendPolicy, Currency, GatewayError, Order } from "./types.js";
import { WalletLedger } from "./ledger.js";
import { OrderService } from "./orders.js";
import { AgentWallet } from "./agent-wallet.js";
import { MercadoPagoProvider } from "./providers/mercadopago.js";
import { AirtmProvider, AirtmInboundReceipt } from "./providers/airtm.js";
import { createMercadoPagoWebhook } from "./webhooks/mercadopago.js";

export interface TerrackiaGatewayOptions {
  policies?: Map<string, AgentSpendPolicy>;
  database?: Database.Database;
  requireHumanApproval?: boolean;
  airtmInboundVerifier?: ConstructorParameters<typeof AirtmProvider>[0];
}

export function openGatewayDatabase(): Database.Database {
  const filename=resolve(process.env.TERRACKIA_GATEWAY_DB||resolve(process.env.AGENMOTOR_HOME || process.env.AUTOMATON_HOME || resolve(homedir(),".agenmotor"),"terrackia-gateway.sqlite"));
  mkdirSync(dirname(filename),{recursive:true,mode:0o700});
  const db=new Database(filename);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  return db;
}

/** One shared SQLite connection backs orders, ledger and agent wallet schedules. */
export interface TerrackiaGatewayRuntime {
  db: Database.Database;
  ledger: WalletLedger;
  orders: OrderService;
  wallet: AgentWallet;
  policies: Map<string, AgentSpendPolicy>;
  providers: { mercadopago: MercadoPagoProvider; airtm: AirtmProvider };
  capabilities: {
    mercadoPagoCheckoutConfigured: boolean;
    mercadoPagoSettlementConfigured: boolean;
    airtmInboundEnabled: boolean;
    sandboxMode: boolean;
  };
  setPolicy(policy: AgentSpendPolicy): AgentSpendPolicy;
  startCheckout(orderId: string): Promise<Order & { redirectUrl: string }>;
  mercadoPagoWebhook: ReturnType<typeof createMercadoPagoWebhook>;
  sandboxSettleOrder(orderId: string, paymentId: string): {
    accepted: true; duplicate: boolean; order: Order;
  };
  sandboxCreditAirtm(input: { reference: string; amountMinor: number }): {
    accepted: true; simulated: true; receipt: AirtmInboundReceipt;
  };
  close(): void;
}

function createTerrackiaGatewayInternal(options: TerrackiaGatewayOptions): TerrackiaGatewayRuntime {
  const db: Database.Database = options.database ?? openGatewayDatabase();
  const ownsDatabase=!options.database;
  db.exec("CREATE TABLE IF NOT EXISTS gateway_agent_policies (agent_id TEXT PRIMARY KEY, policy_json TEXT NOT NULL, updated_at TEXT NOT NULL);");
  const policies=options.policies??new Map<string,AgentSpendPolicy>();
  const stored=db.prepare("SELECT policy_json FROM gateway_agent_policies").all() as Array<{policy_json:string}>;
  for(const row of stored){const p=JSON.parse(row.policy_json) as AgentSpendPolicy;policies.set(p.agentId,p);}
  const ledger=new WalletLedger(db);
  const usage=(agentId:string,currency:Currency)=>{
    const now=new Date(),dayStart=new Date(now);dayStart.setHours(0,0,0,0);
    const monthStart=new Date(now.getFullYear(),now.getMonth(),1);
    const entries=ledger.list(agentId).filter(e=>e.currency===currency&&(e.kind==="debit"||e.kind==="hold"||e.kind==="release"));
    return {
      dailyMinor:entries.filter(e=>Date.parse(e.createdAt)>=dayStart.getTime()).reduce((n,e)=>n+(e.kind==="release"?-e.amountMinor:e.amountMinor),0),
      monthlyMinor:entries.filter(e=>Date.parse(e.createdAt)>=monthStart.getTime()).reduce((n,e)=>n+(e.kind==="release"?-e.amountMinor:e.amountMinor),0),
    };
  };
  const orders=new OrderService(policies,usage,options.requireHumanApproval??true,db);
  const wallet=new AgentWallet(ledger,policies,db);
  const mercadopago=new MercadoPagoProvider();
  const airtm=new AirtmProvider(options.airtmInboundVerifier);

  async function startCheckout(orderId:string) {
    if (process.env.TERRACKIA_LOCAL_ONLY === "true") {
      throw new GatewayError("ZERO_SPEND_LOCAL_ONLY", "External checkout is disabled in Terrackia local-only mode", 403);
    }
    let order=orders.get(orderId);
    if(order.status!=="approved")
      throw new GatewayError("ORDER_APPROVAL_REQUIRED","Order must be approved before contacting a payment provider",409);
    if(order.rail==="airtm")throw new GatewayError("AIRTM_INBOUND_ONLY","Airtm receives inbound USD transfers; it does not create outbound checkout orders",405);
    const provider=order.rail==="mercadopago"?mercadopago:undefined;
    if(!provider)throw new GatewayError("PAYMENT_RAIL_UNSUPPORTED","Internal rail does not create an external checkout",400);
    order=orders.transition(orderId,"processing");
    try {
      const checkout=await provider.createCheckout(order);
      order=orders.setProviderRef(orderId,checkout.providerRef);
      return {...order,redirectUrl:checkout.redirectUrl};
    } catch(error) {
      orders.transition(orderId,"failed");
      throw error;
    }
  }

  const mercadoPagoWebhook=createMercadoPagoWebhook({
    orders,accessToken:process.env.MP_ACCESS_TOKEN,secret:process.env.MP_WEBHOOK_SECRET,
    onApprovedPayment:({paymentId,orderId,amountMinor,currency})=>{
      const settle=db.transaction(()=>{
        orders.transition(orderId,"paid");
        ledger.post({id:"mp:"+paymentId,accountId:"terrackia:revenue:mercadopago",orderId,
          currency,amountMinor,kind:"credit",source:"mercadopago:verified-payment",createdAt:new Date().toISOString()});
      });
      settle.immediate();
    },
  });

  return {
    db,ledger,orders,wallet,policies,providers:{mercadopago,airtm},
    capabilities:{
      mercadoPagoCheckoutConfigured:process.env.TERRACKIA_LOCAL_ONLY !== "true" && !!process.env.MP_ACCESS_TOKEN,
      mercadoPagoSettlementConfigured:process.env.TERRACKIA_LOCAL_ONLY !== "true" && !!process.env.MP_ACCESS_TOKEN&&!!process.env.MP_WEBHOOK_SECRET&&!!process.env.MP_WEBHOOK_URL,
      airtmInboundEnabled:process.env.TERRACKIA_LOCAL_ONLY !== "true" && process.env.AIRTM_ENABLED==="true"&&!!options.airtmInboundVerifier,
      sandboxMode:process.env.TERRACKIA_LOCAL_ONLY !== "true" && process.env.TERRACKIA_GATEWAY_MODE==="mock",
    },
    setPolicy(policy:AgentSpendPolicy){
      if(!policy.agentId?.trim()||!Array.isArray(policy.allowedCurrencies)||!Array.isArray(policy.allowedRails)||
        !Number.isSafeInteger(policy.maxPerOrderMinor)||policy.maxPerOrderMinor<=0||
        !Number.isSafeInteger(policy.dailyLimitMinor)||policy.dailyLimitMinor<policy.maxPerOrderMinor||
        !Number.isSafeInteger(policy.monthlyLimitMinor)||policy.monthlyLimitMinor<policy.dailyLimitMinor)
        throw new GatewayError("POLICY_INVALID","Agent spend policy is invalid");
      db.prepare("INSERT INTO gateway_agent_policies(agent_id,policy_json,updated_at) VALUES(?,?,?) " +
        "ON CONFLICT(agent_id) DO UPDATE SET policy_json=excluded.policy_json,updated_at=excluded.updated_at")
        .run(policy.agentId,JSON.stringify(policy),new Date().toISOString());
      policies.set(policy.agentId,policy);return policy;
    },
    startCheckout,mercadoPagoWebhook,
    sandboxSettleOrder(orderId:string,paymentId:string){
      if(process.env.TERRACKIA_GATEWAY_MODE!=="mock")throw new GatewayError("SANDBOX_DISABLED","Gateway mock mode is disabled",404);
      if(!orderId.trim()||!paymentId.trim())throw new GatewayError("SANDBOX_INPUT","orderId and paymentId are required");
      const order=orders.get(orderId);
      if(order.rail!=="mercadopago"||order.currency!=="ARS")throw new GatewayError("SANDBOX_RAIL","Sandbox settlement only supports Mercado Pago ARS orders",422);
      if(order.status==="paid")return {accepted:true,duplicate:true,order};
      if(order.status!=="processing")throw new GatewayError("ORDER_STATE","Order must be approved and checked out before sandbox settlement",409);
      const settle=db.transaction(()=>{
        const paid=orders.transition(orderId,"paid");
        ledger.post({id:"sandbox:mp:"+paymentId,accountId:"terrackia:revenue:mercadopago",orderId,
          currency:"ARS",amountMinor:order.amountMinor,kind:"credit",source:"sandbox:mercadopago:simulated",createdAt:new Date().toISOString()});
        return paid;
      });
      return {accepted:true,duplicate:false,order:settle.immediate()};
    },
    sandboxCreditAirtm(input:{reference:string;amountMinor:number}){
      if(process.env.TERRACKIA_GATEWAY_MODE!=="mock")throw new GatewayError("SANDBOX_DISABLED","Gateway mock mode is disabled",404);
      const receipt=airtm.simulateInbound(input);
      const credit=db.transaction(()=>{
        ledger.post({id:"sandbox:airtm:"+receipt.providerReference,accountId:"terrackia:revenue:airtm",orderId:"sandbox:airtm:"+receipt.providerReference,
          currency:receipt.currency,amountMinor:receipt.amountMinor,kind:"credit",source:"sandbox:airtm:simulated",createdAt:receipt.receivedAt});
      });
      credit.immediate();
      return {accepted:true,simulated:true,receipt};
    },
    close(){if(ownsDatabase&&db.open)db.close();},
  };
}

/** Public factory with an explicit, declaration-safe contract. */
export const createTerrackiaGateway: (options: TerrackiaGatewayOptions) => TerrackiaGatewayRuntime = createTerrackiaGatewayInternal;
