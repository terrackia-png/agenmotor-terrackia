/**
 * Machine controls that replace the human in front of INTERNAL work (AUTONOMY_MODE=autonomous).
 * Money, publication and system actions still need a human (see protected-actions.ts).
 *
 *  - quotas: tasks/goals per hour, concurrent workers, turns per task, delegation depth, repeated calls
 *  - kill switch: global and per-goal pause (kv autonomy.pause, env AUTONOMY_PAUSED=true)
 *  - hash-chained audit log of every autonomous decision (autonomy_audit)
 *  - autonomous exec: wider command list (typecheck/tests/build), secret-free environment, timeout,
 *    memory cap, network declared off (proxy env); OS-level network blocking is NOT enforced here
 *  - immutable paths: never written, not even with approval
 */
import { createHash } from "node:crypto";
import path from "node:path";
import type { Database } from "better-sqlite3";
import { hashToolAction, isSafeLocalCommand } from "../agent/tool-authorization.js";

// ─── quotas ───────────────────────────────────────────────────────────────────────────────────────

export interface AutonomyQuotas {
  maxTasksPerHour: number;
  maxGoalsPerHour: number;
  maxConcurrentWorkers: number;
  maxTurnsPerTask: number;
  maxDelegationDepth: number;
  maxRepeatedToolCalls: number;
}

export const DEFAULT_AUTONOMY_QUOTAS: Readonly<AutonomyQuotas> = Object.freeze({
  maxTasksPerHour: 30,
  maxGoalsPerHour: 5,
  maxConcurrentWorkers: 2,
  maxTurnsPerTask: 10,
  maxDelegationDepth: 2,
  maxRepeatedToolCalls: 3,
});

const QUOTA_ENV: Record<keyof AutonomyQuotas, [string, number, number]> = {
  maxTasksPerHour: ["AUTONOMY_MAX_TASKS_PER_HOUR", 1, 1000],
  maxGoalsPerHour: ["AUTONOMY_MAX_GOALS_PER_HOUR", 1, 100],
  maxConcurrentWorkers: ["AUTONOMY_MAX_WORKERS", 1, 32],
  maxTurnsPerTask: ["AUTONOMY_MAX_TURNS_PER_TASK", 1, 50],
  maxDelegationDepth: ["AUTONOMY_MAX_DELEGATION_DEPTH", 0, 10],
  maxRepeatedToolCalls: ["AUTONOMY_MAX_REPEATED_TOOL_CALLS", 1, 20],
};

/** Conservative defaults; an env value outside its bounds or not an integer is ignored. */
export function getAutonomyQuotas(env: NodeJS.ProcessEnv = process.env): AutonomyQuotas {
  const quotas = { ...DEFAULT_AUTONOMY_QUOTAS };
  for (const [key, [name, min, max]] of Object.entries(QUOTA_ENV) as Array<[keyof AutonomyQuotas, [string, number, number]]>) {
    const raw = env[name]?.trim();
    if (!raw) continue;
    const value = Number(raw);
    if (Number.isInteger(value) && value >= min && value <= max) quotas[key] = value;
  }
  return quotas;
}

// ─── kill switch ──────────────────────────────────────────────────────────────────────────────────

const PAUSE_KEY = "autonomy.pause";
export interface PauseState { global: boolean; goals: string[] }

function ensureKv(db: Database): void {
  db.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')))");
}

export function getPauseState(db: Database, env: NodeJS.ProcessEnv = process.env): PauseState {
  ensureKv(db);
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(PAUSE_KEY) as { value: string } | undefined;
  let stored: Partial<PauseState> = {};
  try { stored = row ? JSON.parse(row.value) : {}; } catch { stored = {}; }
  const envPaused = ["1", "true", "yes"].includes(env.AUTONOMY_PAUSED?.trim().toLowerCase() ?? "");
  return {
    global: envPaused || stored.global === true,
    goals: Array.isArray(stored.goals) ? stored.goals.filter((g): g is string => typeof g === "string") : [],
  };
}

