/**
 * E7, decisión D5: las configs viejas con campos de Conway (conwayApiUrl, conwayApiKey, socialRelayUrl)
 * se aceptan y se ignoran. El loader no falla y no reescribe el archivo de la usuaria.
 * Usa un HOME temporal: nunca toca ~/.automaton.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dirs: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

async function loadWithConfig(config: Record<string, unknown>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "e7-config-compat-"));
  dirs.push(home);
  const automatonDir = path.join(home, ".automaton");
  fs.mkdirSync(automatonDir);
  const file = path.join(automatonDir, "automaton.json");
  const text = JSON.stringify(config, null, 2);
  fs.writeFileSync(file, text);
  vi.stubEnv("HOME", home);
  vi.resetModules();
  const { loadConfig, getConfigPath } = await import("../config.js");
  return { loadConfig, getConfigPath, file, text };
}

describe("E7 D5: configs viejas con campos de Conway", () => {
  it("se cargan sin fallar y no se reescriben", async () => {
    const { loadConfig, getConfigPath, file, text } = await loadWithConfig({
      name: "perfil-viejo",
      conwayApiUrl: "https://api.conway.tech",
      conwayApiKey: "clave-de-prueba-no-real",
      socialRelayUrl: "https://social.conway.tech",
    });
    expect(getConfigPath()).toBe(file);
    const config = loadConfig();
    expect(config).not.toBeNull();
    expect(config!.name).toBe("perfil-viejo");
    expect(fs.readFileSync(file, "utf-8")).toBe(text);
  });

  it("una config sin campos de Conway también carga", async () => {
    const { loadConfig } = await loadWithConfig({ name: "perfil-nuevo" });
    expect(loadConfig()?.name).toBe("perfil-nuevo");
  });

  it("no queda ningún cliente de Conway que use esos campos", async () => {
    const root = path.resolve(__dirname, "..");
    expect(fs.existsSync(path.join(root, "conway"))).toBe(false);
    expect(fs.existsSync(path.join(root, "social"))).toBe(false);
  });
});
