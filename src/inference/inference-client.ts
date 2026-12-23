import OpenAI from "openai";
import type { ChatMessage } from "../types.js";
import {
  ProviderRegistry,
  type ModelTier,
  type ModelConfig,
  type ResolvedModel,
} from "./provider-registry.js";
import { splitThinking } from "./think.js";

const RETRYABLE_STATUS_CODES = new Set([429, 500, 503]);
const RETRY_BACKOFF_MS = [1000, 2000, 4000] as const;
const CIRCUIT_BREAKER_FAILURE_THRESHOLD = 5;
const CIRCUIT_BREAKER_DISABLE_MS = 5 * 60_000;
/** Provider id of the local brain (llama.cpp on loopback), see provider-registry. */
const LOCAL_PROVIDER_ID = "local";
/**
 * Total wall-clock limit for one streamed request to the local brain (send to last chunk).
 * With streaming the SDK timeout (QWEN_REQUEST_TIMEOUT_MS) only covers the wait for the response
 * headers, which llama-server sends at once; without this limit a runaway generation is bounded
 * only by the slot context. Env TERRY_BRAIN_MAX_GENERATION_MS, 1 s .. 60 min, default 15 min.
 */
export const DEFAULT_BRAIN_MAX_GENERATION_MS = 15 * 60_000;
const MAX_BRAIN_MAX_GENERATION_MS = 60 * 60_000;

export function resolveBrainMaxGenerationMs(env: NodeJS.ProcessEnv = process.env): number {
  const configured = Number(env.TERRY_BRAIN_MAX_GENERATION_MS);
  if (!Number.isFinite(configured) || configured < 1_000) return DEFAULT_BRAIN_MAX_GENERATION_MS;
  return Math.min(Math.floor(configured), MAX_BRAIN_MAX_GENERATION_MS);
}

/** The local brain kept generating past TERRY_BRAIN_MAX_GENERATION_MS; the request was cut. */
export class BrainGenerationTimeoutError extends Error {
  readonly code = "TERRY_BRAIN_GENERATION_TIMEOUT";
  constructor(readonly limitMs: number) {
    super(`TERRY brain generation exceeded ${Math.round(limitMs / 1000)} s (TERRY_BRAIN_MAX_GENERATION_MS); request cut`);
    this.name = "BrainGenerationTimeoutError";
  }
}

/**
 * The caller aborted the request. The openai SDK ends an aborted stream quietly (its iterator
 * returns on AbortError), so without this the partial text would come back as a normal answer.
 */
export class InferenceAbortedError extends Error {
  constructor() {
    super("Inference request aborted");
    this.name = "AbortError";
  }
}

/**
 * The stream ended without a finish_reason: the server closed it cleanly before the answer was
 * complete (the openai SDK ends such a stream quietly). The partial text or tool call is never
 * returned as an answer; E3.3 treats it as the brain being unavailable, so the task waits.
 */
export class BrainStreamIncompleteError extends Error {
  readonly code = "TERRY_BRAIN_STREAM_INCOMPLETE";
  constructor() {
    super("TERRY brain stream ended without finish_reason; partial answer discarded");
    this.name = "BrainStreamIncompleteError";
  }
}

export interface UnifiedInferenceResult {
  content: string;
  toolCalls?: unknown[];
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  cost: {
    inputCostCredits: number;
    outputCostCredits: number;
    totalCostCredits: number;
  };
  metadata: {
    providerId: string;
    modelId: string;
    tier: ModelTier;
    latencyMs: number;
    retries: number;
    failedProviders: string[];
    /** E3.2: characters of <think> reasoning removed from content (never the text). Absent when 0. */
    thinkingChars?: number;
    /** finish_reason of the choice when the provider sent one ("stop", "length", "tool_calls"...). */
    finishReason?: string;
  };
}

