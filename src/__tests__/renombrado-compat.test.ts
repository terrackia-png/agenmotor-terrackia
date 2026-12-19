/**
 * MAESTRO-paralelo sección 15, PR B: el nombre nuevo va primero y el viejo sigue funcionando.
 * - Variables: TERRY_* primero; JARVIS_* se acepta con aviso; si están las dos, gana la nueva y se avisa.
 * - Carpeta de datos: primero la que tiene state.db; si ninguna, ~/.agenmotor solo si tiene config; si no, la vieja ~/.automaton.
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

  it("las dos con datos: se prefiere ~/.agenmotor, también para rutas viejas de una config", () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, ".automaton"));
    fs.mkdirSync(path.join(home, ".agenmotor"));
    fs.writeFileSync(path.join(home, ".automaton", "state.db"), "db-vieja");
    fs.writeFileSync(path.join(home, ".agenmotor", "state.db"), "db-nueva");
    expect(resolveAgenmotorHome(home)).toBe(path.join(home, ".agenmotor"));
    expect(expandHomePath("~/.automaton/state.db", home)).toBe(path.join(home, ".agenmotor", "state.db"));
  });

  it("ninguna con state.db: ~/.agenmotor con config le gana a ~/.automaton con config (regla anterior)", () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, ".automaton"));
    fs.mkdirSync(path.join(home, ".agenmotor"));
    fs.writeFileSync(path.join(home, ".automaton", "automaton.json"), "{}");
    fs.writeFileSync(path.join(home, ".agenmotor", "agenmotor.json"), "{}");
    expect(resolveAgenmotorHome(home)).toBe(path.join(home, ".agenmotor"));
  });

  it("~/.agenmotor vacía con ~/.automaton con datos usa la vieja y no genera billetera nueva", async () => {
    const home = tempHome();
    const vieja = path.join(home, ".automaton");
    const nueva = path.join(home, ".agenmotor");
    fs.mkdirSync(vieja);
    fs.mkdirSync(nueva);
    fs.writeFileSync(path.join(vieja, "state.db"), "db-vieja");
    fs.writeFileSync(path.join(vieja, "automaton.json"), JSON.stringify({ name: "perfil-viejo" }));
    const { generatePrivateKey, privateKeyToAccount } = await import("viem/accounts");
    const privateKey = generatePrivateKey();
    const walletText = JSON.stringify({ privateKey, createdAt: "2026-01-01T00:00:00.000Z" }, null, 2);
    fs.writeFileSync(path.join(vieja, "wallet.json"), walletText);
    const before = snapshot(home);

    expect(resolveAgenmotorHome(home)).toBe(vieja);
    vi.stubEnv("HOME", home);
    vi.resetModules();
    const { getWallet, getWalletPath, getAgenmotorDir } = await import("../identity/wallet.js");
    expect(getAgenmotorDir()).toBe(vieja);
    expect(getWalletPath()).toBe(path.join(vieja, "wallet.json"));
    const { account, isNew } = await getWallet();
    expect(isNew).toBe(false);
    expect(account.address).toBe(privateKeyToAccount(privateKey).address);
    expect(fs.readdirSync(nueva)).toEqual([]);
    expect(snapshot(home)).toEqual(before);
  });

  it("caso real: ~/.agenmotor con agenmotor.json de 2 campos y sin state.db, ~/.automaton con state.db y automaton.json completo => ~/.automaton", async () => {
    const home = tempHome();
    const vieja = path.join(home, ".automaton");
    const nueva = path.join(home, ".agenmotor");
    fs.mkdirSync(vieja);
    fs.mkdirSync(nueva);
    // ~/.automaton: the profile in use.
    fs.writeFileSync(path.join(vieja, "state.db"), "db-en-uso");
    fs.writeFileSync(path.join(vieja, "automaton.json"), JSON.stringify({
      name: "perfil-en-uso", genesisPrompt: "x", creatorAddress: "0x0", inferenceModel: "qwen-local",
      dbPath: "~/.automaton/state.db", walletAddress: "0x0", version: "0.2.1",
    }, null, 2));
    fs.writeFileSync(path.join(vieja, "wallet.json"), "{}");
    fs.writeFileSync(path.join(vieja, "terry-secure-token"), "token-viejo");
    // ~/.agenmotor: leftovers of an earlier migration (2-field config, no state.db).
    fs.writeFileSync(path.join(nueva, "agenmotor.json"), JSON.stringify({ initialized: true, localMode: true }));
    fs.writeFileSync(path.join(nueva, "config.json"), "{}");
    fs.writeFileSync(path.join(nueva, "wallet.json"), "{}");
    fs.writeFileSync(path.join(nueva, "terry-secure-token"), "token-distinto");
    const before = snapshot(home);

    expect(resolveAgenmotorHome(home)).toBe(vieja);
    expect(expandHomePath("~/.agenmotor/state.db", home)).toBe(path.join(vieja, "state.db"));
    vi.stubEnv("HOME", home);
    vi.resetModules();
    const { getConfigPath, loadConfig, resolvePath } = await import("../config.js");
    expect(getConfigPath()).toBe(path.join(vieja, "automaton.json"));
    const config = loadConfig();
    expect(config?.name).toBe("perfil-en-uso");
    expect(resolvePath(config!.dbPath)).toBe(path.resolve(path.join(vieja, "state.db")));
    expect(snapshot(home)).toEqual(before);
  });

  it("las dos con state.db: se prefiere ~/.agenmotor", () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, ".automaton"));
    fs.mkdirSync(path.join(home, ".agenmotor"));
    fs.writeFileSync(path.join(home, ".automaton", "state.db"), "a");
    fs.writeFileSync(path.join(home, ".agenmotor", "state.db"), "b");
    expect(resolveAgenmotorHome(home)).toBe(path.join(home, ".agenmotor"));
  });

  it("solo ~/.agenmotor con state.db le gana a una ~/.automaton con config", () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, ".automaton"));
    fs.mkdirSync(path.join(home, ".agenmotor"));
    fs.writeFileSync(path.join(home, ".automaton", "automaton.json"), "{}");
    fs.writeFileSync(path.join(home, ".agenmotor", "state.db"), "b");
    expect(resolveAgenmotorHome(home)).toBe(path.join(home, ".agenmotor"));
  });

  it("ninguna con datos: se queda donde ya está la billetera", () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, ".automaton"));
    fs.mkdirSync(path.join(home, ".agenmotor"));
    fs.writeFileSync(path.join(home, ".automaton", "wallet.json"), "{}");
    expect(resolveAgenmotorHome(home)).toBe(path.join(home, ".automaton"));
    fs.writeFileSync(path.join(home, ".agenmotor", "wallet.json"), "{}");
    expect(resolveAgenmotorHome(home)).toBe(path.join(home, ".agenmotor"));
  });

  it("solo existe ~/.agenmotor vacía: se usa la nueva", () => {
    const home = tempHome();
    fs.mkdirSync(path.join(home, ".agenmotor"));
    expect(resolveAgenmotorHome(home)).toBe(path.join(home, ".agenmotor"));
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