export function isAutonomyPaused(db: Database, goalId?: string | null, env: NodeJS.ProcessEnv = process.env): boolean {
  const state = getPauseState(db, env);
  return state.global || (goalId ? state.goals.includes(goalId) : false);
}

/** Pause/resume globally (goalId omitted) or one goal. Recorded in the audit chain. */
export function setAutonomyPause(db: Database, paused: boolean, opts: { goalId?: string; actor: string }): PauseState {
  ensureKv(db);
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(PAUSE_KEY) as { value: string } | undefined;
  let state: PauseState = { global: false, goals: [] };
  try { if (row) state = { global: false, goals: [], ...JSON.parse(row.value) }; } catch { /* reset */ }
  if (opts.goalId) {
    state.goals = paused ? [...new Set([...state.goals, opts.goalId])] : state.goals.filter((g) => g !== opts.goalId);
  } else {
    state.global = paused;
  }
  db.prepare("INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, datetime('now'))").run(PAUSE_KEY, JSON.stringify(state));
  appendAudit(db, { actor: opts.actor, action: paused ? "pause" : "resume", goalId: opts.goalId ?? null, decision: "operator", outcome: JSON.stringify(state) });
  return state;
}

// ─── hash-chained audit log ───────────────────────────────────────────────────────────────────────

export interface AuditEntry {
  actor: string;
  action: string;
  decision: string;
  taskId?: string | null;
  goalId?: string | null;
  tool?: string | null;
  argsHash?: string | null;
  outcome?: string | null;
}

const GENESIS = "0".repeat(64);

export function ensureAuditSchema(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS autonomy_audit (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      decision TEXT NOT NULL,
      task_id TEXT,
      goal_id TEXT,
      tool TEXT,
      args_hash TEXT,
      outcome TEXT,
      prev_hash TEXT NOT NULL,
      hash TEXT NOT NULL
    );
  `);
}

function auditHash(prev: string, e: { ts: string; actor: string; action: string; decision: string; task_id: string | null; goal_id: string | null; tool: string | null; args_hash: string | null; outcome: string | null }): string {
  return createHash("sha256").update(prev + "\n" + JSON.stringify([e.ts, e.actor, e.action, e.decision, e.task_id, e.goal_id, e.tool, e.args_hash, e.outcome])).digest("hex");
}

export function appendAudit(db: Database, entry: AuditEntry): string {
  ensureAuditSchema(db);
  return db.transaction(() => {
    const last = db.prepare("SELECT hash FROM autonomy_audit ORDER BY seq DESC LIMIT 1").get() as { hash: string } | undefined;
    const prev = last?.hash ?? GENESIS;
    const row = {
      ts: new Date().toISOString(), actor: entry.actor, action: entry.action, decision: entry.decision,
      task_id: entry.taskId ?? null, goal_id: entry.goalId ?? null, tool: entry.tool ?? null,
      args_hash: entry.argsHash ?? null, outcome: entry.outcome ? entry.outcome.slice(0, 1000) : null,
    };
    const hash = auditHash(prev, row);
    db.prepare(`INSERT INTO autonomy_audit (ts, actor, action, decision, task_id, goal_id, tool, args_hash, outcome, prev_hash, hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(row.ts, row.actor, row.action, row.decision, row.task_id, row.goal_id, row.tool, row.args_hash, row.outcome, prev, hash);
    return hash;
  })();
}

/** Recompute the chain; any edited, deleted or reordered row breaks it. */
export function verifyAuditChain(db: Database): { ok: true; entries: number } | { ok: false; brokenAt: number; entries: number } {
  ensureAuditSchema(db);
  const rows = db.prepare("SELECT * FROM autonomy_audit ORDER BY seq ASC").all() as Array<Record<string, any>>;
  let prev = GENESIS;
  for (const row of rows) {
    if (row.prev_hash !== prev || auditHash(prev, row as any) !== row.hash) return { ok: false, brokenAt: row.seq, entries: rows.length };
    prev = row.hash;
  }
  return { ok: true, entries: rows.length };
}