interface SharedChatParams {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  tools?: unknown[];
  toolChoice?: "auto" | "none" | "required" | Record<string, unknown>;
  responseFormat?: { type: "json_object" | "text" };
  stream?: boolean;
  signal?: AbortSignal;
}

interface UnifiedChatParams extends SharedChatParams {
  tier: ModelTier;
}

interface UnifiedChatDirectParams extends SharedChatParams {
  providerId: string;
  modelId: string;
}

interface CircuitBreakerState {
  failures: number;
  disabledUntil: number;
}

interface AttemptResult {
  result: UnifiedInferenceResult;
  retries: number;
}

class ProviderAttemptError extends Error {
  readonly providerId: string;
  readonly retries: number;
  readonly retryable: boolean;
  readonly originalError: unknown;

  constructor(params: {
    providerId: string;
    retries: number;
    retryable: boolean;
    originalError: unknown;
  }) {
    const message =
      params.originalError instanceof Error
        ? params.originalError.message
        : String(params.originalError);
    super(message);

    this.providerId = params.providerId;
    this.retries = params.retries;
    this.retryable = params.retryable;
    this.originalError = params.originalError;
  }
}

export class UnifiedInferenceClient {
  private readonly registry: ProviderRegistry;
  private readonly circuitBreaker = new Map<string, CircuitBreakerState>();

  constructor(registry: ProviderRegistry) {
    this.registry = registry;
  }

  async chat(params: UnifiedChatParams): Promise<UnifiedInferenceResult> {
    const candidates = this.registry.resolveCandidates(params.tier);
    if (candidates.length === 0) {
      throw new Error(`No providers available for tier '${params.tier}'`);
    }

    const failedProviders: string[] = [];
    let totalRetries = 0;
    // E3.3: the last provider error travels as `cause`, so callers can tell a loading 503 apart.
    let lastError: unknown;

    for (const [index, resolved] of candidates.entries()) {
      if (this.isProviderCircuitOpen(resolved.provider.id)) {
        failedProviders.push(resolved.provider.id);
        continue;
      }

      try {
        const attempt = await this.executeWithRetries(resolved, params, params.tier);
        this.markProviderSuccess(resolved.provider.id);

        return {
          ...attempt.result,
          metadata: {
            ...attempt.result.metadata,
            retries: totalRetries + attempt.retries,
            failedProviders,
          },
        };
      } catch (error) {
        if (!(error instanceof ProviderAttemptError)) {
          throw error;
        }

        totalRetries += error.retries;
        lastError = error.originalError;
        failedProviders.push(resolved.provider.id);
        this.markProviderFailure(resolved.provider.id);

        if (error.retryable) {
          continue;
        }
        // Server unreachable / timed out (no HTTP status): try the next configured provider if there is
        // one (local fallbacks). With a single provider this is unchanged: the original error is thrown.
        if (index < candidates.length - 1 && isConnectionFailure(error.originalError)) {
          continue;
        }

        throw this.unwrapError(error.originalError);
      }
    }

    throw new Error(
      `All providers failed for tier '${params.tier}'. Failed providers: ${failedProviders.join(", ")}`,
      lastError === undefined ? undefined : { cause: lastError },
    );
  }

  async chatDirect(params: UnifiedChatDirectParams): Promise<UnifiedInferenceResult> {
    if (this.isProviderCircuitOpen(params.providerId)) {
      throw new Error(`Provider '${params.providerId}' circuit is open`);
    }

    const resolved = this.registry.getModel(params.providerId, params.modelId);

    try {
      const attempt = await this.executeWithRetries(resolved, params, resolved.model.tier);
      this.markProviderSuccess(params.providerId);

      return {
        ...attempt.result,
        metadata: {
          ...attempt.result.metadata,
          retries: attempt.retries,
          failedProviders: [],
        },
      };
    } catch (error) {
      if (!(error instanceof ProviderAttemptError)) {
        throw error;
      }

      this.markProviderFailure(params.providerId);
      throw this.unwrapError(error.originalError);
    }
  }

