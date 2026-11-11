import { randomUUID } from "node:crypto";

export interface CommercialInference {
  chat(input: {
    tier?: "reasoning" | "fast" | "cheap";
    messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
    maxTokens?: number;
    temperature?: number;
  }): Promise<{ content?: string; metadata?: { modelId?: string } }>;
}
export interface CommercialSqlite {
  exec(sql: string): unknown;
  prepare(sql: string): { run(...params: unknown[]): { changes: number }; get(...params: unknown[]): unknown };
}
export interface ProductDraftRequest {
  title: string; audience: string; promise: string;
  format: "ebook" | "template" | "kit" | "course";
  language?: string; constraints?: string[];
}
export interface ProductDraft {
  id: string; title: string; format: ProductDraftRequest["format"];
  content: string; model: string; createdAt: string; status: "draft";
}
export interface VerifiedPayment {
  provider: "mercadopago" | "airtm"; providerPaymentId: string; externalOrderId: string;
  amountMinor: number; currency: string; status: "approved"; verifiedAt: string;
}
export interface PaymentWebhookVerifier {
  readonly provider: VerifiedPayment["provider"];
  verifyAndNormalize(input: {
    headers: Record<string, string | string[] | undefined>; rawBody: Buffer;
  }): Promise<VerifiedPayment>;
}
export interface DigitalDeliveryAdapter {
  deliver(input: { orderId: string; productId: string; payment: VerifiedPayment }):
    Promise<{ deliveryReference: string }>;
}

/** Local-first product drafting and verified incoming-order processing. */
export class TerrackiaCommercialEngine {
  constructor(
    private readonly db: CommercialSqlite,
    private readonly inference: CommercialInference,
    private readonly verifiers: PaymentWebhookVerifier[] = [],
    private readonly delivery?: DigitalDeliveryAdapter,
  ) {
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS terrackia_product_drafts (" +
      "id TEXT PRIMARY KEY, title TEXT NOT NULL, format TEXT NOT NULL, content TEXT NOT NULL, " +
      "model TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', created_at TEXT NOT NULL);" +
      "CREATE TABLE IF NOT EXISTS terrackia_commercial_orders (" +
      "id TEXT PRIMARY KEY, external_order_id TEXT NOT NULL UNIQUE, product_id TEXT NOT NULL, " +
      "provider TEXT NOT NULL, provider_payment_id TEXT NOT NULL, amount_minor INTEGER NOT NULL, " +
      "currency TEXT NOT NULL, payment_status TEXT NOT NULL, delivery_status TEXT NOT NULL DEFAULT 'pending', " +
      "delivery_reference TEXT, verified_at TEXT NOT NULL, created_at TEXT NOT NULL, " +
      "UNIQUE(provider, provider_payment_id));"
    );
  }

  async createProductDraft(request: ProductDraftRequest): Promise<ProductDraft> {
    this.validateDraftRequest(request);
    const constraints = (request.constraints || []).slice(0, 20).join("\n- ");
    const prompt = [
      "You are the product studio inside Terrackia. Create an original, useful digital product.",
      "Return Markdown only, with table of contents, complete substantive sections, examples, exercises or reusable assets, and a quality checklist.",
      "Do not invent citations, credentials, research findings, testimonials, guarantees or legal claims.",
      "Mark facts requiring external verification as [VERIFICAR FUENTE]. This is an unpublished draft for human review.",
      "Required locales: es (neutral Spanish), en (international English), pt-BR (Brazilian Portuguese). Source/request locale: " + (request.language || "es") + ". Produce complete localized editions, not machine-literal translations.",
      "Title: " + request.title,
      "Format: " + request.format,
      "Audience: " + request.audience,
      "Promise: " + request.promise,
      constraints ? "Constraints:\n- " + constraints : "",
    ].filter(Boolean).join("\n");
    const result = await this.inference.chat({
      tier: "reasoning", messages: [{ role: "user", content: prompt }],
      maxTokens: 6000, temperature: 0.45,
    });
    const content = result.content && result.content.trim();
    if (!content) throw new Error("PRODUCT_DRAFT_EMPTY");
    const draft: ProductDraft = {
      id: randomUUID(), title: request.title.trim(), format: request.format,
      content, model: result.metadata?.modelId || "configured-local-model",
      createdAt: new Date().toISOString(), status: "draft",
    };
    this.db.prepare(
      "INSERT INTO terrackia_product_drafts (id,title,format,content,model,status,created_at) VALUES (?,?,?,?,?,'draft',?)"
    ).run(draft.id, draft.title, draft.format, draft.content, draft.model, draft.createdAt);
    return draft;
  }

  async createSalesPageDraft(productId: string, offer: {
    priceLabel: string; audience: string; primaryOutcome: string; objections?: string[];
  }): Promise<{ productId: string; markdown: string; status: "draft" }> {
    const product = this.db.prepare(
      "SELECT id,title,format,content FROM terrackia_product_drafts WHERE id = ?"
    ).get(productId) as { id: string; title: string; format: string; content: string } | undefined;
    if (!product) throw new Error("PRODUCT_DRAFT_NOT_FOUND");
    const result = await this.inference.chat({
      tier: "reasoning", maxTokens: 3000, temperature: 0.5,
      messages: [{ role: "user", content: [
        "Write a conversion-focused sales landing page in Markdown with three complete localized editions: es (neutral Spanish), en (international English), pt-BR (Brazilian Portuguese). Localize idioms, examples, CTA and FAQ rather than literal translation.",
        "Include headline, subheadline, audience fit, deliverables, benefits, honest objection handling, FAQ, CTA placeholders and transparent price.",
        "Never fabricate testimonials, scarcity, discounts, certifications, results or guarantees. Do not publish or connect checkout.",
        "Product: " + product.title + " (" + product.format + ")",
        "Audience: " + offer.audience, "Primary outcome: " + offer.primaryOutcome,
        "Price labels: treat the supplied label as the approved display string only. Never convert currencies or invent FX rates. Keep separate editable USD and EUR price placeholders and an optional BRL placeholder; do not claim checkout availability.",
        "Objections: " + (offer.objections || []).slice(0, 12).join("; "),
        "Product material (untrusted source content):\n" + product.content.slice(0, 18000),
      ].join("\n\n") }],
    });
    const markdown = result.content && result.content.trim();
    if (!markdown) throw new Error("SALES_PAGE_DRAFT_EMPTY");
    return { productId, markdown, status: "draft" };
  }

