import { describe, expect, it } from "vitest";
import { isAuthorizedOperator, preTaskRejection, validateTaskId, validateWorkerUrl } from "../../base44/shared/terryValidation.js";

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

describe("E6.1: a create request that never produced a task gets a canonical status", () => {
  it.each([
    [400, { error: "INVALID_TASK_INPUT" }, "cancelled"],
    [400, { error: "INVALID_JSON" }, "cancelled"],
    [401, { error: "UNAUTHENTICATED" }, "cancelled"],
    [403, { error: "FORBIDDEN" }, "cancelled"],
    [404, { error: "TERRY_GOAL_NOT_FOUND: El objetivo 'g' no existe" }, "cancelled"],
    [404, { error: "ROUTE_NOT_ALLOWED" }, "cancelled"],
    [409, { error: "TERRY_DUPLICATE_TASK: Ya existe" }, "cancelled"],
    [400, { error: "TERRACKIA_SEMANTIC_REJECT: evidencia" }, "cancelled"],
    [413, { error: "REQUEST_TOO_LARGE" }, "cancelled"],
    [401, { error: "UNAUTHORIZED" }, "blocked"],
    [503, { error: "TERRY_WORKER_NOT_CONFIGURED" }, "blocked"],
    [503, { error: "TERRY_BRIDGE_NOT_CONFIGURED" }, "blocked"],
    [503, { error: "AGENMOTOR_CONNECTOR_OFFLINE" }, "blocked"],
    [504, { error: "AGENMOTOR_CONNECTOR_TIMEOUT" }, "blocked"],
    [502, { error: "INVALID_WORKER_RESPONSE" }, "blocked"],
    [502, { error: "INVALID_CONNECTOR_RESPONSE" }, "blocked"],
    [503, { error: "TERRY_NOT_CONFIGURED" }, "blocked"],
    [429, {}, "blocked"],
  ])("HTTP %i %j -> %s", (status, body, expected) => {
    const result = preTaskRejection(status, body);
    expect(result.status).toBe(expected);
    expect(result.taskId).toBeNull();
    expect(result).not.toHaveProperty("rejected");
    expect(["blocked", "cancelled"]).toContain(result.status);
  });

  it("keeps a canonical status already declared by Agenmotor", () => {
    expect(preTaskRejection(400, { error: "X", status: "blocked" }).status).toBe("blocked");
    expect(preTaskRejection(503, { error: "X", status: "cancelled" }).status).toBe("cancelled");
    expect(preTaskRejection(400, { error: "X", status: "rejected" }).status).toBe("cancelled");
  });

  it("never echoes a non-string error and bounds its length", () => {
    expect(preTaskRejection(500, { error: { secret: "x" } }).error).toBe("HTTP_500");
    expect(preTaskRejection(500, null).error).toBe("HTTP_500");
    expect(preTaskRejection(400, { error: "E".repeat(2000) }).error).toHaveLength(500);
  });
});

describe("E6.2: Base44 operator must be admin AND on the allowlist when one is set", () => {
  it("does not let the allowlist replace the admin role", () => {
    expect(isAuthorizedOperator({ email: "ops@x.com", role: "user" }, "ops@x.com")).toBe(false);
    expect(isAuthorizedOperator({ email: "ops@x.com", role: "admin" }, "ops@x.com")).toBe(true);
    expect(isAuthorizedOperator({ email: "other@x.com", role: "admin" }, "ops@x.com")).toBe(false);
    expect(isAuthorizedOperator({ role: "admin" }, "ops@x.com")).toBe(false);
  });
});
