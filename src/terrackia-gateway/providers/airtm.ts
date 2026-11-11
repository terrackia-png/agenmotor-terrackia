import { Order, PaymentProvider, GatewayError } from "../types.js";

export interface AirtmInboundReceipt {
  providerReference: string;
  amountMinor: number;
  currency: "USD";
  receivedAt: string;
  status: "confirmed";
}

/**
 * Airtm inbound adapter boundary.
 * The verifier must be implemented against Airtm's approved merchant API/webhook
 * contract and injected by the deployment. No guessed endpoint or synthetic receipt
 * is accepted by this module.
 */
export class AirtmProvider implements PaymentProvider {
  readonly rail="airtm" as const;
  constructor(private inboundVerifier?: (payload:string,headers:Record<string,string>)=>Promise<AirtmInboundReceipt>) {}

  async createCheckout(_order:Order):Promise<{redirectUrl:string;providerRef:string}> {
    throw new GatewayError("AIRTM_INBOUND_ONLY","Airtm is configured as an inbound USD receiving rail, not an outbound checkout",405);
  }

  simulateInbound(input:{reference:string;amountMinor:number}):AirtmInboundReceipt {
    if(process.env.TERRACKIA_GATEWAY_MODE!=="mock")
      throw new GatewayError("SANDBOX_DISABLED","Airtm simulation requires TERRACKIA_GATEWAY_MODE=mock",404);
    if(!input.reference?.trim()||!Number.isSafeInteger(input.amountMinor)||input.amountMinor<=0)
      throw new GatewayError("SANDBOX_INPUT","A unique reference and positive amountMinor are required");
    return {providerReference:input.reference,amountMinor:input.amountMinor,currency:"USD",
      receivedAt:new Date().toISOString(),status:"confirmed"};
  }

  async verifyInbound(payload:string,headers:Record<string,string>):Promise<AirtmInboundReceipt> {
    if(process.env.AIRTM_ENABLED!=="true"||!this.inboundVerifier)
      throw new GatewayError("AIRTM_DISABLED","Airtm inbound verification is disabled until the official merchant API contract and credentials are configured",503);
    const receipt=await this.inboundVerifier(payload,headers);
    if(!receipt.providerReference?.trim()||receipt.currency!=="USD"||
      !Number.isSafeInteger(receipt.amountMinor)||receipt.amountMinor<=0||
      receipt.status!=="confirmed"||!Number.isFinite(Date.parse(receipt.receivedAt)))
      throw new GatewayError("AIRTM_RECEIPT_INVALID","Airtm verifier returned an invalid inbound receipt",422);
    return receipt;
  }
}
