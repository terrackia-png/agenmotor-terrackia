import { Order, PaymentProvider, GatewayError } from "../types.js";
/** Airtm integration scaffold: no undocumented API calls and no automatic settlement. */
export class AirtmProvider implements PaymentProvider {
  readonly rail="airtm" as const;
  async createCheckout(_order:Order):Promise<{redirectUrl:string;providerRef:string}> {
    if(process.env.AIRTM_ENABLED!=="true")throw new GatewayError("AIRTM_DISABLED","Airtm connector is disabled until credentials/API contract are configured",503);
    throw new GatewayError("AIRTM_NOT_IMPLEMENTED","Airtm settlement adapter requires verified merchant API credentials and contract",501);
  }
}
