import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssistantGateway } from "../assistant/gateway.js";
import { TerryBridge } from "../orchestration/terry-bridge.js";
import {
  createCloudflareAccessVerifier,
  createLocalConsoleVerifier,
  createUnavailableVerifier,
  humanIdentityVerifierFromEnv,
  isLoopbackAddress,
  type HumanIdentityVerifier,
  type JwtVerifyFn,
} from "../orchestration/approval-identity.js";
import { getTaskById } from "../state/database.js";
import type { AutomatonDatabase } from "../types.js";
import type { UnifiedInferenceClient } from "../inference/inference-client.js";

const TEAM = "https://terrackia-test.cloudflareaccess.com";
const AUD = "a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6";
const APPROVER = "responsable@example.com";
const JWT = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl";
const NOW = 1_800_000_000_000;

function claims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { iss: TEAM, aud: [AUD], sub: "user-123", email: APPROVER, type: "app",
    iat: NOW / 1000 - 10, nbf: NOW / 1000 - 10, exp: NOW / 1000 + 600, ...overrides };
}

/** Simulated signature check (stands in for jose's jwtVerify; jose is not a dependency). */
function simulatedVerifier(payload: Record<string, unknown> | Error): JwtVerifyFn {
  return vi.fn(async (jwt: string) => {
    if (payload instanceof Error) throw payload;
    if (jwt !== JWT) throw new Error("signature mismatch");
    return { payload };
  });
}

function access(payload: Record<string, unknown> | Error = claims(), emails = [APPROVER]) {
  return createCloudflareAccessVerifier({ teamDomain: TEAM, audience: AUD, allowedEmails: emails,
    verifyJwt: simulatedVerifier(payload), now: () => NOW });
}

const local = { headers: {}, remoteAddress: "127.0.0.1", gatewayLoopback: true };

describe("E6.2 local console identity", () => {
  const verifier = createLocalConsoleVerifier();
  it("accepts only a loopback peer on a loopback gateway, without forwarding headers", async () => {
    await expect(verifier.verify(local)).resolves.toEqual({ method: "local-console", subject: "local-operator" });
    await expect(verifier.verify({ ...local, remoteAddress: "::ffff:127.0.0.1" })).resolves.toBeTruthy();
    await expect(verifier.verify({ ...local, remoteAddress: "::1" })).resolves.toBeTruthy();
  });
  it.each([
    ["non-loopback gateway", { ...local, gatewayLoopback: false }],
    ["remote peer", { ...local, remoteAddress: "192.168.1.20" }],
    ["unknown peer", { ...local, remoteAddress: undefined }],
    ["relayed by the Cloudflare connector", { ...local, headers: { "x-terry-relay": "1" } }],
    ["proxied (x-forwarded-for)", { ...local, headers: { "x-forwarded-for": "203.0.113.9" } }],
    ["proxied (cf-connecting-ip)", { ...local, headers: { "cf-connecting-ip": "203.0.113.9" } }],
  ])("refuses: %s", async (_label, context) => {
    await expect(verifier.verify(context)).rejects.toThrow(/^HUMAN_IDENTITY_REQUIRED/);
  });
  it("recognises loopback addresses strictly", () => {
    expect(isLoopbackAddress("127.0.0.2")).toBe(true);
    expect(isLoopbackAddress("10.0.0.1")).toBe(false);
    expect(isLoopbackAddress("127.0.0.1.evil")).toBe(false);
  });
});

