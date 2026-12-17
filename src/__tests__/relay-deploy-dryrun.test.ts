import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script without type declarations
import { checkWorkerSource, checkWranglerToml, deployPlan, main, scanText } from "../../scripts/relay-deploy-dryrun.mjs";

const toml = readFileSync("cloudflare/terry-bridge/wrangler.toml", "utf8");
const worker = readFileSync("cloudflare/terry-bridge/src/index.ts", "utf8");

describe("E6.3 relay deploy dry-run (local, nothing is deployed)", () => {
  it("accepts the repository wrangler.toml and Worker", () => {
    expect(checkWranglerToml(toml)).toEqual([]);
    expect(checkWorkerSource(worker)).toEqual([]);
  });

  it.each([
    ["account_id", toml + '\naccount_id = "abc"\n', /account_id/],
    ["custom route", toml + '\nroutes = ["x.example.com/*"]\n', /rutas/],
    ["[vars]", toml + '\n[vars]\nFOO = "1"\n', /\[vars\]/],
    ["non-SQLite DO", toml.replace("new_sqlite_classes", "new_classes"), /new_sqlite_classes|new_classes/],
    ["workers.dev off", toml.replace("workers_dev = true", "workers_dev = false"), /workers_dev/],
    ["KV binding", toml + '\n[[kv_namespaces]]\nbinding = "K"\n', /kv_namespaces/],
    ["secret in toml", toml + '\n# x\nTERRY_BRIDGE_TOKEN = "x"\n', /TERRY_BRIDGE_TOKEN/],
  ])("rejects a wrangler.toml with %s", (_name, text, pattern) => {
    expect(checkWranglerToml(text).join("\n")).toMatch(pattern);
  });

  it("rejects a Worker that allows an approval route or reads a local-only secret", () => {
    const open = worker.replace('"POST /v1/tasks"]', '"POST /v1/tasks", "POST /v1/tasks/approve"]');
    expect(checkWorkerSource(open).join("\n")).toMatch(/aprobación|inesperadas/);
    expect(checkWorkerSource(worker + "\n// ASSISTANT_APPROVAL_TOKEN\n").join("\n")).toMatch(/ASSISTANT_APPROVAL_TOKEN/);
  });

  it("flags secret-shaped content without echoing the value", () => {
    const hex = "ab".repeat(32);
    const findings: string[] = scanText("x.ts", `const k = "${hex}";\nTERRY_BRIDGE_TOKEN=Zx9Qm2Lr7Tv4Wn8Yp3Ks6Hd1\n-----BEGIN PRIVATE KEY-----`);
    expect(findings).toHaveLength(3);
    expect(findings.join("\n")).not.toContain(hex);
    expect(findings.join("\n")).not.toContain("Zx9Qm2Lr7Tv4Wn8Yp3Ks6Hd1");
    expect(scanText("y.ts", 'TERRY_BRIDGE_TOKEN = process.env.TERRY_BRIDGE_TOKEN\n$env:TERRY_BRIDGE_TOKEN = Get-Content -Raw "$s\\TERRY_BRIDGE_TOKEN"')).toEqual([]);
  });

  it("only prints the deploy plan; the repository passes the dry-run", () => {
    expect(deployPlan().join("\n")).toMatch(/NO SE EJECUTÓ NADA/);
    const log = console.log;
    const lines: string[] = [];
    console.log = (...args: unknown[]) => { lines.push(args.join(" ")); };
    try { expect(main(["--quiet"])).toBe(0); } finally { console.log = log; }
    expect(lines.at(-1)).toMatch(/^RELAY_DRYRUN_PASSED/);
  });
});
