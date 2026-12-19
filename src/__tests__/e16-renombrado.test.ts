/**
 * E-16 (MAESTRO-paralelo sección 15): "automaton" y "jarvis" no aparecen en el repo fuera de la lista de
 * excepciones explícita de docs/renombrado-excepciones.json, donde cada excepción lleva su motivo.
 * Recorre los archivos versionados (git ls-files) y revisa línea por línea, sin distinguir mayúsculas.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

interface Excepcion {
  archivo: string;
  patron: string;
  categoria: string;
  motivo: string;
  hasta?: string;
}

const ROOT = path.resolve(__dirname, "..", "..");
const LISTA = "docs/renombrado-excepciones.json";
const VIEJO = /automaton|jarvis/i;

function cargarExcepciones(): Excepcion[] {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, LISTA), "utf-8")) as { excepciones: Excepcion[] };
  return data.excepciones;
}

function archivosVersionados(): string[] {
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
  return out.split("\0").filter(Boolean);
}

function aplica(e: Excepcion, archivo: string): boolean {
  if (e.archivo === "*") return true;
  if (e.archivo.endsWith("/")) return archivo.startsWith(e.archivo);
  return archivo === e.archivo;
}

describe("E-16: renombrado automaton → agenmotor y jarvis → terry", () => {
  const excepciones = cargarExcepciones();

  it("cada excepción tiene archivo, patrón válido, categoría y motivo", () => {
    expect(excepciones.length).toBeGreaterThan(0);
    for (const e of excepciones) {
      expect(e.archivo, JSON.stringify(e)).toBeTruthy();
      expect(e.motivo?.trim().length, JSON.stringify(e)).toBeGreaterThan(10);
      expect(e.categoria, JSON.stringify(e)).toBeTruthy();
      expect(() => new RegExp(e.patron, "i"), e.patron).not.toThrow();
    }
  });

  it("ninguna línea nombra automaton o jarvis fuera de la lista de excepciones, y no sobran excepciones", () => {
    const regex = excepciones.map((e) => new RegExp(e.patron, "i"));
    const usadas = new Set<number>();
    const fuera: string[] = [];
    for (const archivo of archivosVersionados()) {
      const ruta = path.join(ROOT, archivo);
      if (!fs.existsSync(ruta) || fs.statSync(ruta).isDirectory()) continue;
      const buf = fs.readFileSync(ruta);
      if (buf.includes(0)) continue; // binario
      if (VIEJO.test(archivo)) fuera.push(`${archivo}: el nombre del archivo`);
      const lineas = buf.toString("utf-8").split(/\r?\n/);
      lineas.forEach((linea, i) => {
        if (!VIEJO.test(linea)) return;
        let cubierta = false;
        excepciones.forEach((e, k) => {
          if (aplica(e, archivo) && regex[k].test(linea)) { cubierta = true; usadas.add(k); }
        });
        if (!cubierta) fuera.push(`${archivo}:${i + 1}: ${linea.trim().slice(0, 160)}`);
      });
    }
    expect(fuera, `Apariciones fuera de ${LISTA}:\n${fuera.join("\n")}`).toEqual([]);
    const sobrantes = excepciones.filter((_, k) => !usadas.has(k)).map((e) => `${e.archivo} :: ${e.patron}`);
    expect(sobrantes, `Excepciones que ya no se usan (borrarlas de ${LISTA}):\n${sobrantes.join("\n")}`).toEqual([]);
  });
});
