import { afterEach, describe, expect, it, vi } from "vitest";
import { AssistantGateway } from "../assistant/gateway.js";
import { createTestDb } from "./mocks.js";

/**
 * SearXNG listens on loopback but queries public search engines: it is web access.
 * With TERRACKIA_LOCAL_ONLY (or the legacy AGENMOTOR_LOCAL_ONLY alias) active, /v1/research
 * must fail closed before reading the body, calling SearXNG or calling the brain.
 */

const TOKEN = "searxng-local-only-token";

afterEach(() => {
  vi.unstubAllEnvs();
});

function clearLocalOnly(): void {
  vi.stubEnv("TERRACKIA_LOCAL_ONLY", "");
  vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "");
}

async function withGateway(
  run: (ctx: { base: string; gateway: AssistantGateway; fetcher: ReturnType<typeof vi.fn>; chat: ReturnType<typeof vi.fn> }) => Promise<void>,
): Promise<void> {
  const db = createTestDb();
  const fetcher = vi.fn(async () => new Response(JSON.stringify({
    results: [{ title: "Resultado", url: "https://example.org/a", content: "texto", engine: "test" }],
  }), { status: 200, headers: { "Content-Type": "application/json" } }));
  const chat = vi.fn(async () => ({ content: "resumen", metadata: { modelId: "stub-model", providerId: "stub" } }));
  const gateway = new AssistantGateway({
    inference: { chat } as any,
    db,
    host: "127.0.0.1",
    port: 0,
    token: TOKEN,
    fetcher: fetcher as unknown as typeof fetch,
  });
  const status = await gateway.start();
  try {
    await run({ base: `http://127.0.0.1:${status.port}`, gateway, fetcher, chat });
  } finally {
    await gateway.stop();
    db.close();
  }
}

function research(base: string, query = "precio del maíz"): Promise<Response> {
  return fetch(`${base}/v1/research`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
}

describe("SearXNG bloqueado con TERRACKIA_LOCAL_ONLY", () => {
  for (const [name, value] of [
    ["TERRACKIA_LOCAL_ONLY", "true"],
    ["TERRACKIA_LOCAL_ONLY", "1"],
    ["TERRACKIA_LOCAL_ONLY", "YES"],
    ["AGENMOTOR_LOCAL_ONLY", "true"],
  ] as const) {
    it(`${name}=${value}: /v1/research da 403 LOCAL_ONLY_BLOCKED sin llamar a SearXNG ni al cerebro`, async () => {
      clearLocalOnly();
      vi.stubEnv(name, value);
      vi.stubEnv("SEARXNG_BASE_URL", "http://127.0.0.1:8888");
      await withGateway(async ({ base, fetcher, chat }) => {
        const response = await research(base);
        expect(response.status).toBe(403);
        const body = await response.json() as { error: string };
        expect(body.error).toMatch(/^LOCAL_ONLY_BLOCKED/);
        expect(fetcher).not.toHaveBeenCalled();
        expect(chat).not.toHaveBeenCalled();
      });
    });
  }

  it("bloquea antes de validar el cuerpo: una consulta inválida también da 403, no 400", async () => {
    clearLocalOnly();
    vi.stubEnv("TERRACKIA_LOCAL_ONLY", "true");
    vi.stubEnv("SEARXNG_BASE_URL", "http://127.0.0.1:8888");
    await withGateway(async ({ base, fetcher }) => {
      const response = await research(base, "");
      expect(response.status).toBe(403);
      expect(fetcher).not.toHaveBeenCalled();
    });
  });

  it("bloquea aunque SEARXNG_BASE_URL no esté definida (403, no 503)", async () => {
    clearLocalOnly();
    vi.stubEnv("TERRACKIA_LOCAL_ONLY", "true");
    vi.stubEnv("SEARXNG_BASE_URL", "");
    await withGateway(async ({ base, fetcher }) => {
      const response = await research(base);
      expect(response.status).toBe(403);
      expect(fetcher).not.toHaveBeenCalled();
    });
  });

  it("sigue exigiendo autenticación: sin token da 401", async () => {
    clearLocalOnly();
    vi.stubEnv("TERRACKIA_LOCAL_ONLY", "true");
    vi.stubEnv("SEARXNG_BASE_URL", "http://127.0.0.1:8888");
    await withGateway(async ({ base, fetcher }) => {
      const response = await fetch(`${base}/v1/research`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "algo" }),
      });
      expect(response.status).toBe(401);
      expect(fetcher).not.toHaveBeenCalled();
    });
  });

  it("el estado informa webResearchConfigured=false con LOCAL_ONLY aunque SEARXNG_BASE_URL exista", async () => {
    clearLocalOnly();
    vi.stubEnv("TERRACKIA_LOCAL_ONLY", "true");
    vi.stubEnv("SEARXNG_BASE_URL", "http://127.0.0.1:8888");
    await withGateway(async ({ base, gateway }) => {
      expect(gateway.status().webResearchConfigured).toBe(false);
      const health = await fetch(`${base}/health`);
      const body = await health.json() as { capabilities: { webResearchConfigured: boolean } };
      expect(body.capabilities.webResearchConfigured).toBe(false);
    });
  });

  it("valores no afirmativos (false, 0, vacío) no bloquean", async () => {
    for (const value of ["false", "0", ""]) {
      clearLocalOnly();
      vi.stubEnv("TERRACKIA_LOCAL_ONLY", value);
      vi.stubEnv("SEARXNG_BASE_URL", "http://127.0.0.1:8888");
      await withGateway(async ({ base, fetcher }) => {
        const response = await research(base);
        expect(response.status).toBe(200);
        expect(fetcher).toHaveBeenCalledTimes(1);
      });
    }
  });
});