  private async executeWithRetries(
    resolved: ResolvedModel,
    params: SharedChatParams,
    requestedTier: ModelTier,
  ): Promise<AttemptResult> {
    let retries = 0;

    while (true) {
      if (params.signal?.aborted) {
        throw new InferenceAbortedError();
      }
      try {
        const result = await this.executeSingleRequest(
          resolved.client,
          resolved.provider.id,
          resolved.model,
          requestedTier,
          params,
        );
        return { result, retries };
      } catch (error) {
        if (params.signal?.aborted) throw error;
        const retryable = this.isRetryableError(error);
        if (!retryable) {
          throw new ProviderAttemptError({
            providerId: resolved.provider.id,
            retries,
            retryable: false,
            originalError: error,
          });
        }

        if (retries >= RETRY_BACKOFF_MS.length) {
          throw new ProviderAttemptError({
            providerId: resolved.provider.id,
            retries,
            retryable: true,
            originalError: error,
          });
        }

        const delayMs = RETRY_BACKOFF_MS[retries];
        retries += 1;
        await sleep(delayMs);
      }
    }
  }

  private async executeSingleRequest(
    client: OpenAI,
    providerId: string,
    model: ModelConfig,
    requestedTier: ModelTier,
    params: SharedChatParams,
  ): Promise<UnifiedInferenceResult> {
    const startedAt = Date.now();
    const payload = this.buildChatCompletionRequest(model.id, params);
    // The local brain (llama.cpp on CPU) can take longer than 300 s to finish an answer. Node's
    // built-in fetch aborts a request whose response headers have not arrived after 300 s
    // (UND_ERR_HEADERS_TIMEOUT), and without streaming llama-server sends the headers only when
    // the whole answer is ready. So the local provider streams unless the caller sets stream: false.
    const isLocal = providerId === LOCAL_PROVIDER_ID;
    if (params.stream ?? isLocal) {
      // One controller per request: aborted by the caller's signal or, for the local brain, by the
      // total generation limit. Either way the request ends in an error, never in partial text.
      const controller = new AbortController();
      const onCallerAbort = () => controller.abort();
      if (params.signal?.aborted) controller.abort();
      else params.signal?.addEventListener("abort", onCallerAbort, { once: true });
      const limitMs = isLocal ? resolveBrainMaxGenerationMs() : undefined;
      let deadlineHit = false;
      const deadline = limitMs === undefined ? undefined : setTimeout(() => {
        deadlineHit = true;
        controller.abort();
      }, limitMs);
      deadline?.unref?.();
      const raiseIfCut = () => {
        if (deadlineHit) throw new BrainGenerationTimeoutError(limitMs!);
        if (params.signal?.aborted) throw new InferenceAbortedError();
      };
      try {
        const stream = await client.chat.completions.create({
          ...payload,
          stream: true,
          ...(isLocal ? { stream_options: { include_usage: true } } : {}),
        } as any, { signal: controller.signal });
        const streamed = await this.consumeStreamResponse(stream as any);
        raiseIfCut();
        if (streamed.finishReason === undefined) throw new BrainStreamIncompleteError();
        return this.buildUnifiedResult({
          providerId,
          model,
          requestedTier,
          latencyMs: Date.now() - startedAt,
          content: streamed.content,
          toolCalls: streamed.toolCalls,
          usage: streamed.usage,
          finishReason: streamed.finishReason,
        });
      } catch (error) {
        raiseIfCut();
        throw error;
      } finally {
        if (deadline) clearTimeout(deadline);
        params.signal?.removeEventListener("abort", onCallerAbort);
      }
    }

    const completion = await client.chat.completions.create({
      ...payload,
      stream: false,
    } as any, params.signal ? { signal: params.signal } : undefined);

    const choice = (completion as any).choices?.[0];
    if (!choice?.message) {
      throw new Error(`No completion choice returned from provider '${providerId}'`);
    }

    return this.buildUnifiedResult({
      providerId,
      model,
      requestedTier,
      latencyMs: Date.now() - startedAt,
      content: extractText(choice.message.content),
      toolCalls: normalizeToolCalls(choice.message.tool_calls),
      finishReason: typeof choice.finish_reason === "string" ? choice.finish_reason : undefined,
      usage: {
        inputTokens: (completion as any).usage?.prompt_tokens ?? 0,
        outputTokens: (completion as any).usage?.completion_tokens ?? 0,
        totalTokens: (completion as any).usage?.total_tokens ?? 0,
      },
    });
  }

