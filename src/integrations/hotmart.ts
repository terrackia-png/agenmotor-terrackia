import { createHash, timingSafeEqual } from "node:crypto";

export const HOTMART_HOTTOK_HEADER = "x-hotmart-hottok";

export type HotmartAccessAction = "grant" | "revoke" | "hold" | "schedule_revoke" | "ignore";

export interface HotmartAccessEvent {
  id: string;
  event: string;
  creation_date: number;
  data: {
    product?: { id?: number | string; name?: string };
    buyer?: { email?: string };
    purchase?: {
      transaction?: string;
      status?: string;
      date_next_charge?: number | string;
    };
    subscription?: {
      id?: number | string;
      status?: string;
      date_next_charge?: number | string;
      subscriber?: { code?: string };
    };
    subscriber?: { email?: string; code?: string };
    date_next_charge?: number | string;
    [key: string]: unknown;
  };
}

export interface NormalizedHotmartEvent {
  eventId: string;
  eventName: string;
  occurredAt: number;
  transactionId: string;
  productId: string;
  buyerEmail: string;
  action: HotmartAccessAction;
  accessUntil: string | null;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Constant-time comparison; callers must never log either token. */
export function safeCompareHotmartToken(provided: string, expected: string): boolean {
  return timingSafeEqual(digest(provided), digest(expected));
}

/** Verify only the documented X-HOTMART-HOTTOK header (never query-string secrets). */
export function verifyHotmartHottok(headers: Record<string, string | string[] | undefined>, expectedToken: string): boolean {
  if (!expectedToken.trim()) throw new Error("HOTMART_HOTTOK is not configured");
  const raw = headers[HOTMART_HOTTOK_HEADER] ?? headers[HOTMART_HOTTOK_HEADER.toUpperCase()];
  const provided = Array.isArray(raw) ? raw[0] : raw;
  return typeof provided === "string" && safeCompareHotmartToken(provided.trim(), expectedToken.trim());
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validate only the stable envelope and identifiers needed by the entitlement layer. */
export function normalizeHotmartEvent(payload: unknown): NormalizedHotmartEvent {
  if (!isObject(payload) || !isObject(payload.data)) throw new Error("INVALID_HOTMART_PAYLOAD");
  const data = payload.data;
  const eventId = typeof payload.id === "string" ? payload.id.trim() : "";
  const eventName = typeof payload.event === "string" ? payload.event.trim() : "";
  const occurredAt = typeof payload.creation_date === "number" ? payload.creation_date : Number.NaN;
  const purchase = isObject(data.purchase) ? data.purchase : {};
  const product = isObject(data.product) ? data.product : {};
  const buyer = isObject(data.buyer) ? data.buyer : {};
  const subscription = isObject(data.subscription) ? data.subscription : {};
  const subscriber = isObject(data.subscriber) ? data.subscriber : {};
  const transactionId = typeof purchase.transaction === "string" ? purchase.transaction.trim() : "";
  const productId = product.id === undefined ? "" : String(product.id);
  const buyerEmail = typeof buyer.email === "string" ? buyer.email.trim().toLowerCase()
    : typeof subscriber.email === "string" ? subscriber.email.trim().toLowerCase() : "";

  if (!eventId || !eventName || !Number.isFinite(occurredAt) || occurredAt <= 0) {
    throw new Error("INVALID_HOTMART_ENVELOPE");
  }

  const actions: Record<string, HotmartAccessAction> = {
    PURCHASE_APPROVED: "grant",
    PURCHASE_COMPLETE: "grant",
    PURCHASE_CANCELED: "revoke",
    PURCHASE_REFUNDED: "revoke",
    PURCHASE_CHARGEBACK: "revoke",
    PURCHASE_PROTEST: "hold",
    PURCHASE_DELAYED: "hold",
    PURCHASE_EXPIRED: "hold",
    SUBSCRIPTION_CANCELLATION: "schedule_revoke",
  };
  const action = actions[eventName] ?? "ignore";
  if (action !== "ignore" && (!productId || !buyerEmail)) throw new Error("HOTMART_EVENT_MISSING_PRODUCT_OR_BUYER");
  if (["PURCHASE_APPROVED", "PURCHASE_COMPLETE", "PURCHASE_CANCELED", "PURCHASE_REFUNDED", "PURCHASE_CHARGEBACK", "PURCHASE_PROTEST", "PURCHASE_DELAYED", "PURCHASE_EXPIRED"].includes(eventName) && !transactionId) {
    throw new Error("HOTMART_EVENT_MISSING_TRANSACTION");
  }

  const nextCharge = data.date_next_charge ?? purchase.date_next_charge ?? subscription.date_next_charge;
  let accessUntil: string | null = null;
  if (action === "schedule_revoke" && nextCharge !== undefined) {
    if (typeof nextCharge !== "string" && typeof nextCharge !== "number") {
      throw new Error("INVALID_HOTMART_ACCESS_DATE");
    }
    const date = new Date(nextCharge);
    if (Number.isNaN(date.getTime())) throw new Error("INVALID_HOTMART_ACCESS_DATE");
    accessUntil = date.toISOString();
  }

  return { eventId, eventName, occurredAt, transactionId, productId, buyerEmail, action, accessUntil };
}

/** Compare provider event timestamps before applying a state change; protects against out-of-order deliveries. */
export function isHotmartEventNewer(incoming: NormalizedHotmartEvent, lastAppliedAt: number | null): boolean {
  return lastAppliedAt === null || incoming.occurredAt > lastAppliedAt;
}
