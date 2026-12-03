import { describe, expect, it } from "vitest";
import { configuredTerrySecrets, sanitizeForBrowser } from "../../base44/shared/browser-sanitize.js";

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

  it("redacts configured secret values even when embedded in arbitrary nested strings", () => {
    const secrets = ["secure-secret-value", "connector-secret-value", "bridge-secret-value", "assistant-secret-value"];
    const output = sanitizeForBrowser({
      messages: ["prefix secure-secret-value suffix", { detail: ["connector-secret-value", "bridge-secret-value", "assistant-secret-value"] }],
    }, secrets);
    const serialized = JSON.stringify(output);
    for (const secret of secrets) expect(serialized).not.toContain(secret);
    expect(serialized.match(/\[REDACTED\]/g)).toHaveLength(4);
  });

  it("uses all configured Terry secret environment values", () => {
    const values: Record<string, string> = {
      TERRY_SECURE_TOKEN: "secure-token-value",
      TERRY_AGENT_CONNECTOR_TOKEN: "connector-token-value",
      TERRY_BRIDGE_TOKEN: "bridge-token-value",
      ASSISTANT_API_TOKEN: "assistant-token-value",
    };
    const secrets = configuredTerrySecrets({ get: (name) => values[name] });
    expect(secrets).toHaveLength(4);
    const output = sanitizeForBrowser({ note: Object.values(values).join("|") }, secrets);
    for (const value of Object.values(values)) expect(JSON.stringify(output)).not.toContain(value);
  });

  it("redacts approval tokens from free text and handles cycles", () => {
    const input: any = { message: "approvalToken=free-text-approval-token-value" };
    input.self = input;
    const output = sanitizeForBrowser(input);
    expect(output.message).not.toContain("free-text-approval-token-value");
    expect(output.self).toBe("[Circular]");
  });
});
