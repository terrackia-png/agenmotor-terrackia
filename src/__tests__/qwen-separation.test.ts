import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "__tests__" || name === "node_modules") continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out); else if (/\.(ts|mts|js|mjs)$/.test(name)) out.push(full);
  }
  return out;
}

describe("Qwen separation: internal brain only in this branch (PR #23/#27 builder not mixed in)", () => {
  const src = join(process.cwd(), "src");
  it("there is no src/builder directory", () => {
    expect(existsSync(join(src, "builder"))).toBe(false);
  });
  it("no runtime file references the remote Qwen builder client or imports a builder module", () => {
    const offenders = walk(src).filter((f) => /createRemoteQwenInference|from\s+["'][^"']*\/builder\//.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
