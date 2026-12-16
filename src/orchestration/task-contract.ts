/**
 * E4.1 — Contract C1+ for tasks submitted to Agenmotor (POST /v1/tasks).
 *
 * One shared schema, used by the HTTP gateway and by TerryBridge, so the same rules apply wherever a
 * task enters the runtime. It is hand-written on purpose: the repo has no validation library as a
 * direct dependency and adding one needs the creator's approval.
 *
 * Every C1+ field is optional. A request with none of them is a legacy task: no contract row is stored
 * and the task behaves exactly as before. A request with at least one of them gets a contract, and the
 * missing fields take conservative defaults:
 *   executionScope   "local_analysis"  (narrowest scope: the worker gets no file or shell tools)
 *   riskClass        3                 (highest: a failed evaluation escalates to the human, no automatic rework)
 *   acceptanceCriteria []              (no criteria: TERRY cannot accept the result, it escalates)
 *   budget           { maxTokens: 50000, maxMinutes: 5 } (5 min = the previous worker timeout)
 *   idempotencyKey   null
 */
import type { Database } from "better-sqlite3";

export const EXECUTION_SCOPES = ["local_analysis", "local_read", "local_write", "external"] as const;
export type ExecutionScope = (typeof EXECUTION_SCOPES)[number];
export type RiskClass = 1 | 2 | 3;

export interface TaskBudget {
  /** Total tokens (prompt + completion, summed over every model call of the task). */
  maxTokens: number;
  /** Wall-clock minutes from the moment the worker starts the task. */
  maxMinutes: number;
}

export interface TaskContract {
  executionScope: ExecutionScope;
  riskClass: RiskClass;
  acceptanceCriteria: string[];
  budget: TaskBudget;
  idempotencyKey: string | null;
}

export interface StoredTaskContract extends TaskContract {
  taskId: string;
  /** Task this one reworks (E4.3), or null. */
  reworkOf: string | null;
  /** 0 for an original task, n for the n-th rework in a chain. */
  reworkDepth: number;
}

export const DEFAULT_TASK_CONTRACT: Readonly<TaskContract> = Object.freeze({
  executionScope: "local_analysis",
  riskClass: 3,
  acceptanceCriteria: [],
  budget: Object.freeze({ maxTokens: 50_000, maxMinutes: 5 }),
  idempotencyKey: null,
}) as Readonly<TaskContract>;

export const CONTRACT_LIMITS = Object.freeze({
  maxCriteria: 10,
  maxCriterionChars: 500,
  maxTokens: 1_000_000,
  maxMinutes: 120,
  idempotencyKeyPattern: /^[A-Za-z0-9._:-]{1,128}$/,
});

const CONTRACT_FIELDS = ["executionScope", "riskClass", "acceptanceCriteria", "budget", "idempotencyKey"] as const;

function invalid(detail: string): Error {
  return new Error(`INVALID_TASK_CONTRACT: ${detail}`);
}

/** True when the request carries at least one C1+ field. */
export function hasContractFields(body: Record<string, unknown>): boolean {
  return CONTRACT_FIELDS.some((field) => body[field] !== undefined);
}

/**
 * Validate the C1+ fields of a task request. Returns null for a legacy request (no C1+ field).
 * Throws `INVALID_TASK_CONTRACT: <detail>` (HTTP 400 in the gateway) on any invalid value.
 */
export function parseTaskContract(body: Record<string, unknown>): TaskContract | null {
  if (!hasContractFields(body)) return null;
  const contract: TaskContract = {
    ...DEFAULT_TASK_CONTRACT,
    budget: { ...DEFAULT_TASK_CONTRACT.budget },
    acceptanceCriteria: [],
  };

  if (body.executionScope !== undefined) {
    if (typeof body.executionScope !== "string" || !(EXECUTION_SCOPES as readonly string[]).includes(body.executionScope)) {
      throw invalid(`executionScope must be one of ${EXECUTION_SCOPES.join(", ")}`);
    }
    contract.executionScope = body.executionScope as ExecutionScope;
  }

  if (body.riskClass !== undefined) {
    if (body.riskClass !== 1 && body.riskClass !== 2 && body.riskClass !== 3) {
      throw invalid("riskClass must be 1, 2 or 3");
    }
    contract.riskClass = body.riskClass;
  }

  if (body.acceptanceCriteria !== undefined) {
    const criteria = body.acceptanceCriteria;
    if (!Array.isArray(criteria) || criteria.length > CONTRACT_LIMITS.maxCriteria) {
      throw invalid(`acceptanceCriteria must be an array of at most ${CONTRACT_LIMITS.maxCriteria} strings`);
    }
    contract.acceptanceCriteria = criteria.map((entry, index) => {
      if (typeof entry !== "string" || !entry.trim() || entry.length > CONTRACT_LIMITS.maxCriterionChars) {
        throw invalid(`acceptanceCriteria[${index}] must be a non-empty string of at most ${CONTRACT_LIMITS.maxCriterionChars} characters`);
      }
      return entry.trim();
    });
  }

  if (body.budget !== undefined) {
    const budget = body.budget;
    if (!budget || typeof budget !== "object" || Array.isArray(budget)) throw invalid("budget must be an object");
    const { maxTokens, maxMinutes } = budget as Record<string, unknown>;
    if (maxTokens !== undefined) {
      if (typeof maxTokens !== "number" || !Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > CONTRACT_LIMITS.maxTokens) {
        throw invalid(`budget.maxTokens must be an integer between 1 and ${CONTRACT_LIMITS.maxTokens}`);
      }
      contract.budget.maxTokens = maxTokens;
    }
    if (maxMinutes !== undefined) {
      if (typeof maxMinutes !== "number" || !Number.isFinite(maxMinutes) || maxMinutes <= 0 || maxMinutes > CONTRACT_LIMITS.maxMinutes) {
        throw invalid(`budget.maxMinutes must be a number greater than 0 and at most ${CONTRACT_LIMITS.maxMinutes}`);
      }
      contract.budget.maxMinutes = maxMinutes;
    }
  }

  if (body.idempotencyKey !== undefined && body.idempotencyKey !== null) {
    if (typeof body.idempotencyKey !== "string" || !CONTRACT_LIMITS.idempotencyKeyPattern.test(body.idempotencyKey)) {
      throw invalid("idempotencyKey must be 1-128 characters of A-Z a-z 0-9 . _ : -");
    }
    contract.idempotencyKey = body.idempotencyKey;
  }

  return contract;
}

