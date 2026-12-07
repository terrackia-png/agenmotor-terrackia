import { describe, expect, it } from "vitest";
import { validateTaskId, validateWorkerUrl } from "../../base44/shared/terryValidation.js";

describe("Base44 TERRY adapter input validation", () => {
  it("accepts an HTTPS Cloudflare Worker hostname with account subdomain", () => {
    expect(validateWorkerUrl("https://terry-bridge.account.workers.dev")).toBe("https://terry-bridge.account.workers.dev");
  });

  it.each([
    "http://terry-bridge.account.workers.dev",
    "https://workers.dev",
    "https://terry-bridge.example.com",
    "https://user:pass@terry-bridge.account.workers.dev",
    "https://terry-bridge.account.workers.dev:443",
    "https://terry-bridge.account.workers.dev:8443",
    "https://terry-bridge.account.workers.dev/path",
    "https://terry-bridge.account.workers.dev/?debug=1",
    "https://terry-bridge.account.workers.dev/#fragment",
  ])("rejects unsafe Worker URL %s", (value) => {
    expect(() => validateWorkerUrl(value)).toThrow();
  });

  it("accepts a Crockford ULID task identifier within the 48-bit timestamp range", () => {
    expect(validateTaskId("task_01ARZ3NDEKTSV4RRFFQ69G5FAV")).toBe("task_01ARZ3NDEKTSV4RRFFQ69G5FAV");
  });

  it.each([
    "", "task_short", "task_01ARZ3NDEKTSV4RRFFQ69G5FAI",
    "task_81ARZ3NDEKTSV4RRFFQ69G5FAV", "task_Z1ARZ3NDEKTSV4RRFFQ69G5FAV",
    "../task_01ARZ3NDEKTSV4RRFFQ69G5FAV", 42, null,
  ])("rejects invalid task ID %s", (value) => {
    expect(() => validateTaskId(value)).toThrow();
  });
});
