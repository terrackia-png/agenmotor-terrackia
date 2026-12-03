import { describe, expect, it } from "vitest";
import { configuredTerrySecrets, sanitizeForBrowser } from "../../base44/shared/browser-sanitize.js";
 
function stringValues(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (!value || typeof value !== "object") return [];
  return Object.values(value as Record<string, unknown>).flatMap(stringValues);
}


describe("TERRY browser response sanitizer", () => {
  it("removes sensitive keys recursively from nested objects and arrays", () => {
    const input = {
      task: { status: "awaiting_approval", approvalToken: "one-time-approval-token-123" },
      nested: [{ credentials: { TERRY_BRIDGE_TOKEN: "bridge-value-secret" } }],
      list: [{ safe: "ok", ASSISTANT_API_TOKEN: "api-value-secret" }],
    };
    const output = sanitizeForBrowser(input);
    expect(JSON.stringify(output)).not.toMatch(/approvalToken|bridge-value-secret|api-value-secret|one-time-approval/);
    expect(output).toMatchObject({ task: { status: "awaiting_approval" }, nested: [{ credentials: {} }], list: [{ safe: "ok" }] });
  });

  it("redacts configured secrets and approval tokens of any non-empty length", () => {
    const secrets = ["x", "secure-secret-value", "connector-secret-value", "bridge-secret-value", "assistant-secret-value"];
    const output = sanitizeForBrowser({
      shortSecret: "x",
      shortApproval: { approvalToken: "a" },
      messages: ["prefix secure-secret-value suffix", { detail: ["connector-secret-value", "bridge-secret-value", "assistant-secret-value"] }],
    }, secrets);
    const values = stringValues(output);
    const serializedValues = values.join("\\n");
    for (const secret of [...secrets, "a"]) expect(serializedValues).not.toContain(secret);
    expect(values.filter((value) => value === "[REDACTED]")).toHaveLength(7);
  });

  it("redacts approvalToken embedded in a JSON string", () => {
    const output = sanitizeForBrowser({ message: '{"approvalToken":"json-token-secret"}' });
    expect(output.message).toContain('"approvalToken":"[REDACTED]"');
    expect(output.message).not.toContain("json-token-secret");
  });

  it("uses all configured Terry secret environment values, including short non-empty values", () => {
    const values: Record<string, string> = {
      TERRY_SECURE_TOKEN: "s",
      TERRY_AGENT_CONNECTOR_TOKEN: "connector-token-value",
      TERRY_BRIDGE_TOKEN: "bridge-token-value",
      ASSISTANT_API_TOKEN: "assistant-token-value",
    };
    const secrets = configuredTerrySecrets({ get: (name) => values[name] });
    expect(secrets).toHaveLength(4);
    const output = sanitizeForBrowser({ note: Object.values(values).join("|") }, secrets);
    for (const value of Object.values(values)) expect(JSON.stringify(output)).not.toContain(value);
  });

  it("preserves a safe own __proto__ key without changing the output prototype", () => {
    const input = JSON.parse('{"__proto__":{"polluted":true},"safe":"ok"}');
    const output = sanitizeForBrowser(input);
    expect(Object.getPrototypeOf(output)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(output, "__proto__")).toBe(true);
    expect(output["__proto__"]).toEqual({ polluted: true });
    expect(({} as any).polluted).toBeUndefined();
  });

  it("redacts approval tokens from free text and handles cycles", () => {
    const input: any = { message: "approvalToken=free-text-approval-token-value" };
    input.self = input;
    const output = sanitizeForBrowser(input);
    expect(output.message).not.toContain("free-text-approval-token-value");
    expect(output.self).toBe("[Circular]");
  });
});