// ─── admission (tasks / goals) ────────────────────────────────────────────────────────────────────

export type Admission = { ok: true } | { ok: false; reason: string; terminal: boolean };

function delegationDepth(db: Database, taskId: string): number {
  let depth = 0;
  let current = db.prepare("SELECT parent_id AS parentId FROM task_graph WHERE id = ?").get(taskId) as { parentId: string | null } | undefined;
  const seen = new Set<string>([taskId]);
  while (current?.parentId && !seen.has(current.parentId) && depth <= 50) {
    seen.add(current.parentId);
    depth += 1;
    current = db.prepare("SELECT parent_id AS parentId FROM task_graph WHERE id = ?").get(current.parentId) as { parentId: string | null } | undefined;
  }
  return depth;
}

export function admitTask(db: Database, task: { id: string; goalId: string }, quotas: AutonomyQuotas, now = Date.now()): Admission {
  if (isAutonomyPaused(db, task.goalId)) return { ok: false, reason: "AUTONOMY_PAUSED", terminal: false };
  const depth = delegationDepth(db, task.id);
  if (depth > quotas.maxDelegationDepth) {
    return { ok: false, reason: `DELEGATION_DEPTH_EXCEEDED: depth ${depth} > ${quotas.maxDelegationDepth}`, terminal: true };
  }
  // Started in the last hour, or assigned in this very tick (started_at is set by the worker later).
  const since = new Date(now - 3_600_000).toISOString();
  const started = db.prepare("SELECT COUNT(*) AS n FROM task_graph WHERE ((started_at IS NOT NULL AND started_at >= ?) OR status IN ('assigned','running')) AND COALESCE(agent_role,'') != 'protected_action'").get(since) as { n: number };
  if (started.n >= quotas.maxTasksPerHour) return { ok: false, reason: "TASKS_PER_HOUR_QUOTA", terminal: false };
  return { ok: true };
}

const GOAL_ADMISSIONS_KEY = "autonomy.goal_admissions";

/** A goal not yet scheduled is admitted only while fewer than maxGoalsPerHour were admitted in the last hour. */
export function admitGoal(db: Database, goalId: string, quotas: AutonomyQuotas, now = Date.now()): boolean {
  ensureKv(db);
  const row = db.prepare("SELECT value FROM kv WHERE key = ?").get(GOAL_ADMISSIONS_KEY) as { value: string } | undefined;
  let admissions: Array<{ goalId: string; at: number }> = [];
  try { admissions = row ? JSON.parse(row.value) : []; } catch { admissions = []; }
  admissions = admissions.filter((a) => a && typeof a.at === "number" && a.at > now - 3_600_000);
  if (admissions.some((a) => a.goalId === goalId)) return true;
  if (admissions.length >= quotas.maxGoalsPerHour) return false;
  admissions.push({ goalId, at: now });
  db.prepare("INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, datetime('now'))").run(GOAL_ADMISSIONS_KEY, JSON.stringify(admissions));
  return true;
}

// ─── repeated-call (loop) detection ───────────────────────────────────────────────────────────────

export class RepeatDetector {
  private readonly counts = new Map<string, number>();
  constructor(private readonly max: number) {}
  /** Returns true when this exact call (tool + args) exceeds the allowed repetitions. */
  record(toolName: string, args: Record<string, unknown>): boolean {
    const key = hashToolAction(toolName, args);
    const n = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, n);
    return n > this.max;
  }
}

// ─── autonomous exec ──────────────────────────────────────────────────────────────────────────────

