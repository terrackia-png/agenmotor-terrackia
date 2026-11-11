import { describe, expect, it, vi } from "vitest";
import { TerrackiaCommercialEngine, type CommercialSqlite } from "./engine.js";

function createDb(): CommercialSqlite & { insert: ReturnType<typeof vi.fn> } {
  const insert = vi.fn(() => ({ changes: 1 }));
  return {
    exec: vi.fn(),
    prepare: vi.fn(() => ({ run: insert, get: vi.fn() })),
    insert,
  } as unknown as CommercialSqlite & { insert: ReturnType<typeof vi.fn> };
}

describe("TerrackiaCommercialEngine", () => {
  it("generates and persists a product as an unpublished draft", async () => {
    const db = createDb();
    const inference = {
      chat: vi.fn().mockResolvedValue({
        content: "# Guía\n\nContenido original.",
        metadata: { modelId: "Qwen3-Coder-local" },
      }),
    };
    const engine = new TerrackiaCommercialEngine(db, inference);
    const draft = await engine.createProductDraft({
      title: "Guía práctica",
      audience: "Profesionales independientes",
      promise: "Organizar un proceso de trabajo",
      format: "ebook",
    });

    expect(draft.status).toBe("draft");
    expect(draft.model).toBe("Qwen3-Coder-local");
    expect(draft.content).toContain("Contenido original");
    expect(db.exec).toHaveBeenCalled();
    expect(db.insert).toHaveBeenCalledWith(
      draft.id, draft.title, "ebook", draft.content, "Qwen3-Coder-local", draft.createdAt,
    );
  });

  it("fails closed when no payment verifier is configured", async () => {
    const db = createDb();
    const engine = new TerrackiaCommercialEngine(db, {
      chat: vi.fn(),
    });
    await expect(engine.recordPaymentWebhook({
      provider: "mercadopago",
      headers: {},
      rawBody: Buffer.from("{}"),
      productId: "product-1",
    })).rejects.toThrow("PAYMENT_PROVIDER_NOT_CONFIGURED");
  });

  it("does not create a draft from invalid product input", async () => {
    const db = createDb();
    const inference = { chat: vi.fn() };
    const engine = new TerrackiaCommercialEngine(db, inference);
    await expect(engine.createProductDraft({
      title: " ",
      audience: "Audience",
      promise: "Outcome",
      format: "ebook",
    })).rejects.toThrow("INVALID_PRODUCT_TITLE");
    expect(inference.chat).not.toHaveBeenCalled();
  });
});
