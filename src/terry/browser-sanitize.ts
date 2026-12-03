const SENSITIVE_KEYS = new Set([
  "approvaltoken", "terrysecuretoken", "terryagentconnectortoken",
  "terrybridgetoken", "assistantapitoken", "authorization",
  "cookie", "setcookie", "apikey", "accesstoken", "refreshtoken",
]);
const SECRET_ENV_KEYS = [
  "TERRY_SECURE_TOKEN", "TERRY_AGENT_CONNECTOR_TOKEN",
  "TERRY_BRIDGE_TOKEN", "ASSISTANT_API_TOKEN",
];
const REDACTED = "[REDACTED]";

function normalizedKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}
function collectApprovalTokens(value: unknown, output: string[], seen = new WeakSet<object>()): void {
  if (!value || typeof value !== "object" || seen.has(value as object)) return;
  seen.add(value as object);
  if (Array.isArray(value)) {
    for (const item of value) collectApprovalTokens(item, output, seen);
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (normalizedKey(key) === "approvaltoken" && typeof child === "string" && child.length >= 8) output.push(child);
    collectApprovalTokens(child, output, seen);
  }
}

/** Clone a JSON-compatible response, removing credential fields and redacting their values everywhere. */
export function sanitizeForBrowser<T>(value: T, configuredSecrets: string[] = []): T {
  const approvalTokens: string[] = [];
  collectApprovalTokens(value, approvalTokens);
  const secrets = [...new Set([...configuredSecrets, ...approvalTokens].filter((item) => item.length >= 8))]
    .sort((a, b) => b.length - a.length);
  const redact = (input: string): string => {
    let output = input;
    for (const secret of secrets) output = output.split(secret).join(REDACTED);
    return output.replace(/((?:approval[_-]?token|terry[_-]?(?:secure|agent[_-]?connector|bridge)[_-]?token|assistant[_-]?api[_-]?token)\s*[:=]\s*)["']?[^\s,"'}]+/gi, `$1${REDACTED}`);
  };
  const clone = (input: unknown, seen = new WeakMap<object, unknown>()): unknown => {
    if (typeof input === "string") return redact(input);
    if (!input || typeof input !== "object") return input;
    if (seen.has(input as object)) return "[Circular]";
    if (Array.isArray(input)) {
      const result: unknown[] = [];
      seen.set(input, result);
      for (const item of input) result.push(clone(item, seen));
      return result;
    }
    const result: Record<string, unknown> = {};
    seen.set(input as object, result);
    for (const [key, child] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(normalizedKey(key))) continue;
      result[key] = clone(child, seen);
    }
    return result;
  };
  return clone(value) as T;
}

export function configuredTerrySecrets(env: { get(name: string): string | undefined }): string[] {
  return SECRET_ENV_KEYS.map((name) => env.get(name) || "").filter((value) => value.length >= 8);
}
