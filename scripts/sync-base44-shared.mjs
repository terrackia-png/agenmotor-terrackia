#!/usr/bin/env node
// Base44 functions are deployed as isolated folders, so the shared sources are
// copied into each. `--check` fails (exit 1) when any copy drifts from base44/shared.
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shared = join(root, "base44/shared");
const functionsDir = join(root, "base44/functions");
const check = process.argv.includes("--check");
let drift = 0, synced = 0;
for (const file of readdirSync(shared).filter((f) => f.endsWith(".ts"))) {
  const source = readFileSync(join(shared, file), "utf8");
  for (const fn of readdirSync(functionsDir)) {
    const target = join(functionsDir, fn, file);
    if (!existsSync(join(functionsDir, fn, "entry.ts"))) continue;
    const current = existsSync(target) ? readFileSync(target, "utf8") : null;
    if (current === source) continue;
    if (check) { drift++; console.error(`DRIFT: ${target}`); }
    else { writeFileSync(target, source); synced++; console.log(`synced ${target}`); }
  }
}
if (check) { if (drift) process.exit(1); console.log("base44 shared copies in sync"); }
else console.log(`${synced} file(s) updated`);
