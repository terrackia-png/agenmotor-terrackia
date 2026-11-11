import Database from "better-sqlite3";
import { resolve } from "node:path";
import { initializeMarketResearch } from "../src/commercial/market-research.js";

const suppliedPath = process.argv[2] || process.env.TERRACKIA_DB_PATH || process.env.AGENMOTOR_DB_PATH;
if (!suppliedPath) throw new Error("Pass the existing Agenmotor SQLite path or set TERRACKIA_DB_PATH. No new database is created implicitly.");
const dbPath = resolve(suppliedPath);
const db = new Database(dbPath);
try {
  db.pragma("journal_mode = WAL");
  initializeMarketResearch(db);
  const counts = {
    sources: (db.prepare("SELECT COUNT(*) AS n FROM terrackia_market_sources").get() as { n: number }).n,
    candidates: (db.prepare("SELECT COUNT(*) AS n FROM terrackia_market_candidates").get() as { n: number }).n,
    locales: (db.prepare("SELECT COUNT(*) AS n FROM terrackia_locales").get() as { n: number }).n
  };
  process.stdout.write(JSON.stringify({ ok: true, dbPath, counts }, null, 2) + "\n");
} finally { db.close(); }