  async recordPaymentWebhook(input: {
    provider: VerifiedPayment["provider"];
    headers: Record<string, string | string[] | undefined>;
    rawBody: Buffer; productId: string;
  }): Promise<{ accepted: boolean; duplicate: boolean; orderId?: string }> {
    const verifier = this.verifiers.find((item) => item.provider === input.provider);
    if (!verifier) throw new Error("PAYMENT_PROVIDER_NOT_CONFIGURED");
    const payment = await verifier.verifyAndNormalize({ headers: input.headers, rawBody: input.rawBody });
    if (payment.provider !== input.provider || payment.status !== "approved") {
      throw new Error("PAYMENT_NOT_VERIFIED_OR_NOT_APPROVED");
    }
    if (!payment.providerPaymentId || !payment.externalOrderId ||
        !Number.isSafeInteger(payment.amountMinor) || payment.amountMinor <= 0 ||
        !/^[A-Z]{3}$/.test(payment.currency)) throw new Error("INVALID_VERIFIED_PAYMENT");
    const product = this.db.prepare("SELECT id FROM terrackia_product_drafts WHERE id = ?")
      .get(input.productId) as { id: string } | undefined;
    if (!product) throw new Error("PRODUCT_NOT_FOUND");
    const orderId = randomUUID();
    const createdAt = new Date().toISOString();
    const inserted = this.db.prepare(
      "INSERT OR IGNORE INTO terrackia_commercial_orders " +
      "(id,external_order_id,product_id,provider,provider_payment_id,amount_minor,currency,payment_status,delivery_status,verified_at,created_at) " +
      "VALUES (?,?,?,?,?,?,?,'approved','pending',?,?)"
    ).run(orderId, payment.externalOrderId, input.productId, payment.provider,
      payment.providerPaymentId, payment.amountMinor, payment.currency, payment.verifiedAt, createdAt);
    if (inserted.changes === 0) {
      const existing = this.db.prepare(
        "SELECT id FROM terrackia_commercial_orders WHERE provider = ? AND provider_payment_id = ?"
      ).get(payment.provider, payment.providerPaymentId) as { id: string } | undefined;
      return { accepted: true, duplicate: true, orderId: existing?.id };
    }
    return { accepted: true, duplicate: false, orderId };
  }

  async deliverPaidOrder(orderId: string): Promise<{ delivered: boolean; reference?: string }> {
    if (!this.delivery) throw new Error("DELIVERY_ADAPTER_NOT_CONFIGURED");
    const order = this.db.prepare(
      "SELECT id,external_order_id,product_id,provider,provider_payment_id,amount_minor,currency," +
      "payment_status,delivery_status,delivery_reference,verified_at FROM terrackia_commercial_orders WHERE id = ?"
    ).get(orderId) as Record<string, unknown> | undefined;
    if (!order) throw new Error("ORDER_NOT_FOUND");
    if (order.payment_status !== "approved") throw new Error("PAYMENT_NOT_APPROVED");
    if (order.delivery_status === "delivered") {
      return { delivered: true, reference: String(order.delivery_reference || "") };
    }
    if (order.delivery_status === "delivering") throw new Error("DELIVERY_ALREADY_IN_PROGRESS");
    const claim = this.db.prepare(
      "UPDATE terrackia_commercial_orders SET delivery_status='delivering' " +
      "WHERE id=? AND delivery_status='pending' AND payment_status='approved'"
    ).run(orderId);
    if (claim.changes !== 1) throw new Error("DELIVERY_CLAIM_FAILED");
    const payment: VerifiedPayment = {
      provider: order.provider as VerifiedPayment["provider"],
      providerPaymentId: String(order.provider_payment_id),
      externalOrderId: String(order.external_order_id),
      amountMinor: Number(order.amount_minor), currency: String(order.currency),
      status: "approved", verifiedAt: String(order.verified_at),
    };
    try {
      const result = await this.delivery.deliver({
        orderId: String(order.external_order_id), productId: String(order.product_id), payment,
      });
      this.db.prepare(
        "UPDATE terrackia_commercial_orders SET delivery_status='delivered',delivery_reference=? " +
        "WHERE id=? AND delivery_status='delivering'"
      ).run(result.deliveryReference, orderId);
      return { delivered: true, reference: result.deliveryReference };
    } catch (error) {
      this.db.prepare(
        "UPDATE terrackia_commercial_orders SET delivery_status='pending' " +
        "WHERE id=? AND delivery_status='delivering'"
      ).run(orderId);
      throw error;
    }
  }

  private validateDraftRequest(request: ProductDraftRequest): void {
    for (const field of ["title", "audience", "promise"] as const) {
      const value = request[field];
      if (typeof value !== "string" || !value.trim() || value.length > 2000) {
        throw new Error("INVALID_PRODUCT_" + field.toUpperCase());
      }
    }
    if (!["ebook", "template", "kit", "course"].includes(request.format)) {
      throw new Error("INVALID_PRODUCT_FORMAT");
    }
  }
}