describe("E6.2 Cloudflare Access identity (simulated signature verifier)", () => {
  const withJwt = (jwt: string | string[]) => ({ headers: { "cf-access-jwt-assertion": jwt }, remoteAddress: "10.0.0.5", gatewayLoopback: false });

  it("returns the verified approver", async () => {
    await expect(access().verify(withJwt(JWT))).resolves.toEqual({ method: "cloudflare-access", subject: "user-123", email: APPROVER });
  });
  it("passes issuer and audience to the signature verifier", async () => {
    const verifyJwt = simulatedVerifier(claims());
    await createCloudflareAccessVerifier({ teamDomain: TEAM, audience: AUD, allowedEmails: [APPROVER], verifyJwt, now: () => NOW }).verify(withJwt(JWT));
    expect(verifyJwt).toHaveBeenCalledWith(JWT, { issuer: TEAM, audience: AUD });
  });
  it("requires the assertion header", async () => {
    await expect(access().verify({ headers: {}, gatewayLoopback: false })).rejects.toThrow(/^HUMAN_IDENTITY_REQUIRED/);
    await expect(access().verify(withJwt([JWT, JWT]))).rejects.toThrow(/^HUMAN_IDENTITY_REQUIRED/);
  });
  it("rejects malformed tokens and signature failures", async () => {
    await expect(access().verify(withJwt("not-a-jwt"))).rejects.toThrow(/^HUMAN_IDENTITY_INVALID/);
    await expect(access().verify(withJwt("a.b.c"))).rejects.toThrow(/^HUMAN_IDENTITY_INVALID/);
    await expect(access(new Error("bad signature")).verify(withJwt(JWT))).rejects.toThrow(/^HUMAN_IDENTITY_INVALID/);
  });
  it.each([
    ["wrong issuer", { iss: "https://other.cloudflareaccess.com" }],
    ["wrong audience", { aud: ["someone-else"] }],
    ["expired", { exp: NOW / 1000 - 3600 }],
    ["missing exp", { exp: undefined }],
    ["not yet valid", { nbf: NOW / 1000 + 3600 }],
    ["service token instead of a person", { type: "service" }],
    ["missing subject", { sub: "" }],
  ])("re-checks claims even if the library accepted them: %s", async (_label, override) => {
    await expect(access(claims(override)).verify(withJwt(JWT))).rejects.toThrow(/^HUMAN_IDENTITY_INVALID/);
  });
  it("refuses a valid person who is not an approver", async () => {
    await expect(access(claims({ email: "intruso@example.com" })).verify(withJwt(JWT))).rejects.toThrow(/^HUMAN_IDENTITY_NOT_AUTHORIZED/);
    await expect(access(claims({ email: undefined })).verify(withJwt(JWT))).rejects.toThrow(/^HUMAN_IDENTITY_NOT_AUTHORIZED/);
  });
  it.each([
    [{ teamDomain: "http://terrackia-test.cloudflareaccess.com" }],
    [{ teamDomain: "https://terrackia-test.example.com" }],
    [{ teamDomain: `${TEAM}/path` }],
    [{ audience: "" }],
    [{ allowedEmails: [] }],
    [{ allowedEmails: [" "] }],
  ])("refuses an incomplete configuration %j", (override) => {
    expect(() => createCloudflareAccessVerifier({ teamDomain: TEAM, audience: AUD, allowedEmails: [APPROVER],
      verifyJwt: simulatedVerifier(claims()), ...override } as any)).toThrow();
  });
});

describe("E6.2 verifier from the environment fails closed", () => {
  it("defaults to the local console", () => {
    expect(humanIdentityVerifierFromEnv({}).mode).toBe("local-console");
  });
  it("cloudflare-access without a signature verifier (jose pending) approves nothing", async () => {
    const verifier = humanIdentityVerifierFromEnv({ TERRY_APPROVAL_IDENTITY: "cloudflare-access",
      TERRY_ACCESS_TEAM_DOMAIN: TEAM, TERRY_ACCESS_AUD: AUD, TERRY_APPROVER_EMAILS: APPROVER });
    await expect(verifier.verify(local)).rejects.toThrow(/^HUMAN_IDENTITY_VERIFIER_UNAVAILABLE/);
  });
  it("cloudflare-access with an incomplete configuration approves nothing", async () => {
    const verifier = humanIdentityVerifierFromEnv({ TERRY_APPROVAL_IDENTITY: "cloudflare-access", TERRY_ACCESS_TEAM_DOMAIN: TEAM },
      { verifyJwt: simulatedVerifier(claims()) });
    await expect(verifier.verify(local)).rejects.toThrow(/^HUMAN_IDENTITY_VERIFIER_UNAVAILABLE/);
  });
  it("an unknown mode approves nothing", async () => {
    await expect(humanIdentityVerifierFromEnv({ TERRY_APPROVAL_IDENTITY: "none" }).verify(local))
      .rejects.toThrow(/^HUMAN_IDENTITY_VERIFIER_UNAVAILABLE/);
  });
});

const API = "t".repeat(24), APPROVAL = "a".repeat(24), SECURE = "s".repeat(24);