  private buildChatCompletionRequest(modelId: string, params: SharedChatParams): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      model: modelId,
      messages: params.messages.map((message) => ({
        role: message.role,
        content: message.content,
        ...(message.name ? { name: message.name } : {}),
        ...(message.tool_call_id ? { tool_call_id: message.tool_call_id } : {}),
        ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}),
      })),
    };

    if (params.temperature !== undefined) {
      payload.temperature = params.temperature;
    }

    if (params.maxTokens !== undefined) {
      payload.max_tokens = params.maxTokens;
    }

    if (params.tools && params.tools.length > 0) {
      payload.tools = params.tools;
    }

    if (params.toolChoice !== undefined) {
      payload.tool_choice = params.toolChoice;
    }

    if (params.responseFormat !== undefined) {
      payload.response_format = params.responseFormat;
    }

    return payload;
  }

  private async consumeStreamResponse(stream: AsyncIterable<any>): Promise<{
    content: string;
    toolCalls?: unknown[];
    finishReason?: string;
    usage: {
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
    };
  }> {
    let content = "";
    let usage = {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    };
    const toolCallsByIndex = new Map<number, any>();
    let finishReason: string | undefined;

    for await (const chunk of stream) {
      const choice = chunk?.choices?.[0];
      const delta = choice?.delta;
      if (typeof choice?.finish_reason === "string") finishReason = choice.finish_reason;

      if (typeof delta?.content === "string") {
        content += delta.content;
      }

      if (Array.isArray(delta?.tool_calls)) {
        for (const rawCall of delta.tool_calls) {
          const index = typeof rawCall?.index === "number" ? rawCall.index : toolCallsByIndex.size;
          const existing = toolCallsByIndex.get(index) ?? {
            id: rawCall?.id ?? `tool-${index}`,
            type: "function",
            function: { name: "", arguments: "" },
          };

          if (typeof rawCall?.id === "string") {
            existing.id = rawCall.id;
          }
          if (typeof rawCall?.type === "string") {
            existing.type = rawCall.type;
          }
          if (typeof rawCall?.function?.name === "string") {
            existing.function.name = `${existing.function.name || ""}${rawCall.function.name}`;
          }
          if (typeof rawCall?.function?.arguments === "string") {
            existing.function.arguments = `${existing.function.arguments || ""}${rawCall.function.arguments}`;
          }

          toolCallsByIndex.set(index, existing);
        }
      }

      if (chunk?.usage) {
        usage = {
          inputTokens: chunk.usage.prompt_tokens ?? usage.inputTokens,
          outputTokens: chunk.usage.completion_tokens ?? usage.outputTokens,
          totalTokens: chunk.usage.total_tokens ?? usage.totalTokens,
        };
      }
    }

    return {
      content,
      toolCalls: normalizeToolCalls(Array.from(toolCallsByIndex.values())),
      finishReason,
      usage,
    };
  }

  private buildUnifiedResult(params: {
    providerId: string;
    model: ModelConfig;
    requestedTier: ModelTier;
    latencyMs: number;
    content: string;
    toolCalls?: unknown[];
    finishReason?: string;
    usage: {
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
    };
  }): UnifiedInferenceResult {
    const inputCostCredits = (params.usage.inputTokens / 1000) * params.model.costPerInputToken;
    const outputCostCredits = (params.usage.outputTokens / 1000) * params.model.costPerOutputToken;
    const totalCostCredits = inputCostCredits + outputCostCredits;
    // E3.2: the <think> block is removed here, the single exit for every provider response
    // (streamed or not), so tool-call handling, planners, turn storage and logs never see it.
    const { content, thinkingChars } = splitThinking(params.content);

    return {
      content,
      toolCalls: params.toolCalls,
      usage: params.usage,
      cost: {
        inputCostCredits,
        outputCostCredits,
        totalCostCredits,
      },
      metadata: {
        providerId: params.providerId,
        modelId: params.model.id,
        tier: params.requestedTier,
        latencyMs: params.latencyMs,
        retries: 0,
        failedProviders: [],
        ...(thinkingChars > 0 ? { thinkingChars } : {}),
        ...(params.finishReason ? { finishReason: params.finishReason } : {}),
      },
    };
  }

  private isRetryableError(error: unknown): boolean {
    const status = getStatusCode(error);
    return status !== undefined && RETRYABLE_STATUS_CODES.has(status);
  }

  private isProviderCircuitOpen(providerId: string): boolean {
    const state = this.circuitBreaker.get(providerId);
    if (!state) {
      return false;
    }

    if (state.disabledUntil > Date.now()) {
      return true;
    }

    if (state.disabledUntil > 0) {
      this.circuitBreaker.set(providerId, {
        failures: 0,
        disabledUntil: 0,
      });
      this.registry.enableProvider(providerId);
    }

    return false;
  }

  private markProviderFailure(providerId: string): void {
    const state = this.circuitBreaker.get(providerId) ?? {
      failures: 0,
      disabledUntil: 0,
    };

    state.failures += 1;

    if (state.failures >= CIRCUIT_BREAKER_FAILURE_THRESHOLD) {
      state.disabledUntil = Date.now() + CIRCUIT_BREAKER_DISABLE_MS;
      this.registry.disableProvider(
        providerId,
        "circuit-breaker: too many consecutive inference failures",
        CIRCUIT_BREAKER_DISABLE_MS,
      );
    }

    this.circuitBreaker.set(providerId, state);
  }

  private markProviderSuccess(providerId: string): void {
    this.circuitBreaker.set(providerId, {
      failures: 0,
      disabledUntil: 0,
    });
    this.registry.enableProvider(providerId);
  }

  private unwrapError(error: unknown): Error {
    if (error instanceof Error) {
      return error;
    }

    return new Error(String(error));
  }
}

