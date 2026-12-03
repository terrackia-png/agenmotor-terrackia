const SENSITIVE_KEYS = new Set([
  "approvaltoken", "terrysecuretoken", "terryagentconnectortoken", "terrybridgetoken",
  "assistantapitoken", "authorization", "cookie", "setcookie", "apikey", "accesstoken", "refreshtoken",
]);
const SECRET_ENV_KEYS = ["TERRY_SECURE_TOKEN", "TERRY_AGENT_CONNECTOR_TOKEN", "TERRY_BRIDGE_TOKEN", "ASSISTANT_API_TOKEN"];
const REDACTED = "[REDACTED]";
const normalize = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "");

export function configuredTerrySecrets(env: { get(name: string): string | undefined }): string[] {
  return SECRET_ENV_KEYS.map((name) => env.get(name) || "").filter((value) => value.length > 0);
}

function collectApprovalTokens(value: unknown, output: string[], seen = new WeakSet<object>()): void {
  if (!value || typeof value !== "object" || seen.has(value as object)) return;
  seen.add(value as object);
  if (Array.isArray(value)) { for (const item of value) collectApprovalTokens(item, output, seen); return; }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (normalize(key) === "approvaltoken" && typeof child === "string" && child.length > 0) output.push(child);
    collectApprovalTokens(child, output, seen);
  }
}

/** Sanitizes a response before it crosses the server-to-browser boundary. */
export function sanitizeForBrowser<T>(value: T, configuredSecrets: string[] = []): T {
  const approvalTokens: string[] = [];
  collectApprovalTokens(value, approvalTokens);
  const secrets = [...new Set([...configuredSecrets, ...approvalTokens].filter((s) => s.length > 0))]
    .sort((a, b) => b.length - a.length);
  const redact = (input: string) => {
    let result = input;
    for (const secret of secrets) result = result.split(secret).join(REDACTED);
    // Also redact credentials embedded in JSON serialized inside a string.
    result = result.replace(/((?:"approvalToken"|'approvalToken'|approvalToken)\\s*:\\s*")([^"]*)(")/gi, `$1${REDACTED}$3`);
    return result.replace(/((?:approval[_-]?token|terry[_-]?(?:secure|agent[_-]?connector|bridge)[_-]?token|assistant[_-]?api[_-]?token)\\s*[:=]\\s*)["']?[^\\s,"'}]+/gi, `$1${REDACTED}`);
  };
  const visit = (input: unknown, seen = new WeakMap<object, unknown>()): unknown => {
    if (typeof input === "string") return redact(input);
    if (!input || typeof input !== "object") return input;
    if (seen.has(input as object)) return "[Circular]";
    if (Array.isArray(input)) {
      const output: unknown[] = []; seen.set(input, output);
      for (const item of input) output.push(visit(item, seen));
      return output;
    }
    const output: Record<string, unknown> = {}; seen.set(input as object, output);
    for (const [key, child] of Object.entries(input as Record<string, unknown>)) {
      if (!SENSITIVE_KEYS.has(normalize(key))) {
        Object.defineProperty(output, key, {
          value: visit(child, seen), enumerable: true, writable: true, configurable: true,
        });
      }
    }
    return output;
  };
  return visit(value) as T;
}
