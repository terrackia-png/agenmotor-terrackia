import { afterEach, describe, expect, it, vi } from "vitest";
import { createBuiltinTools } from "../agent/tools.js";
import {
  ACTION_POLICY,
  LOCAL_ONLY_BLOCKED_TOOLS,
  classifyTool,
  decideToolAction,
  derivedTasksRequireApproval,
  getAutonomyMode,
} from "../agent/action-policy.js";
import { LOCAL_MODE_TOOL_ALLOWLIST, requiresHumanApproval } from "../agent/tool-authorization.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

// ─── Frozen copy of the pre-registry decision logic (commit 9a042f2) ───────────────────────────
// tool-authorization.ts sets + regex, and the gates in tools.ts (executeTool / protectDirectToolExecution).
const LEGACY_HUMAN = new Set([
  "transfer_credits", "topup_credits", "fund_child", "x402_fetch",
  "expose_port", "remove_port", "register_domain", "manage_dns",
  "git_push", "send_message", "message_child", "update_agent_card",
  "give_feedback", "register_erc8004", "create_sandbox",
  "install_npm_package", "install_mcp_server", "install_skill", "remove_skill",
  "spawn_child", "start_child", "delete_sandbox", "git_clone",
  "publish_product", "publish_listing", "create_listing", "publish_course",
  "publish_campaign", "post_social", "launch_campaign", "publish_content",
  "publish_marketplace_listing", "hotmart_publish", "hotmart_create_product",
  "schedule_post", "send_email", "send_campaign", "deploy", "release",
]);
const LEGACY_LOCAL_ALLOW = new Set([
  "list_skills", "list_goals", "get_plan",
  "orchestrator_status", "recall_facts", "remember_fact",
  "view_soul", "view_soul_history", "recall_procedure",
  "review_memory", "create_goal", "set_goal", "complete_goal",
  "cancel_goal", "complete_task", "save_procedure", "note_about_agent",
  "forget", "system_synopsis", "list_models", "check_inference_spending",
]);
const LEGACY_DANGEROUS = new Set([
  "exec", "write_file", "edit_own_file", "revert_last_edit", "reset_to_upstream",
  "pull_upstream", "update_genesis_prompt", "update_soul", "switch_model",
]);
const legacyRequiresHumanApproval = (name: string) =>
  /^(?:publish|post|create_listing|launch_campaign|deploy|release|withdraw|payout|transfer|payment|pay|purchase|charge|topup|fund|send_email|send_message|schedule_post)/i.test(name)
  || LEGACY_HUMAN.has(name) || LEGACY_DANGEROUS.has(name);
function legacyDecision(name: string, riskLevel: string, localOnly: boolean): "blocked_local_only" | "approval" | "allow" {
  if (localOnly && !LEGACY_LOCAL_ALLOW.has(name) && !legacyRequiresHumanApproval(name) && riskLevel !== "dangerous") return "blocked_local_only";
  if (legacyRequiresHumanApproval(name) || riskLevel === "dangerous") return "approval";
  return "allow";
}

const builtin = createBuiltinTools("sbx");

describe("action policy registry", () => {
  it("classifies every built-in tool explicitly", () => {
    expect(builtin.length).toBeGreaterThanOrEqual(40); // E7: 79 - 8 (g3) - 10 (g4) - 4 (g6) - 4 (g7) - 1 (g8) - 5 (g9) - 7 (g10)
    const unclassified = builtin.map((t) => t.name).filter((name) => !classifyTool(name).classified);
    expect(unclassified).toEqual([]);
  });

  it("treats an unclassified tool as protected (never internal)", () => {
    const c = classifyTool("brand_new_tool");
    expect(c.classified).toBe(false);
    expect(c.actionClass).toBe("protegida_sistema");
  });

  it.each([
    ["pay_invoice", "protegida_dinero"], ["withdraw_funds", "protegida_dinero"], ["purchase_ads", "protegida_dinero"],
    ["publish_ebook", "protegida_publicacion"], ["post_tweet", "protegida_publicacion"], ["release_v2", "protegida_publicacion"],
  ])("unclassified %s that looks like money/publication is classified %s by the safety-net pattern", (name, cls) => {
    expect(classifyTool(name)).toMatchObject({ classified: false, actionClass: cls });
  });

  it.each([
    "transfer_credits", "topup_credits", "fund_child", "x402_fetch", "register_domain",
    "create_sandbox", "spawn_child", "start_child",
  ])("%s is protegida_dinero", (name) => {
    expect(classifyTool(name).actionClass).toBe("protegida_dinero");
  });

  it.each([
    "publish_product", "create_listing", "launch_campaign", "post_social", "send_message", "git_push",
    "expose_port", "register_erc8004", "update_agent_card", "give_feedback",
  ])("%s is protegida_publicacion", (name) => {
    expect(classifyTool(name).actionClass).toBe("protegida_publicacion");
  });

  it.each([
    "edit_own_file", "update_genesis_prompt", "update_soul", "pull_upstream", "reset_to_upstream",
    "switch_model", "install_npm_package", "install_skill", "install_mcp_server", "git_clone",
  ])("%s is protegida_sistema", (name) => {
    expect(classifyTool(name).actionClass).toBe("protegida_sistema");
  });

  it("no registry entry claims a class outside the five allowed", () => {
    const allowed = new Set(["interna_autonoma", "protegida_publicacion", "protegida_dinero", "protegida_sistema", "prohibida"]);
    for (const [name, entry] of Object.entries(ACTION_POLICY)) expect(allowed.has(entry.actionClass), name).toBe(true);
  });
});

