#!/usr/bin/env node
/**
 * E6.3: prueba local (dry-run) del despliegue del relay TERRY. NO despliega nada.
 *
 *   node scripts/relay-deploy-dryrun.mjs [--quiet]
 *
 * Qué hace, todo en esta PC y sin red:
 *   1. Valida cloudflare/terry-bridge/wrangler.toml (plan gratuito, workers.dev, Durable Object con SQLite,
 *      sin account_id, rutas propias, [vars] ni bindings pagos).
 *   2. Valida el Worker: solo las tres rutas permitidas, ninguna de aprobación, solo sus dos secretos.
 *   3. Busca secretos en los archivos del repo (versionados y no ignorados): archivos .env/.dev.vars/.pem/.key,
 *      claves privadas, asignaciones de tokens con valor y cadenas hex de 64 caracteres.
 *   4. Comprueba que las copias de Base44 coinciden con base44/shared (lectura).
 *   5. Imprime, SIN EJECUTARLOS, los comandos que correría la responsable (guía docs/BASE44_RELAY_TEST_DEPLOY.md).
 *
 * No ejecuta wrangler, npx ni nada que contacte Cloudflare o Base44. Solo usa node:fs y `git ls-files`.
 * Código de salida: 0 = todo pasó; 1 = algún control falló.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BRIDGE_DIR = "cloudflare/terry-bridge";

/** Secret names of the relay map (E6.1). The values must never be in the repo. */
export const SECRET_NAMES = [
  "TERRY_BRIDGE_TOKEN", "TERRY_AGENT_CONNECTOR_TOKEN", "ASSISTANT_API_TOKEN",
  "ASSISTANT_APPROVAL_TOKEN", "TERRY_SECURE_TOKEN", "CLOUDFLARE_API_TOKEN", "CF_API_TOKEN",
];
const WORKER_SECRETS = ["TERRY_BRIDGE_TOKEN", "TERRY_AGENT_CONNECTOR_TOKEN"];
const FORBIDDEN_IN_WORKER = ["ASSISTANT_API_TOKEN", "ASSISTANT_APPROVAL_TOKEN", "TERRY_SECURE_TOKEN"];
const EXPECTED_ROUTES = ["GET /v1/goals", "GET /v1/tasks", "POST /v1/tasks"];

