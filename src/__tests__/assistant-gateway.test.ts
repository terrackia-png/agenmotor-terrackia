import { describe, expect, it } from "vitest";
import { buildAssistantSystemPrompt, isLoopbackUrl } from "../assistant/gateway.js";

describe("local assistant gateway foundations", () => {
  it("instructs the assistant to answer in the user's latest language", () => {
    expect(buildAssistantSystemPrompt()).toContain("same language as the user's latest message");
  });

  it("uses JARVIS as the interface identity and keeps TERRY as a separate advisor", () => {
    const prompt = buildAssistantSystemPrompt();
    expect(prompt).toContain("You are JARVIS");
    expect(prompt).toContain("TERRY is a separate strategic advisor");
  });

  it("accepts only local HTTP service URLs", () => {
    expect(isLoopbackUrl("http://127.0.0.1:8080")).toBe(true);
    expect(isLoopbackUrl("http://localhost:8081")).toBe(true);
    expect(isLoopbackUrl("http://[::1]:8082")).toBe(true);
    expect(isLoopbackUrl("https://example.com")).toBe(false);
    expect(isLoopbackUrl("file://localhost/etc/passwd")).toBe(false);
  });
});
