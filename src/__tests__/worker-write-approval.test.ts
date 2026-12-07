import { mkdtemp, readFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalWorkerPool } from "../orchestration/local-worker.js";
import { approveToolAction, authorizeToolAction, listToolApprovals } from "../agent/tool-authorization.js";

async function makeDb() {
  const Database = (await import("better-sqlite3")).default;
  const { MIGRATION_V9 } = await import("../state/schema.js");
  const raw = new Database(":memory:");
  raw.exec(MIGRATION_V9);
  raw.prepare("INSERT INTO goals (id,title,description,status,created_at) VALUES ('g','g','d','active',datetime('now'))").run();
  raw.prepare("INSERT INTO task_graph (id, goal_id, title, description, status, agent_role, created_at) VALUES ('t1','g','t','d','running','generalist',datetime('now'))").run();
  return raw;
}

describe("worker write_file: no allowLocalWrite bypass (human approval required)", () => {
  let dir: string, raw: any, write: (args: Record<string, unknown>) => Promise<string>;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "worker-write-"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    raw = await makeDb();
    const pool: any = new LocalWorkerPool({ db: raw, inference: {} as any, conway: {} as any, workerId: "w" });
    const tool = pool.buildWorkerTools("worker-1", "t1", new AbortController().signal).find((t: any) => t.name === "write_file");
    write = (args) => tool.execute(args);
  });
  afterEach(async () => { vi.restoreAllMocks(); await rm(dir, { recursive: true, force: true }); });
  const exists = (f: string) => access(join(dir, f)).then(() => true, () => false);

  it("an unapproved write is NOT performed: APPROVAL_REQUIRED, file absent, task paused, pending approval recorded", async () => {
    const out = await write({ path: "notes/a.txt", content: "hello" });
    expect(out).toMatch(/^APPROVAL_REQUIRED:/);
    expect(await exists("notes/a.txt")).toBe(false);
    expect((raw.prepare("SELECT status FROM task_graph WHERE id='t1'").get() as any).status).toBe("awaiting_approval");
    expect(listToolApprovals(raw, "pending")).toHaveLength(1);
  });
  it("after a human approves, the SAME path+content is written exactly once (one-use)", async () => {
    await write({ path: "a.txt", content: "hello" });
    approveToolAction(raw, listToolApprovals(raw, "pending")[0].id);
    expect(await write({ path: "a.txt", content: "hello" })).toMatch(/^File written/);
    expect(await readFile(join(dir, "a.txt"), "utf8")).toBe("hello");
    expect(await write({ path: "a.txt", content: "hello" })).toMatch(/^APPROVAL_REQUIRED:/); // approval consumed
  });
  it("an approval is bound to the exact content and path: changed content or path needs a NEW approval", async () => {
    await write({ path: "a.txt", content: "hello" });
    approveToolAction(raw, listToolApprovals(raw, "pending")[0].id);
    expect(await write({ path: "a.txt", content: "EVIL" })).toMatch(/^APPROVAL_REQUIRED:/);
    expect(await write({ path: "b.txt", content: "hello" })).toMatch(/^APPROVAL_REQUIRED:/);
    expect(await exists("a.txt")).toBe(false);
    expect(await exists("b.txt")).toBe(false);
  });
  it("a write that can never succeed (outside workspace / protected path) is Blocked BEFORE asking a human", async () => {
    expect(await write({ path: "../escape.txt", content: "x" })).toMatch(/^Blocked:/);
    expect(await write({ path: ".env", content: "X=1" })).toMatch(/^Blocked:/);
    expect(await write({ path: "src/orchestration/terry-bridge.ts", content: "x" })).toMatch(/^Blocked:/);
    expect(listToolApprovals(raw, "pending")).toHaveLength(0);
  });
  it("even a human approval cannot make a protected-path write succeed", async () => {
    raw.exec("SELECT 1");
    const auth = authorizeToolAction(raw, "write_file", { path: ".env", content: "X=1" }, { actor: "worker-1", taskId: "t1" });
    approveToolAction(raw, (auth as any).approvalId);
    expect(await write({ path: ".env", content: "X=1" })).toMatch(/^Blocked:/);
    expect(await exists(".env")).toBe(false);
  });
  it("authorizeToolAction ignores a legacy allowLocalWrite option (no bypass left in the API)", () => {
    const r = authorizeToolAction(raw, "write_file", { path: "a.txt", content: "x" }, { actor: "w", taskId: "t1", allowLocalWrite: true } as any);
    expect(r.allowed).toBe(false);
  });
});
