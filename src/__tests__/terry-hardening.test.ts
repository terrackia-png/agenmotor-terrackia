import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssistantGateway } from "../assistant/gateway.js";
import { TerryBridge } from "../orchestration/terry-bridge.js";
import { recoverOrphanedTasks } from "../orchestration/task-graph.js";
import { getTaskById } from "../state/database.js";
import { isRelayAllowedRoute, stripApprovalTokens, remoteBridgeApprovalSeparationError } from "../terry/worker-connector.js";
import { isAuthorizedOperator } from "../../base44/shared/terryValidation.js";
import type { AgenmotorDatabase } from "../types.js";
import type { UnifiedInferenceClient } from "../inference/inference-client.js";

const TOKEN = "t".repeat(24), APPROVAL = "a".repeat(24), SECURE = "s".repeat(24);
const HEX = "ab".repeat(32);

async function makeDb() {
  const Database = (await import("better-sqlite3")).default;
  const { MIGRATION_V9 } = await import("../state/schema.js");
  const raw = new Database(":memory:");
  raw.exec(MIGRATION_V9);
  raw.exec(`CREATE TABLE IF NOT EXISTS wake_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, reason TEXT NOT NULL, payload TEXT DEFAULT '{}', consumed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
  raw.prepare("INSERT INTO goals (id, title, description, status, created_at) VALUES ('g1','G','d','active',datetime('now'))").run();
  return raw;
}

describe("security: connector never leaks approval tokens", () => {
  it("drops approvalToken / approval_token at any depth and redacts text occurrences", () => {
    const out = new TextDecoder().decode(stripApprovalTokens(new TextEncoder().encode(JSON.stringify({
      taskId: "t1", approvalToken: HEX, nested: { list: [{ approval_token: HEX, ok: 1 }], note: `x ${HEX} y` },
    }))));
    expect(out).not.toContain(HEX);
    expect(JSON.parse(out).nested.list[0]).toEqual({ ok: 1 });
    expect(JSON.parse(out).taskId).toBe("t1");
  });
  it("redacts a token inside non-JSON text", () => {
    const out = new TextDecoder().decode(stripApprovalTokens(new TextEncoder().encode(`approvalToken: ${HEX}`)));
    expect(out).not.toContain(HEX);
  });
  it("only relays the 4 read/create routes; approval routes are not relayable", () => {
    expect(isRelayAllowedRoute("GET", "/v1/goals")).toBe(true);
    expect(isRelayAllowedRoute("POST", "/v1/tasks")).toBe(true);
    for (const [m, p] of [["POST", "/v1/tasks/task_1/approve"], ["POST", "/v1/tasks/task_1/reject"],
      ["POST", "/v1/tasks/task_1/approval-token"], ["GET", "/v1/tool-approvals"], ["POST", "/v1/chat"], ["DELETE", "/v1/tasks"]] as const)
      expect(isRelayAllowedRoute(m, p), `${m} ${p}`).toBe(false);
  });
  it("fails closed unless a distinct approval credential exists", () => {
    expect(remoteBridgeApprovalSeparationError({ ASSISTANT_API_TOKEN: "a" } as any)).toMatch(/must be set/);
    expect(remoteBridgeApprovalSeparationError({ ASSISTANT_API_TOKEN: "a", ASSISTANT_APPROVAL_TOKEN: "a" } as any)).toMatch(/differ/);
    expect(remoteBridgeApprovalSeparationError({ ASSISTANT_API_TOKEN: "a", ASSISTANT_APPROVAL_TOKEN: "b" } as any)).toBeNull();
  });
});

describe("security: gateway token scopes and Host validation", () => {
  let gateway: AssistantGateway, raw: any, base: string;
  beforeEach(async () => {
    raw = await makeDb();
    vi.stubEnv("TERRY_SECURE_TOKEN", SECURE);
    gateway = new AssistantGateway({
      inference: { chat: vi.fn() } as unknown as UnifiedInferenceClient,
      db: { raw, getAgentState: () => "idle" } as unknown as AgenmotorDatabase,
      host: "127.0.0.1", port: 0, token: TOKEN, approvalToken: APPROVAL, terryBridge: new TerryBridge({ db: raw }),
    });
    base = `http://127.0.0.1:${(await gateway.start()).port}`;
  });
  afterEach(async () => { await gateway.stop(); raw.close(); vi.unstubAllEnvs(); });
  const call = (path: string, token: string, init: RequestInit = {}) => fetch(base + path, {
    ...init, headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(init.headers as any) },
  });

  it("task scope: 202 has NO approvalToken; approve/reject/approval-token/tool-approvals => 403", async () => {
    const res = await call("/v1/tasks", TOKEN, { method: "POST", body: JSON.stringify({ goalId: "g1", title: "Do thing" }) });
    expect(res.status).toBe(202);
    const body = await res.json() as any;
    expect(body.status).toBe("awaiting_approval");
    expect(JSON.stringify(body)).not.toMatch(/approvalToken|[a-f0-9]{64}/);
    for (const [m, p] of [["POST", `/v1/tasks/${body.taskId}/approve`], ["POST", `/v1/tasks/${body.taskId}/reject`],
      ["POST", `/v1/tasks/${body.taskId}/approval-token`], ["GET", "/v1/tool-approvals"]]) {
      const r = await call(p, TOKEN, { method: m, body: m === "POST" ? JSON.stringify({ approvalToken: HEX }) : undefined });
      expect(r.status, `${m} ${p}`).toBe(403);
      expect(await r.json()).toEqual({ error: "APPROVAL_SCOPE_REQUIRED" });
    }
    expect(getTaskById(raw, body.taskId)?.status).toBe("awaiting_approval");
  });

  it("approval scope can obtain a token, and that token approves exactly once", async () => {
    const created = await (await call("/v1/tasks", TOKEN, { method: "POST", body: JSON.stringify({ goalId: "g1", title: "Do thing" }) })).json() as any;
    const tok = await (await call(`/v1/tasks/${created.taskId}/approval-token`, APPROVAL, { method: "POST", body: "{}" })).json() as any;
    expect(tok.approvalToken).toMatch(/^[a-f0-9]{64}$/);
    const ok = await call(`/v1/tasks/${created.taskId}/approve`, APPROVAL, { method: "POST", body: JSON.stringify({ approvalToken: tok.approvalToken }) });
    expect(ok.status).toBe(200);
    expect(getTaskById(raw, created.taskId)?.status).toBe("pending");
    const again = await call(`/v1/tasks/${created.taskId}/approve`, APPROVAL, { method: "POST", body: JSON.stringify({ approvalToken: tok.approvalToken }) });
    expect(again.status).not.toBe(200);
  });

  it("reissue invalidates the previous token and refuses non-awaiting tasks", async () => {
    const bridge = new TerryBridge({ db: raw });
    const t = await bridge.submitTask({ token: SECURE, goalId: "g1", title: "Reissue me" });
    const fresh = bridge.reissueApprovalToken(t.taskId);
    expect(fresh.approvalToken).not.toBe(t.approvalToken);
    expect(() => bridge.approveTask(t.taskId, t.approvalToken!)).toThrow();
    bridge.approveTask(t.taskId, fresh.approvalToken!);
    expect(() => bridge.reissueApprovalToken(t.taskId)).toThrow(/NOT_AWAITING_APPROVAL/);
  });

  it("rejects wrong tokens with 401 and non-loopback Host headers with 421", async () => {
    expect((await call("/v1/tasks", "wrong")).status).toBe(401);
    const url = new URL(base);
    const { request } = await import("node:http");
    const status = await new Promise<number>((resolve, reject) => {
      const r = request({ host: "127.0.0.1", port: Number(url.port), path: "/health", headers: { host: "evil.example.com" } }, (res) => { res.resume(); resolve(res.statusCode!); });
      r.on("error", reject); r.end();
    });
    expect(status).toBe(421);
  });

  it("listing truncates oversized results and descriptions", async () => {
    const bridge = new TerryBridge({ db: raw });
    const t = await bridge.submitTask({ token: SECURE, goalId: "g1", title: "Big result" });
    raw.prepare("UPDATE task_graph SET result = ?, description = ? WHERE id = ?")
      .run(JSON.stringify({ success: true, output: "x".repeat(200_000) }), "d".repeat(50_000), t.taskId);
    const res = await call("/v1/tasks", TOKEN);
    const text = await res.text();
    expect(text.length).toBeLessThan(10_000);
    const task = JSON.parse(text).tasks.find((x: any) => x.id === t.taskId);
    expect(task.result.truncated).toBe(true);
    expect(task.description.length).toBe(1000);
    // the per-task endpoint still returns the full result
    const full = await (await call(`/v1/tasks/${t.taskId}`, TOKEN)).json() as any;
    expect(full.task.result.output.length).toBe(200_000);
  });

  it("constructor refuses identical task and approval tokens", () => {
    expect(() => new AssistantGateway({ inference: {} as any, db: {} as any, host: "127.0.0.1", port: 0, token: "same", approvalToken: "same" })).toThrow();
  });
});

