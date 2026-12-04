#!/usr/bin/env node
/**
 * Reproducible local equivalent of the repository's core CI checks.
 * Never updates the lockfile: dependency installation is frozen.
 *
 * Usage:
 *   node scripts/validate-ci.mjs
 *   node scripts/validate-ci.mjs --skip-install
 */
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const skipInstall = process.argv.includes("--skip-install");
const command = (name) => process.platform === "win32" && name === "pnpm" ? "pnpm.cmd" : name;

function run(label, name, args, timeoutMs = 20 * 60 * 1000) {
  console.log("\n==> " + label);
  const result = spawnSync(command(name), args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
    timeout: timeoutMs,
    env: process.env,
  });
  if (result.error) {
    console.error(label + " could not start: " + result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(label + " failed with exit code " + String(result.status));
    process.exit(result.status || 1);
  }
  console.log("PASS: " + label);
}

if (!skipInstall) {
  run("Frozen dependency install (lockfile must already match)", "pnpm",
    ["install", "--frozen-lockfile", "--reporter=append-only"]);
}

if (!pkg.scripts?.typecheck || !pkg.scripts?.build || !pkg.scripts?.test) {
  console.error("package.json must define typecheck, build and test scripts.");
  process.exit(2);
}

run("TypeScript typecheck", "pnpm", ["run", "typecheck"]);
run("Root/workspace build", "pnpm", ["run", "build"]);
run("Full test suite", "pnpm", ["test"], 25 * 60 * 1000);

if (pkg.scripts["test:security"]) {
  run("Focused security tests", "pnpm", ["run", "test:security"]);
}

if (existsSync("cloudflare/terry-bridge/tsconfig.json")) {
  run("Cloudflare Worker and Durable Object typecheck", "pnpm",
    ["exec", "tsc", "--project", "cloudflare/terry-bridge/tsconfig.json"]);
}
if (pkg.scripts["test:cloudflare"]) {
  run("Cloudflare workerd/Durable Object integration tests", "pnpm",
    ["run", "test:cloudflare"], 10 * 60 * 1000);
}

console.log("\nCORE_CI_VALIDATION_PASSED");
