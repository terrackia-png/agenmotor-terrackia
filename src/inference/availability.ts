/**
 * E3.3: tell "the brain server is not available right now" apart from every other inference error.
 *
 * Only these count as unavailable (the task waits instead of burning a retry):
 *   - connection refused (llama-server not started)          ECONNREFUSED / openai "Connection error."
 *   - connection or request timeout                          ETIMEDOUT, UND_ERR_*_TIMEOUT / "Request timed out."
 *   - streamed answer stalled (no chunk for 300 s)            UND_ERR_BODY_TIMEOUT (undici "terminated")
 *   - stream cut mid-answer (server closed the connection)    UND_ERR_SOCKET (undici "terminated")
 *   - stream ended cleanly without finish_reason              TERRY_BRAIN_STREAM_INCOMPLETE
 *   - fetch failed                                           undici TypeError "fetch failed"
 *   - no provider available (circuit breaker opened)         "No provider(s)/model available for tier"
 *   - HTTP 503 while llama-server is loading the model       {"code":503,"message":"Loading model"}
 * Anything else (wrong model id, HTTP 400/401/404, a BrainConfigError, a plain 503 or 500) is NOT
 * unavailability: it is a configuration or request problem and follows the normal failure path.
 */

const REFUSED_CODES = new Set(["ECONNREFUSED"]);
const TIMEOUT_CODES = new Set(["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);
const STREAM_CUT_CODES = new Set(["UND_ERR_SOCKET", "TERRY_BRAIN_STREAM_INCOMPLETE"]);

export class InferenceUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InferenceUnavailableError";
  }
}

function field(value: unknown, key: string): unknown {
  return value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
}

function reasonFor(error: unknown): string | null {
  if (error instanceof InferenceUnavailableError) return error.message;
  const code = field(error, "code");
  if (typeof code === "string" && REFUSED_CODES.has(code)) return `connection refused (${code})`;
  if (typeof code === "string" && TIMEOUT_CODES.has(code)) return `timeout (${code})`;
  if (typeof code === "string" && STREAM_CUT_CODES.has(code)) return `stream cut (${code})`;

  // openai errors keep name "Error"; their class name tells the kind.
  const names = [field(error, "name"), field(field(error, "constructor"), "name")].map(String);
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (names.includes("APIConnectionTimeoutError") || /^Request timed out\.?$/i.test(message)) return "timeout";
  if (names.includes("APIConnectionError") || /^Connection error\.?$/i.test(message)) return "connection refused";
  if (/\bfetch failed\b/i.test(message)) return "fetch failed";
  if (/^No providers? available for tier\b|^No provider\/model available for tier\b/i.test(message)) {
    return "no provider available";
  }
  const status = field(error, "status");
  if (status === 503 && /loading model|unavailable_error/i.test(`${message} ${JSON.stringify(field(error, "error") ?? "")}`)) {
    return "HTTP 503 loading model";
  }
  return null;
}

/** Why the brain is unavailable, or null when the error is something else. Follows `cause` chains. */
export function inferenceUnavailableReason(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth++) {
    const reason = reasonFor(current);
    if (reason) return reason;
    current = field(current, "cause");
  }
  return null;
}

export function isInferenceUnavailable(error: unknown): boolean {
  return inferenceUnavailableReason(error) !== null;
}