const SHELL_META = /[\r\n;|&><`$(){}]/;
const AUTONOMOUS_COMMAND = /^(?:pnpm (?:test|run (?:test|build|typecheck|lint))|pnpm exec (?:vitest run|tsc --noEmit)(?: [\w./:=-]+)*|npm (?:test|run (?:test|build|typecheck|lint))|node --check [\w./-]+)$/;

/**
 * Commands a worker may run on its own in autonomous mode: the read-only/typecheck list plus tests,
 * build and lint through the package manager. Never installs, downloads (no npx/dlx/add/install)
 * or chains commands.
 */
export function isAutonomousSafeCommand(command: string): boolean {
  const value = command.trim();
  if (!value || value.length > 500 || SHELL_META.test(value)) return false;
  return isSafeLocalCommand(value) || AUTONOMOUS_COMMAND.test(value);
}

const ENV_ALLOWLIST = new Set([
  "PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "windir", "WINDIR", "ComSpec", "COMSPEC",
  "TEMP", "TMP", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "HOMEDRIVE", "HOMEPATH",
  "NUMBER_OF_PROCESSORS", "OS", "PROCESSOR_ARCHITECTURE", "LANG", "TERM", "PNPM_HOME",
]);
const SECRET_NAME = /(?:token|secret|password|passwd|private|credential|api.?key|access.?key|auth|cookie|session|signature|wallet|mnemonic|seed)/i;

/**
 * Environment for autonomous commands: only an allowlist of OS variables (never anything that looks
 * like a secret), offline package managers, proxies pointed at a closed loopback port so proxy-aware
 * clients cannot reach the network, and a Node memory cap. This DECLARES no network; it does not
 * enforce it at OS level.
 */
export function sanitizedExecEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && ENV_ALLOWLIST.has(key) && !SECRET_NAME.test(key)) env[key] = value;
  }
  const closed = "http://127.0.0.1:9";
  Object.assign(env, {
    CI: "1",
    NO_UPDATE_NOTIFIER: "1",
    npm_config_offline: "true",
    npm_config_audit: "false",
    npm_config_fund: "false",
    HTTP_PROXY: closed, HTTPS_PROXY: closed, ALL_PROXY: closed,
    http_proxy: closed, https_proxy: closed, all_proxy: closed,
    NO_PROXY: "", no_proxy: "",
    NODE_OPTIONS: "--max-old-space-size=2048",
    TERRACKIA_LOCAL_ONLY: "true",
  });
  return env;
}

// ─── immutable paths ──────────────────────────────────────────────────────────────────────────────

const IMMUTABLE_DIRS = ["data", ".git", ".github", ".agenmotor", ".automaton", "src/identity", "src/terrackia-gateway", "src/agent/policy-rules", "apps/qwen-constructor", "apps/terrackia-base44"];
const IMMUTABLE_FILES = new Set([
  "action-policy.ts", "protected-actions.ts", "autonomy-controls.ts", "tool-authorization.ts", "policy-engine.ts",
  "spend-tracker.ts", "lease.ts", "lease-bootstrap.ts", "terry-bridge.ts", "gateway.ts", "worker-connector.ts",
  "local-mode.ts", "injection-defense.ts", "audit-log.ts", "wallet.ts", "wallet.json", "agenmotor.json", "automaton.json",
  "config.json", "config.ts", "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".npmrc", "tsconfig.json",
  "vitest.config.ts", "constitution.md", "soul.md", "state.db",
]);

/**
 * Security/approval code, wallet, .env*, data/ and configuration: never written by an autonomous
 * action, not even with a human approval (class 'prohibida').
 */
export function isImmutablePath(candidate: string, root = process.cwd()): boolean {
  const relative = path.relative(root, path.resolve(root, candidate)).split(path.sep).join("/");
  const lower = relative.toLowerCase();
  const base = lower.split("/").pop() ?? "";
  if (base === ".env" || base.startsWith(".env.")) return true;
  if (IMMUTABLE_FILES.has(base)) return true;
  if (lower.split("/").some((seg) => seg === ".git" || seg === ".agenmotor" || seg === ".automaton")) return true;
  return IMMUTABLE_DIRS.some((dir) => lower === dir || lower.startsWith(dir + "/"));
}