/** Checks the wrangler.toml text. Returns a list of problems (empty = ok). */
export function checkWranglerToml(text, { mainExists = true } = {}) {
  const problems = [];
  const code = text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");
  const value = (key) => code.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+?)\\s*$`, "m"))?.[1];
  if (value("name") !== '"terry-agenmotor-bridge"') problems.push('name debe ser "terry-agenmotor-bridge"');
  if (value("main") !== '"src/index.ts"') problems.push('main debe ser "src/index.ts"');
  else if (!mainExists) problems.push("main apunta a un archivo que no existe");
  if (!/^"\d{4}-\d{2}-\d{2}"$/.test(value("compatibility_date") || "")) problems.push("compatibility_date falta o no es AAAA-MM-DD");
  if (value("workers_dev") !== "true") problems.push("workers_dev debe ser true (solo *.workers.dev, sin dominio propio)");
  if (!/\[\[durable_objects\.bindings\]\][^[]*name\s*=\s*"TERRY_RELAY"[^[]*class_name\s*=\s*"TerryRelayDurableObject"/s.test(code))
    problems.push("falta el binding TERRY_RELAY -> TerryRelayDurableObject");
  if (!/\[\[migrations\]\][^[]*new_sqlite_classes\s*=\s*\[\s*"TerryRelayDurableObject"\s*\]/s.test(code))
    problems.push("la migración debe usar new_sqlite_classes (Durable Object con SQLite, plan gratuito)");
  if (/^\s*new_classes\s*=/m.test(code)) problems.push("new_classes (DO sin SQLite) no entra en el plan gratuito");
  if (/^\s*account_id\s*=/m.test(code)) problems.push("account_id no va en el repo: wrangler lo toma del login");
  if (/^\s*routes?\s*=|^\s*\[\[routes\]\]|^\s*\[route\]/m.test(code)) problems.push("rutas o dominio propio: fuera del alcance de la prueba");
  if (/^\s*\[vars\]/m.test(code)) problems.push("[vars] no se usa: los secretos van con `wrangler secret put`");
  for (const paid of ["kv_namespaces", "r2_buckets", "d1_databases", "queues", "ai", "browser", "vectorize", "hyperdrive", "analytics_engine_datasets", "tail_consumers"])
    if (new RegExp(`^\\s*\\[{1,2}(${paid})(\\.|\\])`, "m").test(code)) problems.push(`binding extra no previsto: ${paid}`);
  for (const name of SECRET_NAMES) if (code.includes(name)) problems.push(`${name} no puede aparecer en wrangler.toml`);
  return problems;
}

/** Checks the Worker source. */
export function checkWorkerSource(text) {
  const problems = [];
  const allowed = text.match(/const ALLOWED = new Set\(\[([^\]]*)\]\)/)?.[1];
  const routes = allowed ? [...allowed.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort() : null;
  if (!routes) problems.push("no se encontró la lista ALLOWED de rutas");
  else if (JSON.stringify(routes) !== JSON.stringify([...EXPECTED_ROUTES].sort()))
    problems.push(`rutas permitidas inesperadas: ${routes.join(", ")}`);
  if (/approve|reject|approval-token/i.test(allowed || "")) problems.push("una ruta de aprobación quedó permitida");
  if (!/export class TerryRelayDurableObject\b/.test(text)) problems.push("falta export class TerryRelayDurableObject");
  for (const name of WORKER_SECRETS) if (!text.includes(name)) problems.push(`el Worker no usa ${name}`);
  for (const name of FORBIDDEN_IN_WORKER) if (text.includes(name)) problems.push(`el Worker no debe conocer ${name}`);
  return problems;
}

const SENSITIVE_FILE = /(^|\/)(\.env(\..*)?|\.dev\.vars(\..*)?|[^/]*\.pem|[^/]*\.key|[^/]*\.p12|[^/]*\.pfx)$/i;
const SKIP_CONTENT = /(^|\/)(pnpm-lock\.yaml|package-lock\.json)$|\.(png|jpe?g|gif|ico|pdf|zip|gz|tgz|woff2?|wasm|db|sqlite)$/i;
// A value is a placeholder when it is a reference or an obvious example, not a literal secret.
const PLACEHOLDER = /^(<[^>]*>|\$|process\.env|Deno\.env|env\.|Get-Content|\(|\[|\{|"\s*\+|'\s*\+|undefined|null|""|''|`)/i;
const FAKE_WORD = /test|placeholder|example|dummy|fake|value|sim-/i;
// Test fixtures (well-known public keys such as the Hardhat/Anvil account #0, fake PEM blocks) are
// reported as warnings, not failures: they are inputs for redaction tests, not credentials.
const TEST_FILE = /(^|\/)(src\/__tests__\/|cloudflare\/terry-bridge\/test\/)|\.test\.(ts|mjs|js)$|(^|\/)vitest[^/]*\.config\.ts$/;

/** Scans one text for secret-shaped content. Returns findings without the secret value. */
export function scanText(path, text) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    const where = `${path}:${i + 1}`;
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(line)) findings.push(`${where}: clave privada`);
    if (/(^|[^a-f0-9])[a-f0-9]{64}([^a-f0-9]|$)/i.test(line)) findings.push(`${where}: cadena hex de 64 caracteres (forma de token)`);
    for (const name of SECRET_NAMES) {
      const m = line.match(new RegExp(`\\b${name}\\b\\s*[:=]\\s*["']?([^\\s"',;]+)`));
      if (!m) continue;
      const val = m[1];
      if (PLACEHOLDER.test(val) || FAKE_WORD.test(val) || val.length < 20) continue;
      if (/^[A-Za-z0-9_\-+/=.]{20,}$/.test(val) && !/^[a-z]+(\.[a-z]+)+$/i.test(val))
        findings.push(`${where}: ${name} con un valor literal (${val.length} caracteres)`);
    }
  });
  return findings;
}

function repoFiles(root) {
  const run = (args) => spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const tracked = run(["ls-files", "-z"]), untracked = run(["ls-files", "-z", "--others", "--exclude-standard"]);
  if (tracked.status !== 0) throw new Error("git ls-files falló");
  return [...new Set([...tracked.stdout.split("\0"), ...untracked.stdout.split("\0")].filter(Boolean))];
}

