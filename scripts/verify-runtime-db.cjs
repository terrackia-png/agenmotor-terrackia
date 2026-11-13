"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");

function resolveDatabasePath(homeDir, configuredPath) {
  const value = String(configuredPath || "~/.agenmotor/state.db");
  if (value === "~/.agenmotor") return homeDir;
  if (value.startsWith("~/.agenmotor/") || value.startsWith("~/.agenmotor\\")) {
    let suffix = value.slice("~/.agenmotor".length);
    while (suffix.startsWith("/") || suffix.startsWith("\\")) suffix = suffix.slice(1);
    return suffix ? path.join(homeDir, suffix) : homeDir;
  }
  if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
  return path.isAbsolute(value) ? value : path.resolve(process.cwd(), value);
}

function main() {
  const homeDir = process.env.AGENMOTOR_HOME || path.join(
    process.env.HOME || os.homedir(),
    ".agenmotor",
  );
  const configPath = path.join(homeDir, "agenmotor.json");
  if (!fs.existsSync(configPath)) {
    throw new Error("No se encontró ~/.agenmotor/agenmotor.json.");
  }

  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const dbPath = resolveDatabasePath(homeDir, config.dbPath);
  if (!fs.existsSync(dbPath)) {
    throw new Error("La base configurada todavía no existe: " + dbPath);
  }

  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const integrity = db.pragma("integrity_check")[0]?.integrity_check;
    if (integrity !== "ok") {
      throw new Error("SQLite integrity_check falló: " + String(integrity));
    }

    const tables = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
        .map((row) => row.name),
    );
    const required = ["schema_version", "identity", "turns", "goals", "task_graph", "wake_events"];
    const missing = required.filter((name) => !tables.has(name));
    if (missing.length) {
      throw new Error("Faltan tablas requeridas: " + missing.join(", "));
    }

    const version = db.prepare("SELECT MAX(version) AS version FROM schema_version").get()?.version || 0;
    if (version < 11) {
      throw new Error("Migraciones incompletas: schema_version=" + version + ", se requiere >= 11.");
    }

    console.log("SQLITE OK - base persistente verificada.");
    console.log("Esquema:", version);
    console.log("Tablas:", tables.size);
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  console.error("SQLITE VERIFICATION FAILED:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
