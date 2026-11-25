import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type Database from "better-sqlite3";
import { createLogger } from "../observability/logger.js";
import { TerryBridge } from "./terry-bridge.js";
import { getAgenmotorDir } from "../identity/wallet.js";
import { createTerrackiaGateway } from "../terrackia-gateway/runtime.js";
import { GatewayError, type AgentSpendPolicy, type Currency } from "../terrackia-gateway/types.js";
import { TerryMultimodal } from "../multimodal/index.js";
import { ProviderRegistry } from "../inference/provider-registry.js";
import { UnifiedInferenceClient } from "../inference/inference-client.js";
import { TerrackiaCommercialEngine } from "../commercial/engine.js";
import { TerrackiaMarketingStudio } from "../commercial/marketing.js";
import { initializeMarketResearch, getMarketResearchSnapshot } from "../commercial/market-research.js";
import { insertWakeEvent } from "../state/database.js";

const logger = createLogger("terry-http");
const HOST = "127.0.0.1";
const DEFAULT_PORT = 8788;
const DEFAULT_GOAL_ID = "terrackia-local-bridge";
const MAX_BODY_BYTES = 16_384;

function loadOrCreateSecret(): string {
  const tokenPath = resolve(
    process.env.TERRY_TOKEN_FILE || join(getAgenmotorDir(), "terry-secure-token"),
  );
  mkdirSync(dirname(tokenPath), { recursive: true, mode: 0o700 });

  let token = process.env.TERRY_SECURE_TOKEN?.trim() || "";
  if (!token) {
    try {
      token = readFileSync(tokenPath, "utf8").trim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  if (!token) token = randomBytes(32).toString("hex");

  writeFileSync(tokenPath, token, { encoding: "utf8", mode: 0o600 });
  try { chmodSync(tokenPath, 0o600); } catch { /* Windows ACLs govern access on Windows. */ }
  process.env.TERRY_SECURE_TOKEN = token;
  return token;
}

function send(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<any> {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk.toString();
    if (Buffer.byteLength(raw, "utf8") > maxBytes) {
      throw new Error("Request body too large");
    }
  }
  return raw ? JSON.parse(raw) : {};
}

function decodeBase64Media(value: unknown, maxBytes: number): Uint8Array {
  if (typeof value !== "string" || value.length === 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new TypeError("TERRY_INVALID_MEDIA: dataBase64 must be a valid base64 string.");
  }
  const decoded = Buffer.from(value, "base64");
  if (decoded.byteLength === 0 || decoded.byteLength > maxBytes) {
    throw new RangeError("TERRY_MEDIA_TOO_LARGE: encoded media is empty or exceeds the endpoint limit.");
  }
  return new Uint8Array(decoded);
}

function bearerToken(req: IncomingMessage): string {
  const value = req.headers.authorization || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}

function isAuthorized(token: string): boolean {
  const expected = process.env.TERRY_SECURE_TOKEN || "";
  if (!expected || !token) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(token, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function ensureDefaultGoal(db: Database.Database): string {
  db.prepare("INSERT OR IGNORE INTO goals (id, title, description, status, created_at) VALUES (?, ?, ?, 'active', datetime('now'))")
    .run(
      DEFAULT_GOAL_ID,
      "Terrackia local operations",
      "Tasks explicitly approved in the local Terrackia control center.",
    );
  return DEFAULT_GOAL_ID;
}

export function startTerryHttpServer(config: {
  db: Database.Database;
  port?: number;
  gateway?: ReturnType<typeof createTerrackiaGateway>;
  multimodal?: TerryMultimodal;
}): { close: () => Promise<void>; port: number } {
  loadOrCreateSecret();
  const port = config.port ?? Number(process.env.TERRY_HTTP_PORT || process.env.TERRY_BRIDGE_PORT || DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("TERRY_HTTP_PORT must be a valid TCP port");
  }

  const bridge = new TerryBridge({ db: config.db, secureTokenEnvVar: "TERRY_SECURE_TOKEN" });
  const multimodal = config.multimodal ?? new TerryMultimodal();
  initializeMarketResearch(config.db);
  // Commercial drafting uses the same authenticated Kaggle Qwen provider as the agent workers.
  // It deliberately has no cloud fallback and creates reviewable drafts only.
  const inferenceProvidersPath = join(process.env.HOME || process.cwd(), ".automaton", "inference-providers.json");
  const commercialProviders = ProviderRegistry.fromConfig(inferenceProvidersPath);
  let commercialQwenReady = false;
  try {
    commercialProviders.configureQwenRemote();
    commercialQwenReady = true;
  } catch (error) {
    // Keep TERRY's approval/task API available even when Kaggle is offline.
    // Commercial drafting must fail closed; never use a configured paid provider.
    logger.warn("TERRY commercial drafting disabled until Kaggle Qwen is configured", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  const commercialInference = new UnifiedInferenceClient(commercialProviders);
  const requireCommercialQwen = () => {
    if (!commercialQwenReady) {
      throw new Error("TERRY commercial drafting is unavailable: authenticated Kaggle Qwen is not configured.");
    }
  };
  const commercial = new TerrackiaCommercialEngine(config.db as any, {
    chat: async (input) => {
      requireCommercialQwen();
      const result = await commercialInference.chat({
        tier: input.tier || "reasoning",
        messages: input.messages,
        maxTokens: input.maxTokens,
        temperature: input.temperature,
      });
      return { content: result.content, metadata: { modelId: result.metadata.modelId } };
    },
  });
  const marketing = new TerrackiaMarketingStudio(config.db as any, {
    chat: async (input) => {
      requireCommercialQwen();
      const result = await commercialInference.chat({
        tier: input.tier || "reasoning",
        messages: input.messages,
        maxTokens: input.maxTokens,
        temperature: input.temperature,
      });
      return { content: result.content, metadata: { modelId: result.metadata.modelId } };
    },
  });
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://" + HOST + ":" + port);

      if (req.method === "GET" && url.pathname === "/health") {
        return send(res, 200, { status: "ok", mode: "local-only", assistant: "Terry", multimodal: multimodal.getCapabilities(), gateway: { coreAvailable: true, runtimeConnected: !!config.gateway, ledgerPersistence: "sqlite-wal", mercadoPagoConfigured: !!config.gateway?.capabilities.mercadoPagoCheckoutConfigured, airtmInboundEnabled: !!config.gateway?.capabilities.airtmInboundEnabled, sandboxMode: !!config.gateway?.capabilities.sandboxMode, livePaymentsEnabled: !!config.gateway?.capabilities.mercadoPagoSettlementConfigured } });
      }

      if (req.method === "POST" && url.pathname === "/v1/multimodal/images/analyze") {
        if (!isAuthorized(bearerToken(req))) return send(res, 401, { error: "Bearer token required" });
        const input = await readBody(req, 21 * 1024 * 1024);
        const result = await multimodal.understandImage({
          mimeType: input.mimeType,
          data: decodeBase64Media(input.dataBase64, 15 * 1024 * 1024),
        } as any, typeof input.prompt === "string" ? input.prompt.slice(0, 2000) : undefined);
        return send(res, 200, result);
      }

      if (req.method === "POST" && url.pathname === "/v1/multimodal/voice/transcribe") {
        if (!isAuthorized(bearerToken(req))) return send(res, 401, { error: "Bearer token required" });
        const input = await readBody(req, 36 * 1024 * 1024);
        const result = await multimodal.transcribeVoice({
          mimeType: input.mimeType,
          data: decodeBase64Media(input.dataBase64, 25 * 1024 * 1024),
        } as any, typeof input.language === "string" ? input.language.slice(0, 12) : "es");
        // Transcription is returned as text; execution must go through the normal approval flow.
        return send(res, 200, result);
      }

      if (req.method === "POST" && url.pathname === "/v1/multimodal/voice/synthesize") {
        if (!isAuthorized(bearerToken(req))) return send(res, 401, { error: "Bearer token required" });
        const input = await readBody(req);
        if (typeof input.text !== "string" || input.text.length > 8000) {
          return send(res, 400, { error: "text is required (maximum 8000 characters)" });
        }
        const audio = await multimodal.speak(
          input.text,
          typeof input.language === "string" ? input.language.slice(0, 12) : "es",
          typeof input.voice === "string" ? input.voice.slice(0, 80) : undefined,
        );
        return send(res, 200, {
          mimeType: audio.mimeType,
          sampleRateHz: audio.sampleRateHz,
          dataBase64: Buffer.from(audio.data).toString("base64"),
        });
      }

      if (req.method === "POST" && url.pathname === "/v1/tasks") {
        const token = bearerToken(req);
        if (!token) return send(res, 401, { error: "Bearer token required" });

        const input = await readBody(req);
        const task = input?.task && typeof input.task === "object" ? input.task : input;
        const title = typeof task?.title === "string" ? task.title.trim() : "";
        const description = typeof task?.description === "string" ? task.description.slice(0, 12_000) : "";
        if (!title || title.length > 180) {
          return send(res, 400, { error: "Task title is required (maximum 180 characters)" });
        }

        const priority = task.priority === "high" ? 80 : task.priority === "low" ? 25 : 50;
        const submitted = await bridge.submitTask({
          token,
          goalId: ensureDefaultGoal(config.db),
          title,
          agentRole: "generalist",
          priority,
          metadata: {
            description,
            stage: typeof task.stage === "string" ? task.stage : undefined,
            evidence: typeof task.evidence === "string" ? task.evidence : undefined,
            executionScope: ["local_analysis", "local_read", "local_write", "external", "financial"].includes(task.executionScope) ? task.executionScope : "external",
          },
        });
        if (submitted.status === "awaiting_approval") {
          if (!submitted.approvalToken) {
            return send(res, 500, { error: "A one-use approval token was not issued" });
          }
          // Never approve inside the submission request. A separate human-controlled
          // approval action must consume this one-use token.
          return send(res, 202, {
            taskId: submitted.taskId,
            status: "awaiting_approval",
            approval: "required",
            approvalToken: submitted.approvalToken,
            message: submitted.message,
          });
        }

        // Wake a sleeping runtime so queued local tasks are picked up without waiting
        // for the next heartbeat interval. Only non-approval tasks reach this branch.
        insertWakeEvent(
          config.db,
          "terry_task",
          "Local task queued: " + submitted.taskId,
          { taskId: submitted.taskId },
        );

        return send(res, 202, {
          taskId: submitted.taskId,
          status: "pending",
          approval: "not_required",
          executionScope: task.executionScope,
        });
      }

      const taskDecisionMatch = url.pathname.match(/^\/v1\/tasks\/([^/]+)\/(approve|reject)$/);
      if (req.method === "POST" && taskDecisionMatch) {
        if (!isAuthorized(bearerToken(req))) return send(res, 401, { error: "Unauthorized" });
        const input = await readBody(req);
        const approvalToken = typeof input.approvalToken === "string" ? input.approvalToken : "";
        if (!approvalToken) return send(res, 400, { error: "One-use approval token is required" });
        const taskId = decodeURIComponent(taskDecisionMatch[1]);
        if (taskDecisionMatch[2] === "reject") {
          return send(res, 200, bridge.rejectTask(taskId, approvalToken));
        }
        const approved = bridge.approveTask(taskId, approvalToken);
        insertWakeEvent(config.db, "terry_task", "Human-approved task: " + taskId, { taskId });
        return send(res, 200, approved);
      }

      if (url.pathname.startsWith("/v1/research/")) {
        if (!isAuthorized(bearerToken(req))) return send(res, 401, { error: "Unauthorized" });
        if (req.method === "GET" && url.pathname === "/v1/research/market-snapshot") {
          return send(res, 200, getMarketResearchSnapshot(config.db));
        }
        if (req.method === "POST" && url.pathname === "/v1/research/flowkit-draft") {
          const draft = await commercial.createProductDraft({
            title: "FlowKit Local — Automation Workflow Launch Kit",
            audience: "Independent creators, solo operators and small digital-product teams",
            promise: "A reusable local-first workflow system for planning, creating, launching and measuring digital products without handing over payment or publishing control",
            format: "kit",
            language: "es, en, pt-BR",
            constraints: [
              "Produce three localized editions: Spanish, English and Brazilian Portuguese.",
              "Include workflow blueprints, reviewed n8n examples, content calendar, launch checklist, UTM/conversion tracker, multilingual landing page framework, short-video shot lists and local deployment/rollback guide.",
              "Do not include tax, legal, accounting, medical, investment or crypto trading advice.",
              "All external imports, payment setup, publication and deployment remain manual approval gates.",
              "Mark all price points as hypotheses, not validated market prices."
            ]
          });
          return send(res, 201, { draft, publication: "disabled", humanApprovalRequired: true });
        }
        return send(res, 404, { error: "Research route not found" });
      }

      if (url.pathname.startsWith("/v1/commercial/")) {
        if (!isAuthorized(bearerToken(req))) return send(res, 401, { error: "Unauthorized" });
        if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
        const input = await readBody(req, 128 * 1024);
        if (url.pathname === "/v1/commercial/product-drafts") {
          const draft = await commercial.createProductDraft(input);
          return send(res, 201, { draft });
        }
        if (url.pathname === "/v1/commercial/sales-pages") {
          if (typeof input.productId !== "string" || typeof input.priceLabel !== "string" ||
              typeof input.audience !== "string" || typeof input.primaryOutcome !== "string") {
            return send(res, 400, { error: "Invalid sales-page draft request" });
          }
          const draft = await commercial.createSalesPageDraft(input.productId, {
            priceLabel: input.priceLabel,
            audience: input.audience,
            primaryOutcome: input.primaryOutcome,
            objections: Array.isArray(input.objections) ? input.objections.filter((v: unknown) => typeof v === "string").slice(0, 12) : [],
          });
          return send(res, 201, { draft });
        }
        if (url.pathname === "/v1/commercial/campaign-drafts") {
          const draft = await marketing.createCampaignDraft(input);
          return send(res, 201, { draft });
        }
        return send(res, 404, { error: "Commercial route not found" });
      }

      if (url.pathname.startsWith("/v1/gateway/")) {
        if (process.env.TERRACKIA_LOCAL_ONLY === "true" && req.method !== "GET") {
          return send(res, 403, { error: "ZERO_SPEND_LOCAL_ONLY: financial and payment actions are disabled in local-only mode" });
        }
        if (url.pathname === "/v1/gateway/webhooks/mercadopago" && req.method === "POST") {
          if (!config.gateway) return send(res,503,{error:"Gateway runtime unavailable"});
          const body=await readBody(req);
          const headers=Object.fromEntries(Object.entries(req.headers).map(([k,v])=>[k,Array.isArray(v)?v.join(","):v??""]));
          return send(res,200,await config.gateway.mercadoPagoWebhook(JSON.stringify(body),headers));
        }
        if (url.pathname === "/v1/gateway/webhooks/airtm" && req.method === "POST") {
          if (!config.gateway) return send(res,503,{error:"Gateway runtime unavailable"});
          const body=await readBody(req);
          const headers=Object.fromEntries(Object.entries(req.headers).map(([k,v])=>[k,Array.isArray(v)?v.join(","):v??""]));
          const receipt=await config.gateway.providers.airtm.verifyInbound(JSON.stringify(body),headers);
          config.gateway.ledger.post({id:"airtm:"+receipt.providerReference,accountId:"terrackia:revenue:airtm",
            orderId:"airtm:"+receipt.providerReference,currency:"USD",amountMinor:receipt.amountMinor,
            kind:"credit",source:"airtm:verified-inbound",createdAt:receipt.receivedAt});
          return send(res,200,{accepted:true,credited:true,providerReference:receipt.providerReference});
        }
        const sandboxCheckoutMatch=url.pathname.match(/^\/v1\/gateway\/sandbox\/checkout\/([^/]+)$/);
        if(req.method==="GET"&&sandboxCheckoutMatch&&config.gateway?.capabilities.sandboxMode){
          if (!isAuthorized(bearerToken(req))) return send(res,401,{error:"Unauthorized"});
          const order=config.gateway.orders.get(decodeURIComponent(sandboxCheckoutMatch[1]));
          return send(res,200,{sandbox:true,provider:"mercadopago-mock",order:{
            id:order.id,status:order.status,amountMinor:order.amountMinor,currency:order.currency,
            purpose:order.purpose,approval:order.approval,
          },settlement:"Use the authenticated local sandbox settlement route after checkout approval."});
        }
        if (!isAuthorized(bearerToken(req))) return send(res,401,{error:"Unauthorized"});
        if (!config.gateway) return send(res,503,{error:"Gateway runtime unavailable"});
        if (req.method === "POST" && url.pathname === "/v1/gateway/policies") {
          const policy=await readBody(req) as AgentSpendPolicy;
          return send(res,200,{policy:config.gateway.setPolicy(policy)});
        }
        if (req.method === "POST" && url.pathname === "/v1/gateway/orders")
          return send(res,201,{order:config.gateway.orders.create(await readBody(req))});
        const approveMatch=url.pathname.match(/^\/v1\/gateway\/orders\/([^/]+)\/approve$/);
        if(req.method==="POST"&&approveMatch){
          const body=await readBody(req);
          return send(res,200,{order:config.gateway.orders.approve(decodeURIComponent(approveMatch[1]),String(body.approver??""))});
        }
        const checkoutMatch=url.pathname.match(/^\/v1\/gateway\/orders\/([^/]+)\/checkout$/);
        if(req.method==="POST"&&checkoutMatch)
          return send(res,200,{checkout:await config.gateway.startCheckout(decodeURIComponent(checkoutMatch[1]))});
        if (req.method === "GET" && url.pathname === "/v1/gateway/orders") {
          const agentId = url.searchParams.get("agentId");
          if (!agentId) return send(res, 400, { error: "agentId query parameter is required" });
          return send(res, 200, { orders: config.gateway.orders.listForAgent(agentId) });
        }
        const orderMatch = url.pathname.match(/^\/v1\/gateway\/orders\/([^/]+)$/);
        if (req.method === "GET" && orderMatch) {
          return send(res, 200, { order: config.gateway.orders.get(decodeURIComponent(orderMatch[1])) });
        }
        if (req.method === "POST" && url.pathname === "/v1/gateway/sandbox/mercadopago/settle") {
          if (!config.gateway.capabilities.sandboxMode) return send(res, 404, { error: "Sandbox mode is disabled" });
          const body = await readBody(req);
          return send(res, 200, { settlement: config.gateway.sandboxSettleOrder(String(body.orderId ?? ""), String(body.paymentId ?? "")) });
        }
        if (req.method === "POST" && url.pathname === "/v1/gateway/sandbox/airtm/credit") {
          if (!config.gateway.capabilities.sandboxMode) return send(res, 404, { error: "Sandbox mode is disabled" });
          const body = await readBody(req);
          return send(res, 200, { receipt: config.gateway.sandboxCreditAirtm({
            reference: String(body.reference ?? ""), amountMinor: Number(body.amountMinor),
          }) });
        }
        const treasuryMatch=url.pathname.match(/^\/v1\/gateway\/treasury\/(mercadopago|airtm)$/);
        if(req.method==="GET"&&treasuryMatch){
          const rail=treasuryMatch[1],currency=rail==="airtm"?"USD":"ARS";
          const accountId="terrackia:revenue:"+rail;
          return send(res,200,{rail,currency,balanceMinor:config.gateway.ledger.balance(accountId,currency),
            entries:config.gateway.ledger.list(accountId)});
        }
        const walletMatch=url.pathname.match(/^\/v1\/gateway\/wallet\/([^/]+)\/(ARS|USD)$/);
        if(req.method==="GET"&&walletMatch)
          return send(res,200,{balance:config.gateway.wallet.getBalance(decodeURIComponent(walletMatch[1]),walletMatch[2] as Currency)});
        const schedulesMatch=url.pathname.match(/^\/v1\/gateway\/wallet\/([^/]+)\/schedules$/);
        if(req.method==="GET"&&schedulesMatch)
          return send(res,200,{schedules:config.gateway.wallet.listSchedules(decodeURIComponent(schedulesMatch[1]))});
        if(req.method==="POST"&&schedulesMatch){
          const body=await readBody(req);
          return send(res,201,{schedule:config.gateway.wallet.schedule({...body,agentId:decodeURIComponent(schedulesMatch[1])})});
        }
        return send(res,404,{error:"Gateway route not found"});
      }

      const taskMatch = url.pathname.match(/^\/v1\/tasks\/([^/]+)$/);
      if (req.method === "GET" && taskMatch) {
        if (!isAuthorized(bearerToken(req))) return send(res, 401, { error: "Unauthorized" });
        const taskId = decodeURIComponent(taskMatch[1]);
        const row = config.db.prepare(
          "SELECT id, status, result, started_at, completed_at FROM task_graph WHERE id = ?",
        ).get(taskId) as {
          id: string; status: string; result: string | null;
          started_at: string | null; completed_at: string | null;
        } | undefined;
        if (!row) return send(res, 404, { error: "Task not found" });

        let result: unknown = row.result;
        if (row.result) {
          try { result = JSON.parse(row.result); } catch { /* return raw text */ }
        }
        return send(res, 200, {
          taskId: row.id,
          status: row.status,
          result,
          startedAt: row.started_at,
          completedAt: row.completed_at,
        });
      }

      return send(res, 404, { error: "Route not found" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Request failed";
      const status = error instanceof GatewayError ? error.httpStatus
        : message.startsWith("TERRY_UNAUTHORIZED") ? 401
        : message.startsWith("TERRY_CAPABILITY_UNAVAILABLE") ? 503
        : message.startsWith("TERRY_DUPLICATE_TASK") ? 409
        : message.startsWith("TERRY_") || message.startsWith("TERRACKIA_") ? 422
        : 400;
      return send(res, status, { error: message });
    }
  });

  server.on("error", (error) => {
    logger.error("Terry HTTP bridge failed", error instanceof Error ? error : undefined);
  });
  server.listen(port, HOST, () => {
    logger.info("Terry HTTP bridge listening on http://" + HOST + ":" + port + "; token stored outside repository.");
  });

  return {
    port,
    close: () => new Promise<void>((resolve, reject) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}