describe("resilience: crash recovery of orphaned tasks", () => {
  it("re-queues running/assigned tasks, fails when retries are exhausted, never touches awaiting_approval", async () => {
    const raw = await makeDb();
    vi.stubEnv("TERRY_SECURE_TOKEN", SECURE);
    const bridge = new TerryBridge({ db: raw });
    const ids: string[] = [];
    for (const title of ["run", "assigned", "exhausted", "await"]) ids.push((await bridge.submitTask({ token: SECURE, goalId: "g1", title })).taskId);
    raw.prepare("UPDATE task_graph SET status='running', assigned_to='local://w1', started_at=datetime('now') WHERE id=?").run(ids[0]);
    raw.prepare("UPDATE task_graph SET status='assigned', assigned_to='0xparent' WHERE id=?").run(ids[1]);
    raw.prepare("UPDATE task_graph SET status='running', assigned_to='0xparent', retry_count=max_retries WHERE id=?").run(ids[2]);
    const r = recoverOrphanedTasks(raw);
    expect(r.retried.sort()).toEqual([ids[0], ids[1]].sort());
    expect(r.failed).toEqual([ids[2]]);
    expect(getTaskById(raw, ids[0])).toMatchObject({ status: "pending", assignedTo: null });
    expect(getTaskById(raw, ids[2])?.status).toBe("failed");
    expect(getTaskById(raw, ids[3])?.status).toBe("awaiting_approval");
    expect(recoverOrphanedTasks(raw)).toEqual({ retried: [], failed: [] });
    raw.close(); vi.unstubAllEnvs();
  });
});