/** Scans the repository files git would publish (tracked + untracked not ignored). */
export function scanRepo(root = ROOT) {
  const findings = [], warnings = [];
  const files = repoFiles(root);
  for (const file of files) {
    if (SENSITIVE_FILE.test(file) && !/\.env\.example$/i.test(file)) findings.push(`${file}: archivo sensible dentro del repo`);
    if (SKIP_CONTENT.test(file)) continue;
    const full = join(root, file);
    if (!existsSync(full) || statSync(full).size > 2 * 1024 * 1024) continue;
    (TEST_FILE.test(file) ? warnings : findings).push(...scanText(file, readFileSync(full, "utf8")));
  }
  return { scanned: files.length, findings, warnings };
}

export function deployPlan() {
  return [
    "# PLAN DE DESPLIEGUE (NO SE EJECUTÓ NADA). Lo corre la responsable, en PowerShell, tras aprobarlo.",
    "# Guía completa: docs/BASE44_RELAY_TEST_DEPLOY.md (pasos 0 a 7).",
    "# [APROBACIÓN] `npx wrangler@4` descarga wrangler (descarga nueva).",
    "cd <repo>\\cloudflare\\terry-bridge",
    "npx wrangler@4 login",
    "npx wrangler@4 whoami",
    "npx wrangler@4 deploy --dry-run --outdir $env:TEMP\\terry-bridge-dryrun",
    "# [APROBACIÓN] desde acá se publica en Cloudflare:",
    "npx wrangler@4 deploy",
    "Get-Content -Raw C:\\terrackia\\secrets\\relay-prueba\\TERRY_BRIDGE_TOKEN | npx wrangler@4 secret put TERRY_BRIDGE_TOKEN",
    "Get-Content -Raw C:\\terrackia\\secrets\\relay-prueba\\TERRY_AGENT_CONNECTOR_TOKEN | npx wrangler@4 secret put TERRY_AGENT_CONNECTOR_TOKEN",
    "npx wrangler@4 secret list",
    "# Vuelta atrás: npx wrangler@4 delete   (en cloudflare/terry-bridge)",
  ];
}

export function main(argv = process.argv.slice(2), root = ROOT) {
  const quiet = argv.includes("--quiet");
  const results = [];
  const record = (name, problems) => results.push({ name, problems });

  const tomlPath = join(root, BRIDGE_DIR, "wrangler.toml");
  record("wrangler.toml", existsSync(tomlPath)
    ? checkWranglerToml(readFileSync(tomlPath, "utf8"), { mainExists: existsSync(join(root, BRIDGE_DIR, "src/index.ts")) })
    : ["no existe cloudflare/terry-bridge/wrangler.toml"]);

  const srcPath = join(root, BRIDGE_DIR, "src/index.ts");
  record("Worker (src/index.ts)", existsSync(srcPath) ? checkWorkerSource(readFileSync(srcPath, "utf8")) : ["no existe el Worker"]);

  const scan = scanRepo(root);
  record(`secretos en el repo (${scan.scanned} archivos)`, scan.findings);
  const fixtureFiles = new Set(scan.warnings.map((w) => w.split(":")[0]));

  const sync = spawnSync(process.execPath, [join(root, "scripts/sync-base44-shared.mjs"), "--check"], { cwd: root, encoding: "utf8" });
  record("copias de Base44 == base44/shared", sync.status === 0 ? [] : [(sync.stderr || sync.stdout || "sync --check falló").trim()]);

  const localWrangler = ["wrangler", "wrangler.cmd"].some((f) => existsSync(join(root, "node_modules/.bin", f)));

  let failed = 0;
  for (const { name, problems } of results) {
    if (problems.length) failed++;
    console.log(`${problems.length ? "FALLÓ" : "PASÓ "}  ${name}`);
    for (const p of problems) console.log(`       - ${p}`);
  }
  if (scan.warnings.length) console.log(`AVISO  ${scan.warnings.length} coincidencia(s) en ${fixtureFiles.size} archivo(s) de test (fixtures, no fallan): ${[...fixtureFiles].join(", ")}`);
  console.log(`INFO   wrangler local: ${localWrangler ? "instalado (no se ejecutó)" : "no instalado (no se ejecutó nada)"}`);
  if (!quiet) { console.log(""); for (const line of deployPlan()) console.log(line); console.log(""); }
  console.log(failed ? `RELAY_DRYRUN_FAILED (${failed} control(es))` : "RELAY_DRYRUN_PASSED (nada desplegado, nada ejecutado contra Cloudflare)");
  return failed ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) process.exit(main());
