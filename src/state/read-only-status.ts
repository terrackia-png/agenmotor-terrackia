/**
 * Read-only status (`agenmotor --status --read-only`).
 *
 * The normal --status opens the database through createDatabase(), which switches it to WAL, creates
 * missing tables and runs migrations. This mode never does that: it reads state.db into memory and
 * queries that in-memory copy, opened read-only. Nothing is written, created or migrated on disk: no
 * -wal or -shm files either (a read-only SQLite connection on a WAL database would create them).
 * If a -wal file already exists, changes not yet checkpointed into state.db are not shown, and the
 * report says so.
 */
import Database from "better-sqlite3";
import fs from "node:fs";

export interface ReadOnlyStatus {
  dbPath: string;
  dbExists: boolean;
  /** A non-empty -wal file exists: the snapshot may miss changes that are not checkpointed yet. */
  walPending: boolean;
  agentState?: string;
  turns?: number;
  toolsEnabled?: number;
  skillsEnabled?: number;
  heartbeatsActive?: number;
  childrenAlive?: number;
  childrenTotal?: number;
  registered?: boolean;
  /** Tables the status looks for that this database does not have (older schema). */
  missingTables: string[];
}

/** Opens an in-memory, read-only copy of a SQLite file. Never touches the file beyond reading it. */
export function openInMemoryReadOnly(dbPath: string): Database.Database {
  const bytes = Buffer.from(fs.readFileSync(dbPath));
  // A WAL-mode header (bytes 18 and 19 = 2) cannot be opened from memory: mark the in-memory copy as
  // rollback-journal. Only the copy in memory changes; the file on disk is not modified.
  if (bytes.length >= 20 && bytes[18] === 2 && bytes[19] === 2) {
    bytes[18] = 1;
    bytes[19] = 1;
  }
  return new Database(bytes, { readonly: true });
}

export function readStatusReadOnly(dbPath: string): ReadOnlyStatus {
  const status: ReadOnlyStatus = { dbPath, dbExists: fs.existsSync(dbPath), walPending: false, missingTables: [] };
  if (!status.dbExists) return status;
  const wal = `${dbPath}-wal`;
  status.walPending = fs.existsSync(wal) && fs.statSync(wal).size > 0;

  const db = openInMemoryReadOnly(dbPath);
  try {
    const tables = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name),
    );
    const has = (table: string): boolean => {
      if (tables.has(table)) return true;
      status.missingTables.push(table);
      return false;
    };
    const count = (sql: string): number => (db.prepare(sql).get() as { c: number }).c;

    if (has("kv")) {
      const row = db.prepare("SELECT value FROM kv WHERE key = 'agent_state'").get() as { value: string } | undefined;
      status.agentState = row?.value ?? "setup";
    }
    if (has("turns")) status.turns = count("SELECT COUNT(*) AS c FROM turns");
    if (has("installed_tools")) status.toolsEnabled = count("SELECT COUNT(*) AS c FROM installed_tools WHERE enabled = 1");
    if (has("skills")) status.skillsEnabled = count("SELECT COUNT(*) AS c FROM skills WHERE enabled = 1");
    if (has("heartbeat_entries")) status.heartbeatsActive = count("SELECT COUNT(*) AS c FROM heartbeat_entries WHERE enabled = 1");
    if (has("children")) {
      status.childrenTotal = count("SELECT COUNT(*) AS c FROM children");
      status.childrenAlive = count("SELECT COUNT(*) AS c FROM children WHERE status != 'dead'");
    }
    if (has("registry")) status.registered = count("SELECT COUNT(*) AS c FROM registry") > 0;
  } finally {
    db.close();
  }
  return status;
}