describe("Base44 operator authorization", () => {
  it("admin is always required; the allowlist only narrows it (AND); anonymous never", () => {
    expect(isAuthorizedOperator(null, "")).toBe(false);
    expect(isAuthorizedOperator({ email: "a@x.com", role: "user" }, "")).toBe(false);
    expect(isAuthorizedOperator({ email: "a@x.com", role: "admin" }, "")).toBe(true);
    expect(isAuthorizedOperator({ email: "A@x.com", role: "user" }, "a@x.com, b@x.com")).toBe(false);
    expect(isAuthorizedOperator({ email: "A@x.com", role: "admin" }, "a@x.com, b@x.com")).toBe(true);
    expect(isAuthorizedOperator({ email: "c@x.com", role: "admin" }, "a@x.com")).toBe(false);
  });
});

import { readBoundedBody } from "../terry/worker-connector.js";
describe("connector: bounded response streaming", () => {
  it("stops reading and cancels the stream once the limit is crossed (does not buffer the whole body)", async () => {
    let pulled = 0, cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) { pulled++; controller.enqueue(new Uint8Array(1000)); if (pulled > 100_000) controller.close(); },
      cancel() { cancelled = true; },
    });
    const out = await readBoundedBody(new Response(body), 5000);
    expect(out).toBeNull();
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(20); // ~100 MB endless stream was not consumed
  });
  it("short-circuits on an oversized content-length without reading", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(new Uint8Array(10)); } });
    const res = new Response(body, { headers: { "content-length": "999999999" } });
    expect(await readBoundedBody(res, 1000)).toBeNull();
    expect(pulled).toBeLessThanOrEqual(2);
  });
  it("returns the exact bytes when under the limit", async () => {
    const out = await readBoundedBody(new Response("hello"), 100);
    expect(new TextDecoder().decode(out!)).toBe("hello");
  });
});

