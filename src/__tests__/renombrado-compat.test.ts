/**
 * MAESTRO-paralelo sección 15, PR B: el nombre nuevo va primero y el viejo sigue funcionando.
 * - Variables: TERRY_* primero; JARVIS_* se acepta con aviso; si están las dos, gana la nueva y se avisa.
 * - Carpeta de datos: ~/.agenmotor primero; si no existe, la vieja ~/.automaton.
 * - Configuración: agenmotor.json primero; si no existe, el viejo automaton.json, sin reescribirlo.
 * - migrate-home --dry-run solo lista qué copiaría: no escribe nada.
 * Todas las pruebas usan un HOME temporal: nunca la carpeta real de la responsable.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  expandHomePath,
  planHomeMigration,
  resolveAgenmotorHome,
  resolveConfigFile,
} from "../runtime/home-dir.js";
import {
  deprecatedNamesUsed,
  getEnvWithLegacy,
  getTerrySecureToken,
  resetDeprecationWarningsForTests,
} from "../runtime/legacy-names.js";
import { isProtectedFile } from "../agent/policy-rules/protected-files.js";

const dirs: string[] = [];

function tempHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "renombrado-compat-"));
  dirs.push(home);
  return home;
}

/** Lista recursiva de archivos y carpetas, con su contenido, para comprobar que nada cambió. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string): void => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const relPath = path.join(rel, entry.name);
      if (entry.isDirectory()) { out[relPath + "/"] = ""; walk(relPath); }
      else out[relPath] = fs.readFileSync(path.join(root, relPath), "utf-8");
    }
  };
  walk("");
  return out;
}

beforeEach(() => resetDeprecationWarningsForTests());

afterEach(() => {
  resetDeprecationWarningsForTests();
  vi.unstubAllEnvs();
  vi.resetModules();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("variables de entorno: nueva primero, vieja como alias", () => {
  it("la variable vieja sola funciona y deja un aviso de obsoleta", () => {
    expect(getTerrySecureToken({ JARVIS_SECURE_TOKEN: "vieja" })).toBe("vieja");
    expect(deprecatedNamesUsed()).toEqual(["JARVIS_SECURE_TOKEN"]);
  });

  it("la variable nueva sola funciona sin avisos", () => {
    expect(getTerrySecureToken({ TERRY_SECURE_TOKEN: "nueva" })).toBe("nueva");
    expect(deprecatedNamesUsed()).toEqual([]);
  });

  it("si están las dos, gana la nueva y se avisa una sola vez", () => {
    const env = { TERRY_SECURE_TOKEN: "nueva", JARVIS_SECURE_TOKEN: "vieja" };
    expect(getTerrySecureToken(env)).toBe("nueva");
    expect(getTerrySecureToken(env)).toBe("nueva");
    expect(deprecatedNamesUsed()).toEqual(["JARVIS_SECURE_TOKEN+TERRY_SECURE_TOKEN"]);
  });

  it("getEnvWithLegacy sirve para cualquier par de nombres", () => {
    expect(getEnvWithLegacy("AGENMOTOR_X", "AUTOMATON_X", { AUTOMATON_X: "v" })).toBe("v");
    expect(getEnvWithLegacy("AGENMOTOR_X", "AUTOMATON_X", {})).toBeUndefined();
  });
});

describe("carpeta de datos: ~/.agenmotor primero, ~/.automaton como respaldo", () => {
  it("instalación nueva (ninguna existe): ~/.agenmotor", () => {
    const home = tempHome();
    expect(resolveAgenmotorHome(home)).toBe(path.join(home, ".agenmotor"));
  });

  it("solo existe la vieja: se lee ~/.automaton", () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, ".automaton"));
    expect(resolveAgenmotorHome(home)).toBe(path.join(home, ".automaton"));
    expect(expandHomePath("~/.agenmotor/state.db", home)).toBe(path.join(home, ".automaton", "state.db"));
  });

  it("existen las dos: se prefiere ~/.agenmotor, también para rutas viejas de una config", () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, ".automaton"));
    fs.mkdirSync(path.join(home, ".agenmotor"));
    expect(resolveAgenmotorHome(home)).toBe(path.join(home, ".agenmotor"));
    expect(expandHomePath("~/.automaton/state.db", home)).toBe(path.join(home, ".agenmotor", "state.db"));
  });

  it("otras rutas con ~ van al HOME y las absolutas no cambian", () => {
    const home = tempHome();
    expect(expandHomePath("~/otra/cosa", home)).toBe(path.join(home, "otra", "cosa"));
    expect(expandHomePath("~", home)).toBe(home);
    expect(expandHomePath("~/.automatonX/a", home)).toBe(path.join(home, ".automatonX", "a"));
    expect(expandHomePath("/abs/ruta", home)).toBe("/abs/ruta");
  });
});

describe("configuración: agenmotor.json primero, automaton.json como respaldo", () => {
  async function loadConfigModule(home: string) {
    vi.stubEnv("HOME", home);
    vi.resetModules();
    return import("../config.js");
  }

  it("un automaton.json viejo en ~/.automaton se carga y no se reescribe", async () => {
    const home = tempHome();
    const dir = path.join(home, ".automaton");
    fs.mkdirSync(dir);
    const file = path.join(dir, "automaton.json");
    const text = JSON.stringify({ name: "perfil-viejo", dbPath: "~/.automaton/state.db" }, null, 2);
    fs.writeFileSync(file, text);
    const before = snapshot(home);
    const { loadConfig, getConfigPath, resolvePath } = await loadConfigModule(home);
    expect(getConfigPath()).toBe(file);
    const config = loadConfig();
    expect(config?.name).toBe("perfil-viejo");
    expect(resolvePath(config!.dbPath)).toBe(path.resolve(path.join(dir, "state.db")));
    expect(snapshot(home)).toEqual(before);
  });

  it("si están los dos archivos, se usa agenmotor.json", async () => {
    const home = tempHome();
    const dir = path.join(home, ".agenmotor");
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "automaton.json"), JSON.stringify({ name: "viejo" }));
    fs.writeFileSync(path.join(dir, "agenmotor.json"), JSON.stringify({ name: "nuevo" }));
    expect(resolveConfigFile(dir)).toBe(path.join(dir, "agenmotor.json"));
    const { loadConfig } = await loadConfigModule(home);
    expect(loadConfig()?.name).toBe("nuevo");
  });

  it("instalación nueva: la config va a ~/.agenmotor/agenmotor.json", async () => {
    const home = tempHome();
    const { getConfigPath } = await loadConfigModule(home);
    expect(getConfigPath()).toBe(path.join(home, ".agenmotor", "agenmotor.json"));
    expect(fs.existsSync(path.join(home, ".agenmotor"))).toBe(false);
  });
});

describe("migrate-home --dry-run: solo lista, no escribe", () => {
  it("lista lo que copiaría (automaton.json pasa a agenmotor.json) y no toca nada", () => {
    const home = tempHome();
    const src = path.join(home, ".automaton");
    fs.mkdirSync(path.join(src, "skills", "demo"), { recursive: true });
    fs.writeFileSync(path.join(src, "automaton.json"), "{}");
    fs.writeFileSync(path.join(src, "state.db"), "db");
    fs.writeFileSync(path.join(src, "skills", "demo", "SKILL.md"), "# demo");
    const before = snapshot(home);
    const plan = planHomeMigration(home);
    expect(plan.source).toBe(src);
    expect(plan.target).toBe(path.join(home, ".agenmotor"));
    expect(plan.copy).toEqual(["automaton.json", path.join("skills", "demo", "SKILL.md"), "state.db"].sort());
    expect(plan.skip).toEqual([]);
    expect(snapshot(home)).toEqual(before);
    expect(fs.existsSync(path.join(home, ".agenmotor"))).toBe(false);
  });

  it("marca como omitido lo que ya existe en ~/.agenmotor", () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, ".automaton"));
    fs.mkdirSync(path.join(home, ".agenmotor"));
    fs.writeFileSync(path.join(home, ".automaton", "automaton.json"), "{}");
    fs.writeFileSync(path.join(home, ".automaton", "state.db"), "db");
    fs.writeFileSync(path.join(home, ".agenmotor", "agenmotor.json"), "{}");
    const plan = planHomeMigration(home);
    expect(plan.copy).toEqual(["state.db"]);
    expect(plan.skip).toEqual(["automaton.json"]);
  });

  it("sin ~/.automaton no hay nada que migrar", () => {
    const home = tempHome();
    const plan = planHomeMigration(home);
    expect(plan.copy).toEqual([]);
    expect(plan.note).toMatch(/nothing to migrate/);
  });

  it("el comando del runtime exige --dry-run y no escribe en el HOME", () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, ".automaton"));
    fs.writeFileSync(path.join(home, ".automaton", "automaton.json"), "{}");
    const before = snapshot(home);
    const root = path.resolve(__dirname, "..", "..");
    const tsx = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    const run = (args: string[]) =>
      spawnSync(process.execPath, [tsx, path.join(root, "src", "index.ts"), ...args], { env, encoding: "utf-8", timeout: 60_000 });

    const sinDryRun = run(["--migrate-home"]);
    expect(sinDryRun.status).toBe(1);

    const dryRun = run(["--migrate-home", "--dry-run"]);
    expect(dryRun.status, dryRun.stderr).toBe(0);
    expect(dryRun.stdout + dryRun.stderr).toContain("automaton.json");
    expect(snapshot(home)).toEqual(before);
  }, 120_000);
});

describe("listas de protección: el archivo nuevo se agrega sin quitar el viejo", () => {
  it("agenmotor.json y automaton.json están protegidos", () => {
    expect(isProtectedFile("/home/x/.agenmotor/agenmotor.json")).toBe(true);
    expect(isProtectedFile("/home/x/.automaton/automaton.json")).toBe(true);
  });
});
