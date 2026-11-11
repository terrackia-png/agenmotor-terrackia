import { createHmac,timingSafeEqual } from "node:crypto";
import { WalletLedger } from "../ledger.js";
import { GatewayError } from "../types.js";
/** HTTP-neutral webhook handler. Wire to framework route; verify signature + fetch payment from MP before credit. */
export function createMercadoPagoWebhook(input:{ledger:WalletLedger;accessToken?:string;secret?:string;apiBase?:string}) {
 const base=input.apiBase??"https://api.mercadopago.com";
 return async function handle(rawBody:string,headers:Record<string,string>){
  const signature=headers["x-signature"]??headers["X-Signature"],requestId=headers["x-request-id"]??headers["X-Request-Id"];
  const ts=signature?.match(/ts=([^,]+)/)?.[1],v1=signature?.match(/v1=([^,]+)/)?.[1];
  let event:any;try{event=JSON.parse(rawBody)}catch{throw new GatewayError("WEBHOOK_JSON","Invalid webhook body",400)}
  const paymentId=String(event?.data?.id??"");if(!input.secret||!ts||!v1||!requestId||!paymentId)throw new GatewayError("WEBHOOK_SIGNATURE","Missing signature fields",401);
  const manifest=`id:${paymentId};request-id:${requestId};ts:${ts};`,expected=createHmac("sha256",input.secret).update(manifest).digest("hex");
  let valid=false;try{valid=timingSafeEqual(Buffer.from(expected,"hex"),Buffer.from(v1,"hex"))}catch{}if(!valid)throw new GatewayError("WEBHOOK_SIGNATURE","Invalid signature",401);
  if(!input.accessToken)throw new GatewayError("MP_NOT_CONFIGURED","Payment verification unavailable",503);
  const res=await fetch(`${base}/v1/payments/${encodeURIComponent(paymentId)}`,{headers:{Authorization:`Bearer ${input.accessToken}`}});
  if(!res.ok)throw new GatewayError("MP_VERIFY_FAILED","Could not verify payment with Mercado Pago",502);
  const p=await res.json() as {id:number;status:string;external_reference?:string;currency_id:string;transaction_amount:number;metadata?:{order_id?:string;agent_id?:string}};
  if(p.status!=="approved")return {accepted:true,credited:false,status:p.status};
  const orderId=p.metadata?.order_id??p.external_reference,agentId=p.metadata?.agent_id;
  if(!orderId||!agentId||p.currency_id!=="ARS"||!Number.isFinite(p.transaction_amount)||p.transaction_amount<=0)throw new GatewayError("MP_PAYMENT_DATA","Verified payment lacks expected metadata",422);
  // Idempotent ledger key based on provider payment ID; credits are in minor units.
  input.ledger.post({id:`mp-payment-${p.id}`,accountId:agentId,orderId,currency:"ARS",amountMinor:Math.round(p.transaction_amount*100),kind:"credit",source:"mercadopago:verified-webhook",createdAt:new Date().toISOString()});
  return {accepted:true,credited:true,paymentId:String(p.id),orderId};
 };
}
