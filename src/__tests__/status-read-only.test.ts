/**
 * `agenmotor --status --read-only` (orden de la responsable, 18/12/2026): no abre la base en escritura,
 * no crea archivos (ni -wal ni -shm) y no migra nada. Todo con un HOME temporal.
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { createDatabase } from "../state/database.js";
import { readStatusReadOnly } from "../state/read-only-status.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "status-ro-"));
  dirs.push(home);
  return home;
}

/** Every file and directory under root, with its bytes (base64) and mtime: any write shows up. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string): void => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const relPath = path.join(rel, entry.name);
      const full = path.join(root, relPath);
      if (entry.isDirectory()) { out[relPath + "/"] = ""; walk(relPath); continue; }
      out[relPath] = `${fs.statSync(full).mtimeMs}:${fs.readFileSync(full).toString("base64")}`;
    }
  };
  walk("");
  return out;
}

/** A legacy profile like the real one: ~/.automaton with a WAL-mode state.db and a full automaton.json. */
function legacyProfile(home: string): string {
  const dir = path.join(home, ".automaton");
  fs.mkdirSync(dir);
  const dbPath = path.join(dir, "state.db");
  const db = createDatabase(dbPath);
  db.setAgentState("sleeping");
  const insertTurn = db.raw.prepare("INSERT INTO turns (id, timestamp, state, thinking) VALUES (?, ?, 'running', 'x')");
  insertTurn.run("t1", "2026-11-15T00:00:00Z");
  insertTurn.run("t2", "2026-11-15T00:01:00Z");
  db.close();
  for (const extra of ["-wal", "-shm"]) fs.rmSync(dbPath + extra, { force: true });
  fs.writeFileSync(path.join(dir, "automaton.json"), JSON.stringify({
    name: "perfil-viejo", walletAddress: "0x0000000000000000000000000000000000000001",
    creatorAddress: "0x0000000000000000000000000000000000000002", inferenceModel: "qwen-local",
    dbPath: "~/.automaton/state.db", version: "0.2.1",
  }, null, 2));
  return dbPath;
}

describe("readStatusReadOnly", () => {
  it("lee la base WAL sin crear -wal ni -shm y sin cambiar ningún byte", () => {
    const home = tempHome();
    const dbPath = legacyProfile(home);
    const probe = new Database(dbPath, { readonly: true });
    expect(probe.pragma("journal_mode", { simple: true })).toBe("wal");
    probe.close();
    // That read-only connection above is the reason for this module: it created -wal/-shm. Clean up first.
    for (const extra of ["-wal", "-shm"]) fs.rmSync(dbPath + extra, { force: true });
    const before = snapshot(home);

    const status = readStatusReadOnly(dbPath);
    expect(status.dbExists).toBe(true);
    expect(status.agentState).toBe("sleeping");
    expect(status.turns).toBe(2);
    expect(status.childrenTotal).toBe(0);
    expect(status.missingTables).toEqual([]);
    expect(status.walPending).toBe(false);
    expect(snapshot(home)).toEqual(before);
    expect(fs.existsSync(dbPath + "-wal")).toBe(false);
    expect(fs.existsSync(dbPath + "-shm")).toBe(false);
  });

  it("si la base no existe, no la crea", () => {
    const home = tempHome();
    const dbPath = path.join(home, ".automaton", "state.db");
    const status = readStatusReadOnly(dbPath);
    expect(status.dbExists).toBe(false);
    expect(fs.existsSync(path.join(home, ".automaton"))).toBe(false);
  });

  it("una base con esquema viejo no se migra: informa las tablas que faltan", () => {
    const home = tempHome();
    const dbPath = path.join(home, "vieja.db");
    const old = new Database(dbPath);
    old.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE turns (id TEXT PRIMARY KEY);");
    old.close();
    const before = snapshot(home);
    const status = readStatusReadOnly(dbPath);
    expect(status.turns).toBe(0);
    expect(status.missingTables).toEqual(expect.arrayContaining(["installed_tools", "skills", "children", "registry"]));
    expect(snapshot(home)).toEqual(before);
  });
});

describe("agenmotor --status --read-only (proceso real, HOME temporal)", () => {
  it("muestra el estado del perfil viejo y no escribe nada en el HOME", () => {
    const home = tempHome();
    legacyProfile(home);
    // The real case: leftovers in ~/.agenmotor (2-field config, no state.db) must not win.
    fs.mkdirSync(path.join(home, ".agenmotor"));
    fs.writeFileSync(path.join(home, ".agenmotor", "agenmotor.json"), JSON.stringify({ initialized: true, localMode: true }));
    const before = snapshot(home);

    const root = path.resolve(__dirname, "..", "..");
    const tsx = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
    const r = spawnSync(process.execPath, [tsx, path.join(root, "src", "index.ts"), "--status", "--read-only"], {
      env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: "utf-8", timeout: 60_000,
    });
    const out = r.stdout + r.stderr;
    expect(r.status, out).toBe(0);
    expect(out).toContain("READ-ONLY");
    // The logger writes JSON lines, so the path appears JSON-escaped.
    expect(out).toContain(`Data dir:   ${JSON.stringify(path.join(home, ".automaton")).slice(1, -1)}`);
    expect(out).toMatch(/Turns:\s+2/);
    expect(out).toMatch(/State:\s+sleeping/);
    expect(snapshot(home)).toEqual(before);
  }, 120_000);
});
