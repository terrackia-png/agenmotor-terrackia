import { createHmac, timingSafeEqual } from "node:crypto";
import { Order, PaymentProvider, GatewayError } from "../types.js";
/** Mercado Pago Checkout Pro adapter. Secrets are read only from backend env. */
export class MercadoPagoProvider implements PaymentProvider {
  readonly rail="mercadopago" as const;
  constructor(private accessToken=process.env.MP_ACCESS_TOKEN,private webhookSecret=process.env.MP_WEBHOOK_SECRET,private apiBase="https://api.mercadopago.com") {}
  async createCheckout(order:Order):Promise<{redirectUrl:string;providerRef:string}> {
    if(process.env.TERRACKIA_GATEWAY_MODE==="mock") {
      return {redirectUrl:"http://127.0.0.1:8788/v1/gateway/sandbox/checkout/"+encodeURIComponent(order.id),providerRef:"sandbox-mp:"+order.id};
    }
    if(!this.accessToken)throw new GatewayError("MP_NOT_CONFIGURED","Mercado Pago is not configured",503);
    if(order.currency!=="ARS")throw new GatewayError("MP_CURRENCY","Mercado Pago checkout currently accepts ARS only");
    const response=await fetch(`${this.apiBase}/checkout/preferences`,{method:"POST",headers:{"Authorization":`Bearer ${this.accessToken}`,"Content-Type":"application/json","X-Idempotency-Key":order.id},body:JSON.stringify({items:[{id:order.id,title:order.purpose,quantity:1,currency_id:"ARS",unit_price:order.amountMinor/100}],external_reference:order.id,metadata:{order_id:order.id,agent_id:order.agentId},back_urls:{success:process.env.MP_SUCCESS_URL,cancel:process.env.MP_CANCEL_URL,pending:process.env.MP_PENDING_URL},auto_return:"approved",notification_url:process.env.MP_WEBHOOK_URL})});
    const data=await response.json() as {id?:string;init_point?:string;message?:string};
    if(!response.ok||!data.id||!data.init_point)throw new GatewayError("MP_CHECKOUT_FAILED",data.message??"Checkout preference failed",502);
    return {redirectUrl:data.init_point,providerRef:data.id};
  }
  async verifyWebhook(rawBody:string,headers:Record<string,string>):Promise<boolean>{
    if(!this.webhookSecret)return false;
    const signature=headers["x-signature"]??headers["X-Signature"],requestId=headers["x-request-id"]??headers["X-Request-Id"];
    const ts=signature?.match(/ts=([^,]+)/)?.[1],v1=signature?.match(/v1=([^,]+)/)?.[1],dataId=(()=>{try{return (JSON.parse(rawBody) as {data?:{id?:string}}).data?.id??""}catch{return ""}})();
    if(!ts||!v1||!requestId||!dataId)return false;
    const manifest=`id:${dataId};request-id:${requestId};ts:${ts};`;
    const expected=createHmac("sha256",this.webhookSecret).update(manifest).digest("hex");
    try{return timingSafeEqual(Buffer.from(expected,"hex"),Buffer.from(v1,"hex"));}catch{return false;}
  }
}