describe("connector: readBoundedBody uses a single bounded buffer (regression)", () => {
  it("copies each chunk on arrival: a producer that REUSES its chunk buffer still yields correct bytes", async () => {
    // Old code retained chunk references and concatenated at the end (2x memory) -> every
    // retained chunk aliased the same reused buffer and the output was corrupted.
    const reused = new Uint8Array(4);
    let i = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) { if (i >= 3) return c.close(); reused.fill(65 + i++); c.enqueue(reused); },
    });
    const out = await readBoundedBody(new Response(body), 100);
    expect(new TextDecoder().decode(out!)).toBe("AAAABBBBCCCC");
  });
  it("never allocates beyond maxBytes and returns a view over ONE buffer", async () => {
    const out = (await readBoundedBody(new Response(new Uint8Array(900), { headers: { "content-length": "900" } }), 1000))!;
    expect(out.byteLength).toBe(900);
    expect(out.buffer.byteLength).toBeLessThanOrEqual(1000);
  });
  it("a lying (small) content-length cannot exceed the bound: the cut is exact and returns null", async () => {
    const body = new ReadableStream<Uint8Array>({ pull(c) { c.enqueue(new Uint8Array(300)); } });
    const res = new Response(body, { headers: { "content-length": "10" } });
    expect(await readBoundedBody(res, 1000)).toBeNull();
  });
  it("body of exactly maxBytes is accepted, maxBytes+1 is rejected", async () => {
    expect((await readBoundedBody(new Response(new Uint8Array(1000)), 1000))!.byteLength).toBe(1000);
    expect(await readBoundedBody(new Response(new Uint8Array(1001)), 1000)).toBeNull();
  });
});

describe("connector: readBoundedBody allocation profile (no growth sequence)", () => {
  function trackAllocations<T>(minSize: number, fn: () => Promise<T>): Promise<{ result: T; sizes: number[] }> {
    const sizes: number[] = [];
    const Original = globalThis.Uint8Array;
    globalThis.Uint8Array = new Proxy(Original, {
      construct(target, args, newTarget) {
        if (typeof args[0] === "number" && args[0] >= minSize) sizes.push(args[0]);
        return Reflect.construct(target, args, newTarget);
      },
    }) as typeof Uint8Array;
    return fn().then((result) => ({ result, sizes })).finally(() => { globalThis.Uint8Array = Original; });
  }
  const streamOf = (chunks: number, size: number) => {
    let i = 0;
    return new ReadableStream<Uint8Array>({ pull(c) { if (i >= chunks) return c.close(); c.enqueue(new Uint8Array(size).fill(i++ % 251)); } });
  };

  it("chunked body (NO content-length): exactly ONE allocation of maxBytes — no 16K,32K,64K... growth sequence, and bytes are intact", async () => {
    const MAX = 700_000;
    const { result, sizes } = await trackAllocations(4096, () => readBoundedBody(new Response(streamOf(500, 1000)), MAX));
    expect(sizes).toEqual([MAX]);
    expect(result!.byteLength).toBe(500_000);
    expect(result![0]).toBe(0); expect(result![1000]).toBe(1); expect(result![499_999]).toBe(499 % 251);
  });
  it("declared content-length: ONE exact allocation (no over-reservation)", async () => {
    const res = new Response(new Uint8Array(50_000), { headers: { "content-length": "50000" } }); // built outside the tracker
    const { result, sizes } = await trackAllocations(4096, () => readBoundedBody(res, 700_000));
    expect(sizes).toEqual([50_000]);
    expect(result!.byteLength).toBe(50_000);
  });
  it("a body longer than a wrong content-length jumps ONCE to maxBytes (declared + max, never a doubling chain)", async () => {
    const res = new Response(streamOf(20, 1000), { headers: { "content-length": "5000" } });
    const { result, sizes } = await trackAllocations(4096, () => readBoundedBody(res, 100_000));
    expect(sizes).toEqual([5000, 100_000]);
    expect(result!.byteLength).toBe(20_000);
    expect(result![19_999]).toBe(19 % 251);
  });
  it("compressed responses (content-encoding) ignore the compressed content-length", async () => {
    const res = new Response(streamOf(20, 1000), { headers: { "content-length": "300", "content-encoding": "gzip" } });
    const { result, sizes } = await trackAllocations(4096, () => readBoundedBody(res, 100_000));
    expect(sizes).toEqual([100_000]);
    expect(result!.byteLength).toBe(20_000);
  });
  it("over the limit without content-length: cancelled, null, and never more than ONE maxBytes allocation", async () => {
    let cancelled = false;
    let i = 0;
    const body = new ReadableStream<Uint8Array>({ pull(c) { i++; c.enqueue(new Uint8Array(1000)); }, cancel() { cancelled = true; } });
    const { result, sizes } = await trackAllocations(4096, () => readBoundedBody(new Response(body), 700_000));
    expect(result).toBeNull();
    expect(cancelled).toBe(true);
    expect(sizes).toEqual([700_000]);
    expect(i).toBeLessThan(710);
  });
});
