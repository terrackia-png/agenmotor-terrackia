import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { AgentSpendPolicy, Currency, GatewayError } from "./types.js";
import { WalletLedger } from "./ledger.js";
import { OrderService } from "./orders.js";
import { AgentWallet } from "./agent-wallet.js";
import { MercadoPagoProvider } from "./providers/mercadopago.js";
import { AirtmProvider } from "./providers/airtm.js";
import { createMercadoPagoWebhook } from "./webhooks/mercadopago.js";

export interface TerrackiaGatewayOptions {
  policies: Map<string, AgentSpendPolicy>;
  database?: Database;
  requireHumanApproval?: boolean;
  airtmInboundVerifier?: ConstructorParameters<typeof AirtmProvider>[0];
}

export function openGatewayDatabase(): Database {
  const filename=resolve(process.env.TERRACKIA_GATEWAY_DB||resolve(homedir(),".automaton","terrackia-gateway.sqlite"));
  mkdirSync(dirname(filename),{recursive:true,mode:0o700});
  const db=new Database(filename);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  return db;
}

/** One shared SQLite connection backs orders, ledger and agent wallet schedules. */
export function createTerrackiaGateway(options:TerrackiaGatewayOptions) {
  const db=options.database??openGatewayDatabase();
  const ownsDatabase=!options.database;
  const ledger=new WalletLedger(db);
  const usage=(agentId:string,currency:Currency)=>{
    const now=new Date(),dayStart=new Date(now);dayStart.setHours(0,0,0,0);
    const monthStart=new Date(now.getFullYear(),now.getMonth(),1);
    const entries=ledger.list(agentId).filter(e=>e.currency===currency&&(e.kind==="debit"||e.kind==="hold"));
    return {
      dailyMinor:entries.filter(e=>Date.parse(e.createdAt)>=dayStart.getTime()).reduce((n,e)=>n+e.amountMinor,0),
      monthlyMinor:entries.filter(e=>Date.parse(e.createdAt)>=monthStart.getTime()).reduce((n,e)=>n+e.amountMinor,0),
    };
  };
  const orders=new OrderService(options.policies,usage,options.requireHumanApproval??true,db);
  const wallet=new AgentWallet(ledger,options.policies,db);
  const mercadopago=new MercadoPagoProvider();
  const airtm=new AirtmProvider(options.airtmInboundVerifier);

  async function startCheckout(orderId:string) {
    let order=orders.get(orderId);
    if(order.status!=="approved")
      throw new GatewayError("ORDER_APPROVAL_REQUIRED","Order must be approved before contacting a payment provider",409);
    const provider=order.rail==="mercadopago"?mercadopago:order.rail==="airtm"?airtm:undefined;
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
  });

  return {
    db,ledger,orders,wallet,providers:{mercadopago,airtm},
    startCheckout,mercadoPagoWebhook,
    close(){if(ownsDatabase&&db.open)db.close();},
  };
}