async function makeDb() {
  const Database = (await import("better-sqlite3")).default;
  const { MIGRATION_V9 } = await import("../state/schema.js");
  const raw = new Database(":memory:");
  raw.exec(MIGRATION_V9);
  raw.exec(`CREATE TABLE IF NOT EXISTS wake_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT DEFAULT '{}', consumed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
  raw.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES ('g1','G','d','active',datetime('now'))").run();
  return raw;
}

describe("E6.2/E6.1 through the gateway: no identity, no approval; canonical pre-task rejection", () => {
  let gateway: AssistantGateway | undefined, raw: any, base: string, bridge: TerryBridge;

  async function start(identityVerifier?: HumanIdentityVerifier) {
    gateway = new AssistantGateway({
      inference: { chat: vi.fn() } as unknown as UnifiedInferenceClient,
      db: { raw, getAgentState: () => "idle" } as unknown as AutomatonDatabase,
      host: "127.0.0.1", port: 0, token: API, approvalToken: APPROVAL, terryBridge: bridge, identityVerifier,
    });
    base = `http://127.0.0.1:${(await gateway.start()).port}`;
  }
  const call = (path: string, token: string, init: RequestInit = {}) => fetch(base + path, {
    ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init.headers as any) },
  });
  const pendingTask = async () => bridge.submitTask({ token: SECURE, goalId: "g1", title: `Tarea ${Math.random()}` });
  const wakePayloads = () => raw.prepare("SELECT payload FROM wake_events").all().map((row: any) => JSON.parse(row.payload));

  beforeEach(async () => {
    raw = await makeDb();
    vi.stubEnv("TERRY_SECURE_TOKEN", SECURE);
    vi.stubEnv("AUTONOMY_MODE", "supervised");
    bridge = new TerryBridge({ db: raw, autonomyMode: "supervised" });
  });
  afterEach(async () => { await gateway?.stop(); gateway = undefined; raw.close(); vi.unstubAllEnvs(); });

  it("approval scope without a verifiable identity approves nothing (verifier unavailable)", async () => {
    await start(createUnavailableVerifier("cloudflare-access", "jose pending"));
    const task = await pendingTask();
    for (const action of ["approve", "reject"]) {
      const r = await call(`/v1/tasks/${task.taskId}/${action}`, APPROVAL, { method: "POST", body: JSON.stringify({ approvalToken: task.approvalToken }) });
      expect(r.status).toBe(503);
      expect((await r.json() as any).error).toMatch(/^HUMAN_IDENTITY_VERIFIER_UNAVAILABLE/);
    }
    const reissue = await call(`/v1/tasks/${task.taskId}/approval-token`, APPROVAL, { method: "POST", body: "{}" });
    expect(reissue.status).toBe(503);
    expect(getTaskById(raw, task.taskId)?.status).toBe("awaiting_approval");
  });

  it("Access mode: a missing or foreign assertion approves nothing; a verified approver does", async () => {
    await start(access());
    const task = await pendingTask();
    const body = JSON.stringify({ approvalToken: task.approvalToken });
    const missing = await call(`/v1/tasks/${task.taskId}/approve`, APPROVAL, { method: "POST", body });
    expect(missing.status).toBe(403);
    const forged = await call(`/v1/tasks/${task.taskId}/approve`, APPROVAL, { method: "POST", body, headers: { "cf-access-jwt-assertion": "x.y.z" } });
    expect(forged.status).toBe(403);
    expect(getTaskById(raw, task.taskId)?.status).toBe("awaiting_approval");

    const ok = await call(`/v1/tasks/${task.taskId}/approve`, APPROVAL, { method: "POST", body, headers: { "cf-access-jwt-assertion": JWT } });
    expect(ok.status).toBe(200);
    expect(getTaskById(raw, task.taskId)?.status).toBe("pending");
    expect(wakePayloads()).toContainEqual({ taskId: task.taskId, approver: { method: "cloudflare-access", subject: "user-123", email: APPROVER } });
  });

  it("local console: a relayed request is never the local approver, even with the approval credential", async () => {
    await start(createLocalConsoleVerifier());
    const task = await pendingTask();
    const body = JSON.stringify({ approvalToken: task.approvalToken });
    const relayed = await call(`/v1/tasks/${task.taskId}/reject`, APPROVAL, { method: "POST", body, headers: { "x-terry-relay": "1" } });
    expect(relayed.status).toBe(403);
    expect(getTaskById(raw, task.taskId)?.status).toBe("awaiting_approval");

    const rejected = await call(`/v1/tasks/${task.taskId}/reject`, APPROVAL, { method: "POST", body });
    expect(rejected.status).toBe(200);
    expect((await rejected.json() as any).status).toBe("cancelled");
    expect(getTaskById(raw, task.taskId)?.status).toBe("cancelled");
    expect(wakePayloads()).toContainEqual({ taskId: task.taskId, approver: { method: "local-console", subject: "local-operator" } });
  });

  it("E6.1: a create refused before the task exists returns cancelled/blocked with taskId null", async () => {
    await start(createLocalConsoleVerifier());
    const unknownGoal = await call("/v1/tasks", API, { method: "POST", body: JSON.stringify({ goalId: "no-such-goal", title: "X" }) });
    expect(unknownGoal.status).toBe(404);
    expect(await unknownGoal.json()).toMatchObject({ taskId: null, status: "cancelled" });

    const invalid = await call("/v1/tasks", API, { method: "POST", body: JSON.stringify({ goalId: "g1", title: "" }) });
    expect(await invalid.json()).toMatchObject({ error: "INVALID_TASK_REQUEST", taskId: null, status: "cancelled" });

    await call("/v1/tasks", API, { method: "POST", body: JSON.stringify({ goalId: "g1", title: "Duplicada" }) });
    const duplicate = await call("/v1/tasks", API, { method: "POST", body: JSON.stringify({ goalId: "g1", title: "Duplicada" }) });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toMatchObject({ taskId: null, status: "cancelled" });

    vi.stubEnv("TERRY_SECURE_TOKEN", "");
    vi.stubEnv("JARVIS_SECURE_TOKEN", "");
    const notConfigured = await call("/v1/tasks", API, { method: "POST", body: JSON.stringify({ goalId: "g1", title: "Y" }) });
    expect(notConfigured.status).toBe(503);
    expect(await notConfigured.json()).toEqual({ error: "TERRY_NOT_CONFIGURED", taskId: null, status: "blocked" });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM task_graph").get().n).toBe(1);
  });
});