describe("supervised decisions are identical to the legacy logic", () => {
  const names = [
    ...builtin.map((t) => [t.name, t.riskLevel] as const),
    ...[...LEGACY_HUMAN].map((n) => [n, "caution"] as const),
    ...["brand_new_tool", "pay_invoice", "publish_ebook", "transferAll", "list_things"].flatMap((n) =>
      (["safe", "caution", "dangerous"] as const).map((r) => [n, r] as const)),
  ];
  it.each([true, false])("localOnly=%s: every tool gets the same decision", (localOnly) => {
    const diffs = names
      .map(([name, risk]) => ({ name, risk, legacy: legacyDecision(name, risk, localOnly), now: decideToolAction(name, risk, { localOnly, mode: "supervised" }) }))
      .filter((d) => d.legacy !== d.now);
    // Intended differences: (E2.3) in local-only mode the six Conway tools are blocked outright;
    // automl_predict is allowed in local-only mode, its client then enforces a loopback-only destination.
    const unexpected = diffs.filter((d) => !(localOnly && LOCAL_ONLY_BLOCKED_TOOLS.has(d.name) && d.now === "blocked_local_only"))
      .filter((d) => !(localOnly && d.name === "automl_predict" && d.legacy === "blocked_local_only" && d.now === "allow"));
    expect(unexpected).toEqual([]);
  });

  it("the compatibility exports still answer like before", () => {
    // Every call site ORs requiresHumanApproval with riskLevel === "dangerous"; the registry now also
    // names the two built-ins that were protected only through that riskLevel (stricter, same outcome).
    const dangerousBuiltins = new Set(builtin.filter((t) => t.riskLevel === "dangerous").map((t) => t.name));
    for (const [name] of names) {
      const legacy = legacyRequiresHumanApproval(name);
      if (legacy) expect(requiresHumanApproval(name), name).toBe(true);
      else expect(requiresHumanApproval(name) === false || dangerousBuiltins.has(name), name).toBe(true);
    }
    expect(builtin.filter((t) => requiresHumanApproval(t.name) !== legacyRequiresHumanApproval(t.name)).map((t) => t.name).sort())
      .toEqual(["create_skill"]); // E7: distress_signal retired
    expect([...LOCAL_MODE_TOOL_ALLOWLIST].sort()).toEqual([...LEGACY_LOCAL_ALLOW].sort());
  });
});

describe("AUTONOMY_MODE", () => {
  it("defaults to supervised", () => {
    vi.stubEnv("AUTONOMY_MODE", "");
    expect(getAutonomyMode()).toBe("supervised");
    expect(getAutonomyMode({})).toBe("supervised");
  });

  it("accepts autonomous explicitly", () => {
    expect(getAutonomyMode({ AUTONOMY_MODE: "autonomous" })).toBe("autonomous");
    expect(getAutonomyMode({ AUTONOMY_MODE: " Autonomous " })).toBe("autonomous");
  });

  it.each(["yes", "auto", "1", "true"])("falls back to supervised on unknown value %s", (value) => {
    expect(getAutonomyMode({ AUTONOMY_MODE: value })).toBe("supervised");
  });

  it("derived-task approval: supervised keeps the TERRACKIA_LOCAL_ONLY coupling; autonomous drops it", () => {
    expect(derivedTasksRequireApproval({ TERRACKIA_LOCAL_ONLY: "true" })).toBe(true);
    expect(derivedTasksRequireApproval({ TERRACKIA_LOCAL_ONLY: "false" })).toBe(false);
    expect(derivedTasksRequireApproval({ TERRACKIA_LOCAL_ONLY: "true", AUTONOMY_MODE: "autonomous" })).toBe(false);
  });
});
