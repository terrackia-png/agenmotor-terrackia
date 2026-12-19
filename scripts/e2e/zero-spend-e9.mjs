#!/usr/bin/env node
/**
 * E-9 (E3.5): zero spend. Starts the built runtime (dist/index.js --run-local) with a temporary
 * profile (HOME/USERPROFILE point to a temp dir; the real data directory is never touched) and checks:
 *   A. clean profile: starts, brain-local, only TERRY's brain is configured;
 *   B. inference-providers.json with an enabled paid provider: refuses to start (exit 1);
 *   C. agenmotor.json with a paid API key: refuses to start (exit 1), the key is not printed;
 *   D. paid API keys only in the environment: starts, warns with the NAMES only, values never printed;
 *   E. a provider renamed but pointing at a paid host: refuses to start.
 * No brain server is needed: the brain points at a closed loopback port (the runtime only warns).
 * Usage: pnpm build && node scripts/e2e/zero-spend-e9.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const entry = path.join(root, "dist", "index.js");
if (!fs.existsSync(entry)) {
  console.error("dist/index.js not found: run pnpm build first");
  process.exit(2);
}
const RUN_MS = Number(process.env.E9_RUN_MS || 25_000);
const FAKE_OPENAI = "sk-e9-fake-not-real-0001";
const FAKE_ANTHROPIC = "sk-ant-e9-fake-not-real-0002";

let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
};

const STRIP = ["QWEN_MODEL", "QWEN_BASE_URL", "QWEN_API_KEY", "TERRY_BRAIN_MODEL", "TERRY_BRAIN_BASE_URL",
  "TERRY_BRAIN_PROFILE", "TERRY_BRAIN_REMOTE_URL", "TERRY_BRAIN_REMOTE_API_KEY", "LOCAL_LLM_FALLBACKS",
  "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "GROQ_API_KEY", "TOGETHER_API_KEY"];

function makeProfile() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "terrackia-e9-"));
  fs.mkdirSync(path.join(home, ".agenmotor"), { recursive: true });
  return home;
}

/** Run the runtime until it exits or RUN_MS elapses. exitCode null = still running (killed by us). */
function run(home, extraEnv = {}) {
  const env = { ...process.env };
  for (const name of STRIP) delete env[name];
  Object.assign(env, {
    HOME: home, USERPROFILE: home, TERRACKIA_LOCAL_ONLY: "true",
    TERRY_BRAIN_MODEL: "terry-brain", TERRY_BRAIN_BASE_URL: "http://127.0.0.1:9/v1",
    ASSISTANT_API_PORT: "0", ...extraEnv,
  });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [entry, "--run-local"], { cwd: home, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    let killed = false;
    const timer = setTimeout(() => { killed = true; child.kill(); }, RUN_MS);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: killed ? null : code, out });
    });
  });
}

const messages = (out) => out.split(/\r?\n/).filter((l) => /Cannot start|Zero spend|Paid API keys|TERRY brain profile/.test(l))
  .map((l) => { try { const j = JSON.parse(l); return `${j.level}: ${j.message}`; } catch { return l; } });

const homes = [];
try {
  // A. clean profile
  {
    const home = makeProfile(); homes.push(home);
    const r = await run(home);
    for (const m of messages(r.out)) console.log(`   ${m}`);
    check("A clean profile keeps running (no paid provider)", r.exitCode === null, `exit=${r.exitCode}`);
    check("A brain profile is brain-local", /TERRY brain profile: brain-local/.test(r.out));
    check("A no 'Cannot start'", !/Cannot start/.test(r.out));
  }
  // B. paid provider enabled in inference-providers.json
  {
    const home = makeProfile(); homes.push(home);
    fs.writeFileSync(path.join(home, ".agenmotor", "inference-providers.json"),
      JSON.stringify({ providers: [{ id: "openai", enabled: true, models: [{ id: "gpt-4.1-mini", tier: "fast" }] }] }));
    const r = await run(home);
    for (const m of messages(r.out)) console.log(`   ${m}`);
    check("B enabled paid provider => refuses to start (exit 1)", r.exitCode === 1, `exit=${r.exitCode}`);
    check("B message names the provider and zero spend", /Zero spend: paid providers are refused.*'openai' is a paid API/.test(r.out));
  }
  // C. paid API keys stored in agenmotor.json
  {
    const home = makeProfile(); homes.push(home);
    fs.writeFileSync(path.join(home, ".agenmotor", "agenmotor.json"),
      JSON.stringify({ name: "e9", openaiApiKey: FAKE_OPENAI, anthropicApiKey: FAKE_ANTHROPIC }));
    const r = await run(home);
    for (const m of messages(r.out)) console.log(`   ${m}`);
    check("C paid key in agenmotor.json => refuses to start (exit 1)", r.exitCode === 1, `exit=${r.exitCode}`);
    check("C message names openaiApiKey and anthropicApiKey", /'openaiApiKey' is set/.test(r.out) && /'anthropicApiKey' is set/.test(r.out));
    check("C key values never printed", !r.out.includes(FAKE_OPENAI) && !r.out.includes(FAKE_ANTHROPIC));
  }
  // D. paid keys only in the environment
  {
    const home = makeProfile(); homes.push(home);
    const r = await run(home, { OPENAI_API_KEY: FAKE_OPENAI, ANTHROPIC_API_KEY: FAKE_ANTHROPIC });
    for (const m of messages(r.out)) console.log(`   ${m}`);
    check("D env-only paid keys => keeps running on brain-local", r.exitCode === null && /TERRY brain profile: brain-local/.test(r.out), `exit=${r.exitCode}`);
    check("D warns with the names", /Paid API keys in the environment are ignored.*OPENAI_API_KEY, ANTHROPIC_API_KEY/.test(r.out));
    check("D key values never printed", !r.out.includes(FAKE_OPENAI) && !r.out.includes(FAKE_ANTHROPIC));
  }
  // E. renamed provider pointing at a paid host
  {
    const home = makeProfile(); homes.push(home);
    fs.writeFileSync(path.join(home, ".agenmotor", "inference-providers.json"), JSON.stringify({ providers: [{
      id: "free-llm", enabled: true, baseUrl: "https://openrouter.ai/api/v1", apiKeyEnvVar: "X",
      models: [{ id: "m", tier: "fast", costPerInputToken: 0, costPerOutputToken: 0 }],
    }] }));
    const r = await run(home);
    for (const m of messages(r.out)) console.log(`   ${m}`);
    check("E disguised paid provider => refuses to start (exit 1)", r.exitCode === 1 && /openrouter\.ai, a paid API/.test(r.out), `exit=${r.exitCode}`);
  }
} finally {
  for (const home of homes) fs.rmSync(home, { recursive: true, force: true });
}

console.log(failures === 0 ? "E9_ZERO_SPEND_PASSED" : `E9_ZERO_SPEND_FAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);