describe("SearXNG sin LOCAL_ONLY (comportamiento anterior sin cambios)", () => {
  it("consulta solo la instancia local y resume con el cerebro", async () => {
    clearLocalOnly();
    vi.stubEnv("SEARXNG_BASE_URL", "http://127.0.0.1:8888");
    await withGateway(async ({ base, gateway, fetcher, chat }) => {
      expect(gateway.status().webResearchConfigured).toBe(true);
      const response = await research(base);
      expect(response.status).toBe(200);
      const body = await response.json() as { answer: string; sources: Array<{ url: string }> };
      expect(body.answer).toBe("resumen");
      expect(body.sources).toEqual([expect.objectContaining({ url: "https://example.org/a" })]);
      expect(fetcher).toHaveBeenCalledTimes(1);
      const calledUrl = new URL(String((fetcher.mock.calls[0] as unknown[])[0]));
      expect(calledUrl.hostname).toBe("127.0.0.1");
      expect(calledUrl.port).toBe("8888");
      expect(calledUrl.pathname).toBe("/search");
      expect(chat).toHaveBeenCalledTimes(1);
    });
  });

  it("sin SEARXNG_BASE_URL sigue dando 503 CAPABILITY_NOT_CONFIGURED", async () => {
    clearLocalOnly();
    vi.stubEnv("SEARXNG_BASE_URL", "");
    await withGateway(async ({ base, fetcher }) => {
      const response = await research(base);
      expect(response.status).toBe(503);
      const body = await response.json() as { error: string };
      expect(body.error).toMatch(/^CAPABILITY_NOT_CONFIGURED/);
      expect(fetcher).not.toHaveBeenCalled();
    });
  });

  it("una URL de SearXNG no local sigue rechazada sin llamar afuera", async () => {
    clearLocalOnly();
    vi.stubEnv("SEARXNG_BASE_URL", "https://searx.example.org");
    await withGateway(async ({ base, fetcher }) => {
      const response = await research(base);
      expect(response.status).not.toBe(200);
      expect(fetcher).not.toHaveBeenCalled();
    });
  });
});
