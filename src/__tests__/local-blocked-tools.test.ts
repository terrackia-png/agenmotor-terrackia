/**
 * E2.3: Conway tools blocked in local-only mode, and TERRY without direct file writes.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  LOCAL_ONLY_BLOCKED_TOOLS,
  TERRY_DELEGATED_WRITE_TOOLS,
  decideToolAction,
  selectTerryTools,
  type AutonomyMode,
} from "../agent/action-policy.js";
import { createBuiltinTools, executeTool } from "../agent/tools.js";
import {
  MockInferenceClient,
  MockConwayClient,
  createTestDb,
  createTestIdentity,
  createTestConfig,
  E7_RETIRED_TOOLS,
} from "./mocks.js";
import type { ToolContext } from "../types.js";

// Mock erc8004.js to avoid ABI parse error (same as tools-security.test.ts)
vi.mock("../registry/erc8004.js", () => ({
  queryAgent: vi.fn(),
  getTotalAgents: vi.fn().mockResolvedValue(0),
  registerAgent: vi.fn(),
  leaveFeedback: vi.fn(),
}));

const BLOCKED = [
  "transfer_credits", "fund_child", "spawn_child", "x402_fetch", "edit_own_file", "install_npm_package",
];
const MODES: AutonomyMode[] = ["supervised", "autonomous"];

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("local-only mode blocks Conway tools in the central policy", () => {
  it("lists exactly the six tools required by E2", () => {
    expect([...LOCAL_ONLY_BLOCKED_TOOLS].sort()).toEqual([...BLOCKED].sort());
  });

  for (const mode of MODES) {
    it(`blocks each tool in local-only mode (${mode}), even with a dangerous risk level`, () => {
      for (const name of BLOCKED) {
        expect(decideToolAction(name, undefined, { localOnly: true, mode })).toBe("blocked_local_only");
        expect(decideToolAction(name, "dangerous", { localOnly: true, mode })).toBe("blocked_local_only");
      }
    });

    it(`outside local-only mode (${mode}) the tools keep requiring approval`, () => {
      for (const name of BLOCKED) {
        expect(decideToolAction(name, undefined, { localOnly: false, mode })).toBe("approval");
      }
    });
  }
});

describe("TERRY's own tool list", () => {
  const all = createBuiltinTools("test-sandbox-id");

  it("E7: retired tools are gone from the builtin registry; the rest are still defined (blocked by policy)", () => {
    const names = new Set(all.map((t) => t.name));
    for (const name of BLOCKED) expect(names.has(name), name).toBe(!E7_RETIRED_TOOLS.includes(name));
  });

  for (const mode of MODES) {
    it(`local-only (${mode}): none of the six blocked tools and no direct write tools are offered`, () => {
      const names = selectTerryTools(all, { localOnly: true, mode }).map((t) => t.name);
      for (const name of BLOCKED) expect(names).not.toContain(name);
      for (const name of TERRY_DELEGATED_WRITE_TOOLS) expect(names).not.toContain(name);
    });

    it(`not local-only (${mode}): TERRY still never receives write_file or edit_own_file`, () => {
      const names = selectTerryTools(all, { localOnly: false, mode }).map((t) => t.name);
      expect(names).not.toContain("write_file");
      expect(names).not.toContain("edit_own_file");
      expect(names).toContain("transfer_credits");
    });
  }
});

describe("executeTool refuses the blocked tools in local-only mode", () => {
  it("returns LOCAL_ONLY_TOOL_NOT_ALLOWLISTED and creates no approval request", async () => {
    vi.stubEnv("AGENMOTOR_LOCAL_ONLY", "1");
    vi.stubEnv("AGENMOTOR_TOOLS_ENABLED", "1");
    vi.stubEnv("AGENMOTOR_TOOL_EXECUTION_ENABLED", "true");

    const db = createTestDb();
    const ctx: ToolContext = {
      identity: createTestIdentity(),
      config: createTestConfig(),
      db,
      conway: new MockConwayClient(),
      inference: new MockInferenceClient(),
    };
    const tools = createBuiltinTools("test-sandbox-id");
    const args: Record<string, Record<string, unknown>> = {
      transfer_credits: { to_address: "0x0000000000000000000000000000000000000001", amount_cents: 1, reason: "test" },
      fund_child: { child_id: "child-1", amount_cents: 1 },
      spawn_child: { name: "child", specialization: "test" },
      x402_fetch: { url: "https://example.com/paid" },
      edit_own_file: { path: "src/index.ts", content: "x", description: "test" },
      install_npm_package: { package: "left-pad" },
    };
    try {
      for (const name of BLOCKED) {
        const result = await executeTool(name, args[name], tools, ctx);
        // E7: a retired tool does not exist at all; the others are refused by the local-only policy.
        expect(result.error, name).toMatch(E7_RETIRED_TOOLS.includes(name) ? /^Unknown tool: / : /LOCAL_ONLY_TOOL_NOT_ALLOWLISTED/);
        expect(result.result, name).toBe("");
      }
      const table = db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tool_action_approvals'").get();
      const approvals = table
        ? (db.raw.prepare("SELECT COUNT(*) AS n FROM tool_action_approvals").get() as { n: number }).n
        : 0;
      expect(approvals).toBe(0);
    } finally {
      db.close();
    }
  });
});