/** Idempotent: creates the C1+ contract and C4 evaluation tables if they do not exist yet. */
export function ensureTaskContractTables(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS task_contracts (
      task_id TEXT PRIMARY KEY,
      execution_scope TEXT NOT NULL,
      risk_class INTEGER NOT NULL,
      acceptance_criteria TEXT NOT NULL DEFAULT '[]',
      budget_max_tokens INTEGER NOT NULL,
      budget_max_minutes REAL NOT NULL,
      idempotency_key TEXT UNIQUE,
      rework_of TEXT,
      rework_depth INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS task_evaluations (
      task_id TEXT PRIMARY KEY,
      decision TEXT NOT NULL,
      reason TEXT NOT NULL,
      criteria TEXT NOT NULL DEFAULT '[]',
      evaluator TEXT NOT NULL,
      rework_task_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}

export function insertTaskContract(
  db: Database,
  taskId: string,
  contract: TaskContract,
  rework: { reworkOf: string; reworkDepth: number } | null = null,
): void {
  db.prepare(`
    INSERT INTO task_contracts (task_id, execution_scope, risk_class, acceptance_criteria, budget_max_tokens,
      budget_max_minutes, idempotency_key, rework_of, rework_depth)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    taskId,
    contract.executionScope,
    contract.riskClass,
    JSON.stringify(contract.acceptanceCriteria),
    contract.budget.maxTokens,
    contract.budget.maxMinutes,
    contract.idempotencyKey,
    rework?.reworkOf ?? null,
    rework?.reworkDepth ?? 0,
  );
}

interface ContractRow {
  task_id: string;
  execution_scope: string;
  risk_class: number;
  acceptance_criteria: string;
  budget_max_tokens: number;
  budget_max_minutes: number;
  idempotency_key: string | null;
  rework_of: string | null;
  rework_depth: number;
}

function hasTable(db: Database, name: string): boolean {
  if (typeof (db as any)?.prepare !== "function") return false;
  try {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
  } catch {
    return false;
  }
}

function rowToContract(row: ContractRow): StoredTaskContract {
  let criteria: unknown = [];
  try { criteria = JSON.parse(row.acceptance_criteria); } catch { criteria = []; }
  return {
    taskId: row.task_id,
    executionScope: (EXECUTION_SCOPES as readonly string[]).includes(row.execution_scope)
      ? row.execution_scope as ExecutionScope : DEFAULT_TASK_CONTRACT.executionScope,
    riskClass: (row.risk_class === 1 || row.risk_class === 2 ? row.risk_class : 3) as RiskClass,
    acceptanceCriteria: Array.isArray(criteria) ? criteria.filter((c): c is string => typeof c === "string") : [],
    budget: { maxTokens: row.budget_max_tokens, maxMinutes: row.budget_max_minutes },
    idempotencyKey: row.idempotency_key,
    reworkOf: row.rework_of,
    reworkDepth: row.rework_depth,
  };
}

/** The task's contract, or null for a legacy task (or a database without the table). */
export function getTaskContract(db: Database, taskId: string): StoredTaskContract | null {
  if (!hasTable(db, "task_contracts")) return null;
  const row = db.prepare("SELECT * FROM task_contracts WHERE task_id = ?").get(taskId) as ContractRow | undefined;
  return row ? rowToContract(row) : null;
}

/** Task already registered with this idempotency key, with its current status. */
export function findTaskByIdempotencyKey(db: Database, key: string): { taskId: string; status: string } | null {
  if (!hasTable(db, "task_contracts")) return null;
  const row = db.prepare(`
    SELECT c.task_id AS taskId, COALESCE(t.status, 'unknown') AS status
    FROM task_contracts c LEFT JOIN task_graph t ON t.id = c.task_id
    WHERE c.idempotency_key = ?
  `).get(key) as { taskId: string; status: string } | undefined;
  return row ?? null;
}

/** Public view of a contract for the API. */
export function contractView(contract: StoredTaskContract | null): Record<string, unknown> | null {
  if (!contract) return null;
  return {
    executionScope: contract.executionScope,
    riskClass: contract.riskClass,
    acceptanceCriteria: contract.acceptanceCriteria,
    budget: contract.budget,
    idempotencyKey: contract.idempotencyKey,
    reworkOf: contract.reworkOf,
    reworkDepth: contract.reworkDepth,
  };
}