function extractText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }

        if (
          part &&
          typeof part === "object" &&
          "type" in part &&
          (part as { type?: unknown }).type === "text" &&
          "text" in part
        ) {
          const text = (part as { text?: unknown }).text;
          return typeof text === "string" ? text : "";
        }

        return "";
      })
      .join("");
  }

  return "";
}

function normalizeToolCalls(toolCalls: unknown): unknown[] | undefined {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) {
    return undefined;
  }

  return toolCalls;
}

function getStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }

  const candidate = error as {
    status?: unknown;
    response?: { status?: unknown };
    cause?: { status?: unknown };
    message?: unknown;
  };

  if (typeof candidate.status === "number") {
    return candidate.status;
  }

  if (typeof candidate.response?.status === "number") {
    return candidate.response.status;
  }

  if (typeof candidate.cause?.status === "number") {
    return candidate.cause.status;
  }

  if (typeof candidate.message === "string") {
    const match = candidate.message.match(/\b(429|500|503)\b/);
    if (match) {
      return Number(match[1]);
    }
  }

  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isConnectionFailure(error: unknown): boolean {
  // Guarded: tests may replace the openai module with a mock that has no error classes.
  const ConnectionError = (OpenAI as unknown as { APIConnectionError?: new (...args: never[]) => Error }).APIConnectionError;
  return typeof ConnectionError === "function" && error instanceof ConnectionError;
}
