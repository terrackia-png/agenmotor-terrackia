import OpenAI from "openai";
import type { BuilderInferenceLike } from "./qwen-builder-executor.js";

/**
 * Dedicated, fail-closed Qwen constructor client.
 * It has no local endpoint, provider fallback, or alternate-model routing.
 */
export function createRemoteQwenInference(): BuilderInferenceLike {
  const configuredUrl = process.env.QWEN_REMOTE_BASE_URL?.trim();
  const apiKey = process.env.QWEN_REMOTE_API_KEY?.trim();
  const model = process.env.QWEN_MODEL?.trim() || "Qwen3-Coder-30B-A3B-Instruct";
  if (!configuredUrl) throw new Error("QWEN_REMOTE_BASE_URL is required for the Kaggle Qwen constructor.");
  if (!apiKey) throw new Error("QWEN_REMOTE_API_KEY is required; refusing unauthenticated Qwen access.");
  let url: URL;
  try { url = new URL(configuredUrl); } catch { throw new Error("QWEN_REMOTE_BASE_URL must be a valid HTTPS URL."); }
  const host = url.hostname.toLowerCase();
  const isIpLiteral = /^[0-9.]+$/.test(host) || host.includes(":");
  if (
    url.protocol !== "https:" ||
    isIpLiteral ||
    !host.includes(".") ||
    ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host) ||
    host.endsWith(".local") ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    (url.port !== "" && url.port !== "443")
  ) {
    throw new Error("QWEN_REMOTE_BASE_URL must be a public HTTPS hostname without credentials, query, or nonstandard port; local inference is forbidden.");
  }
  const baseURL = url.toString().replace(/\/+$/, "").replace(/\/(?:v1)?$/i, "") + "/v1";
  const client = new OpenAI({ apiKey, baseURL, timeout: 180_000, maxRetries: 1 });
  return {
    async chat(params) {
      const messages = params.messages.map((message: any) => {
        if (message.role === "tool") return { role: "tool" as const, content: message.content, tool_call_id: message.tool_call_id! };
        if (message.role === "assistant" && message.tool_calls) {
          return { role: "assistant" as const, content: message.content || null, tool_calls: message.tool_calls };
        }
        return { role: message.role as "system" | "user" | "assistant", content: message.content };
      });
      const response = await client.chat.completions.create({
        model,
        messages: messages as any,
        tools: params.tools as any,
        max_tokens: params.maxTokens ?? 2048,
        temperature: params.temperature ?? 0.1,
      });
      const message = response.choices[0]?.message;
      if (!message) throw new Error("Kaggle Qwen returned an empty completion.");
      return {
        content: typeof message.content === "string" ? message.content : "",
        toolCalls: message.tool_calls?.map((call: any) => ({
          id: call.id,
          type: "function",
          function: { name: call.function.name, arguments: call.function.arguments },
        })),
      };
    },
  };
}
