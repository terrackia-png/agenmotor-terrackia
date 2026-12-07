#!/usr/bin/env node
/**
 * Local equivalent of the repository's CI checks, with machine-readable evidence.
 *
 *   node scripts/validate-ci.mjs [--skip-install] [--only=a,b] [--evidence=path]
 *
 * Exit codes: 0 = every check ran and passed (verdict PASSED)
 *             1 = a check failed / timed out / could not start (FAILED)
 *             2 = nothing failed but something was skipped (INCOMPLETE) or bad usage
 * CORE_CI_VALIDATION_PASSED is printed ONLY for verdict PASSED.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const args = process.argv.slice(2);
const skipInstall = args.includes("--skip-install");
const only = (args.find((a) => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean);
const evidencePath = resolve(root, (args.find((a) => a.startsWith("--evidence=")) || "").slice(11) || "artifacts/ci-evidence.json");
const win = process.platform === "win32";
const bin = (n) => (win && n === "pnpm" ? "pnpm.cmd" : n);

function sh(cmd, a) {
  const r = spawnSync(bin(cmd), a, { cwd: root, encoding: "utf8", shell: win });
  return r.status === 0 ? r.stdout.trim() : null;
}
function versionAtLeast(actual, min) {
  const x = actual.replace(/^v/, "").split(".").map(Number), y = min.split(".").map(Number);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return true;
}

const nodeMin = (pkg.engines?.node || ">=22.0.0").replace(/[^\d.]/g, "");
const pnpmWanted = (pkg.packageManager || "").split("@")[1] || null;
const pnpmActual = sh("pnpm", ["--version"]);
const env = {
  node: process.version, pnpm: pnpmActual, platform: process.platform,
  commit: sh("git", ["rev-parse", "HEAD"]), branch: sh("git", ["rev-parse", "--abbrev-ref", "HEAD"]),
  dirty: (sh("git", ["status", "--porcelain"]) || "") !== "",
};
const preflight = [];
if (!versionAtLeast(process.version, nodeMin)) preflight.push(`Node ${process.version} < required ${nodeMin}`);
if (!pnpmActual) preflight.push("pnpm not found on PATH");
else if (pnpmWanted && pnpmActual !== pnpmWanted) console.warn(`WARN: pnpm ${pnpmActual} differs from packageManager pnpm@${pnpmWanted}`);
for (const s of ["typecheck", "build", "test"]) if (!pkg.scripts?.[s]) preflight.push(`package.json lacks script "${s}"`);

const tail = (t, n = 4000) => (t.length > n ? t.slice(-n) : t);
function run(check) {
  return new Promise((done) => {
    const started = Date.now();
    console.log(`\n==> ${check.id}: ${check.label}`);
    let out = "", timedOut = false, settled = false;
    let child;
    const finish = (status, extra = {}) => {
      if (settled) return; settled = true; clearTimeout(timer);
      const rec = { id: check.id, label: check.label, command: [check.cmd, ...check.args].join(" "),
        status, durationMs: Date.now() - started, outputTail: tail(out), ...extra };
      if (status === "passed" && check.minTests != null) {
        const m = out.match(/Tests\s+(?:\d+ failed \| )?(\d+) passed/);
        rec.testsPassed = m ? Number(m[1]) : 0;
        if (rec.testsPassed < check.minTests) { rec.status = "failed"; rec.reason = `only ${rec.testsPassed} tests passed (< ${check.minTests}); refusing vacuous pass`; }
      }
      console.log(`${rec.status.toUpperCase()}: ${check.id}${rec.reason ? " - " + rec.reason : ""}`);
      done(rec);
    };
    try {
      child = spawn(bin(check.cmd), check.args, { cwd: root, shell: win, detached: !win, env: process.env });
    } catch (e) { return finish("error", { reason: `could not start: ${e.message}` }); }
    const timer = setTimeout(() => {
      timedOut = true;
      try { win ? spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]) : process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ }
    }, check.timeoutMs);
    const tee = (d) => { const s = d.toString(); out += s; process.stdout.write(s); };
    child.stdout.on("data", tee); child.stderr.on("data", tee);
    child.on("error", (e) => finish("error", { reason: `could not start: ${e.message}` }));
    child.on("close", (code, signal) => {
      if (timedOut) return finish("timeout", { reason: `exceeded ${check.timeoutMs} ms` });
      finish(code === 0 ? "passed" : "failed", { exitCode: code, signal });
    });
  });
}

const min = 60_000;
const plan = [
  { id: "install", label: "Frozen dependency install", cmd: "pnpm", args: ["install", "--frozen-lockfile", "--reporter=append-only"], timeoutMs: 15 * min, skip: skipInstall && "--skip-install given" },
  { id: "base44-shared-in-sync", label: "Base44 shared copies match base44/shared", cmd: "node", args: ["scripts/sync-base44-shared.mjs", "--check"], timeoutMs: min },
  { id: "typecheck", label: "TypeScript typecheck", cmd: "pnpm", args: ["run", "typecheck"], timeoutMs: 10 * min },
  { id: "typecheck-cloudflare", label: "Cloudflare Worker/DO typecheck", cmd: "pnpm", args: ["exec", "tsc", "--project", "cloudflare/terry-bridge/tsconfig.json"], timeoutMs: 10 * min,
    skip: !existsSync(join(root, "cloudflare/terry-bridge/tsconfig.json")) && "cloudflare/terry-bridge/tsconfig.json missing" },
  { id: "build", label: "Build", cmd: "pnpm", args: ["run", "build"], timeoutMs: 15 * min },
  { id: "test", label: "Full test suite", cmd: "pnpm", args: ["run", "test:ci"], timeoutMs: 25 * min, minTests: 100 },
  { id: "test-security", label: "Focused security tests", cmd: "pnpm", args: ["run", "test:security"], timeoutMs: 10 * min, minTests: 1,
    skip: !pkg.scripts?.["test:security"] && 'no "test:security" script' },
  { id: "test-cloudflare", label: "workerd / Durable Object tests (incl. hibernation)", cmd: "pnpm", args: ["run", "test:cloudflare"], timeoutMs: 10 * min, minTests: 1,
    skip: !pkg.scripts?.["test:cloudflare"] && 'no "test:cloudflare" script' },
  { id: "audit", label: "Dependency audit", cmd: "pnpm", args: ["audit", "--audit-level=low"], timeoutMs: 5 * min },
];

const results = [];
if (preflight.length) {
  console.error("Preflight failed:\n - " + preflight.join("\n - "));
  results.push({ id: "preflight", status: "failed", reason: preflight.join("; ") });
} else {
  for (const check of plan) {
    if (only.length && !only.includes(check.id)) { results.push({ id: check.id, status: "skipped", reason: "not selected by --only" }); continue; }
    if (check.skip) { results.push({ id: check.id, status: "skipped", reason: check.skip }); console.log(`SKIPPED: ${check.id} - ${check.skip}`); continue; }
    const rec = await run(check);
    results.push(rec);
    if (["failed", "timeout", "error"].includes(rec.status)) break;
  }
}
const bad = results.some((r) => ["failed", "timeout", "error"].includes(r.status));
const skipped = results.filter((r) => r.status === "skipped").length;
const verdict = bad ? "FAILED" : skipped || results.length < plan.length ? "INCOMPLETE" : "PASSED";
mkdirSync(dirname(evidencePath), { recursive: true });
writeFileSync(evidencePath, JSON.stringify({ generatedAt: new Date().toISOString(), env, verdict, results }, null, 2));
console.log(`\nEvidence: ${evidencePath}\nVERDICT: ${verdict}`);
if (verdict === "PASSED") console.log("CORE_CI_VALIDATION_PASSED");
process.exit(verdict === "PASSED" ? 0 : verdict === "FAILED" ? 1 : 2);
