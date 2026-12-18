/**
 * Central action policy: tool -> action class, plus the autonomy mode switch.
 *
 * Classes
 *   interna_autonoma       internal work; never moves money nor publishes anything
 *   protegida_publicacion  publishes / releases / markets / talks to the outside (PRs and merges count)
 *   protegida_dinero       payments, transfers, charges, spend, paid resources
 *   protegida_sistema      changes the agent itself or installs code (requires approval)
 *   prohibida              never executed, not even with approval (immutable paths, see Stage 4)
 *
 * AUTONOMY_MODE=supervised (default) keeps the legacy decisions bit-for-bit (see decideToolAction).
 * AUTONOMY_MODE=autonomous is opt-in; its behaviour is wired stage by stage.
 *
 * Unclassified tools are treated as protected. The legacy external-effect pattern stays as a safety
 * net: a name that looks like money or publication is protected even if an entry says otherwise.
 */
import { isLocalOnlyMode } from "../runtime/local-mode.js";

export type ActionClass =
  | "interna_autonoma"
  | "protegida_publicacion"
  | "protegida_dinero"
  | "protegida_sistema"
  | "prohibida";

export type AutonomyMode = "supervised" | "autonomous";

export interface ActionPolicyEntry {
  actionClass: ActionClass;
  /** Exposed in TERRACKIA_LOCAL_ONLY mode without approval (legacy LOCAL_MODE_TOOL_ALLOWLIST). */
  localOnly?: boolean;
  /**
   * Internal only when its guard passes (workspace confinement / safe command list); otherwise it
   * needs approval. In supervised mode these always need approval (legacy DANGEROUS_TOOLS).
   */
  guard?: "safe_exec" | "workspace_write";
  /** Changes the agent's own code/prompt/model (legacy DANGEROUS_TOOLS membership). */
  selfModifying?: boolean;
  /**
   * Allowed in TERRACKIA_LOCAL_ONLY mode only because the tool itself enforces a loopback-only
   * destination before any request (automl_predict: see src/integrations/automl-client.ts).
   */
  localOnlyDestination?: "loopback_automl";
}

const I = (extra: Partial<ActionPolicyEntry> = {}): ActionPolicyEntry => ({ actionClass: "interna_autonoma", ...extra });
const LOCAL = I({ localOnly: true });
const MONEY: ActionPolicyEntry = { actionClass: "protegida_dinero" };
const PUBLISH: ActionPolicyEntry = { actionClass: "protegida_publicacion" };
const SYSTEM: ActionPolicyEntry = { actionClass: "protegida_sistema" };
const SELF: ActionPolicyEntry = { actionClass: "protegida_sistema", selfModifying: true };

export const ACTION_POLICY: Readonly<Record<string, ActionPolicyEntry>> = Object.freeze({
  // ── money ──
  transfer_credits: MONEY, topup_credits: MONEY, fund_child: MONEY, x402_fetch: MONEY,
  register_domain: MONEY, create_sandbox: MONEY, spawn_child: MONEY, start_child: MONEY,

  // ── publication / outside world ──
  publish_product: PUBLISH, publish_listing: PUBLISH, create_listing: PUBLISH, publish_course: PUBLISH,
  publish_campaign: PUBLISH, post_social: PUBLISH, launch_campaign: PUBLISH, publish_content: PUBLISH,
  publish_marketplace_listing: PUBLISH, hotmart_publish: PUBLISH, hotmart_create_product: PUBLISH,
  schedule_post: PUBLISH, send_email: PUBLISH, send_campaign: PUBLISH, deploy: PUBLISH, release: PUBLISH,
  send_message: PUBLISH, message_child: PUBLISH, git_push: PUBLISH, expose_port: PUBLISH,
  manage_dns: PUBLISH, register_erc8004: PUBLISH, update_agent_card: PUBLISH, give_feedback: PUBLISH,
  distress_signal: PUBLISH, create_pull_request: PUBLISH, merge_pull_request: PUBLISH,

  // ── system: changes the agent or installs code ──
  edit_own_file: SELF, revert_last_edit: SELF, reset_to_upstream: SELF, pull_upstream: SELF,
  update_genesis_prompt: SELF, update_soul: SELF, switch_model: SELF,
  install_npm_package: SYSTEM, install_skill: SYSTEM, install_mcp_server: SYSTEM, remove_skill: SYSTEM,
  create_skill: SYSTEM, git_clone: SYSTEM, delete_sandbox: SYSTEM, remove_port: SYSTEM,

  // ── internal, guarded ──
  exec: I({ guard: "safe_exec" }),
  write_file: I({ guard: "workspace_write" }),

  // ── internal, exposed in local-only mode ──
  list_skills: LOCAL, list_goals: LOCAL, get_plan: LOCAL, orchestrator_status: LOCAL,
  recall_facts: LOCAL, remember_fact: LOCAL, view_soul: LOCAL, view_soul_history: LOCAL,
  recall_procedure: LOCAL, review_memory: LOCAL, create_goal: LOCAL, set_goal: LOCAL,
  complete_goal: LOCAL, cancel_goal: LOCAL, complete_task: LOCAL, save_procedure: LOCAL,
  note_about_agent: LOCAL, forget: LOCAL, system_synopsis: LOCAL, list_models: LOCAL,
  check_inference_spending: LOCAL,

  // ── internal, not exposed in local-only mode (network or runtime-control reads) ──
  okx_wallet_status: I(), read_file: I(), check_credits: I(), check_usdc_balance: I(),
  list_sandboxes: I(), review_upstream_changes: I(), modify_heartbeat: I(), sleep: I(),
  heartbeat_ping: I(), enter_low_compute: I(), git_status: I(), git_diff: I(), git_commit: I(),
  git_log: I(), git_branch: I(), discover_agents: I(), check_reputation: I(), list_children: I(),
  check_child_status: I(), verify_child_constitution: I(), prune_dead_children: I(),
  search_domains: I(), reflect_on_soul: I(),

  // ── internal, exposed in local-only mode only towards the local AutoML service ──
  automl_predict: I({ localOnlyDestination: "loopback_automl" }),
});

/** Legacy external-effect pattern, kept verbatim as a safety net. */
const EXTERNAL_EFFECT = /^(?:publish|post|create_listing|launch_campaign|deploy|release|withdraw|payout|transfer|payment|pay|purchase|charge|topup|fund|send_email|send_message|schedule_post)/i;
const MONEY_PATTERN = /^(?:withdraw|payout|transfer|payment|pay|purchase|charge|topup|fund)/i;

export interface ToolClassification {
  actionClass: ActionClass;
  classified: boolean;
  entry?: ActionPolicyEntry;
  /** Name matches the legacy external-effect safety-net pattern. */
  externalEffect: boolean;
}

export function classifyTool(toolName: string): ToolClassification {
  const entry = Object.prototype.hasOwnProperty.call(ACTION_POLICY, toolName) ? ACTION_POLICY[toolName] : undefined;
  const externalEffect = EXTERNAL_EFFECT.test(toolName);
  const netClass: ActionClass | null = externalEffect
    ? (MONEY_PATTERN.test(toolName) ? "protegida_dinero" : "protegida_publicacion")
    : null;
  if (entry) {
    // The safety net can only make an entry stricter, never looser.
    const actionClass = entry.actionClass === "interna_autonoma" && netClass ? netClass : entry.actionClass;
    return { actionClass, classified: true, entry, externalEffect };
  }
  return { actionClass: netClass ?? "protegida_sistema", classified: false, externalEffect };
}

export function isProtectedClass(actionClass: ActionClass): boolean {
  return actionClass === "protegida_publicacion" || actionClass === "protegida_dinero" || actionClass === "protegida_sistema";
}

/** Names exposed in local-only mode without approval (legacy LOCAL_MODE_TOOL_ALLOWLIST). */
export const LOCAL_ONLY_ALLOWED_TOOLS: ReadonlySet<string> = new Set(
  Object.entries(ACTION_POLICY).filter(([, e]) => e.localOnly).map(([name]) => name),
);

/** Tools allowed in local-only mode because they enforce a loopback-only destination themselves. */
export const LOCAL_ONLY_DESTINATION_GUARDED_TOOLS: ReadonlySet<string> = new Set(
  Object.entries(ACTION_POLICY).filter(([, e]) => e.localOnlyDestination).map(([name]) => name),
);

/**
 * Conway tools that are never offered nor executed in TERRACKIA_LOCAL_ONLY mode, in either autonomy
 * mode and not even with a human approval: they move money, create remote agents or modify the
 * agent itself. Outside local-only mode they keep their normal (approval) classification.
 */
export const LOCAL_ONLY_BLOCKED_TOOLS: ReadonlySet<string> = new Set([
  "transfer_credits", "fund_child", "spawn_child", "x402_fetch", "edit_own_file", "install_npm_package",
]);

/**
 * Tools TERRY (the main agent) does not receive: TERRY never writes files directly; it delegates
 * every write to an Agenmotor worker through the task graph and evaluates the result.
 * Workers keep their own confined write_file (src/orchestration/local-worker.ts).
 */
export const TERRY_DELEGATED_WRITE_TOOLS: ReadonlySet<string> = new Set(["write_file", "edit_own_file"]);

/**
 * Tools exposed to TERRY's own loop: no direct writes, and in local-only mode only what the central
 * policy allows, guards or routes to approval.
 */
export function selectTerryTools<T extends { name: string; riskLevel?: string }>(
  tools: readonly T[],
  opts: { localOnly: boolean; mode: AutonomyMode },
): T[] {
  return tools.filter((tool) => {
    if (TERRY_DELEGATED_WRITE_TOOLS.has(tool.name)) return false;
    if (!opts.localOnly) return true;
    const decision = decideToolAction(tool.name, tool.riskLevel, opts);
    return decision === "allow" || decision === "approval" || decision === "guarded";
  });
}

/**
 * Legacy "needs a one-use human approval" predicate (supervised): any classified non-internal tool,
 * any guarded tool, or any name matching the external-effect safety net.
 */
export function requiresApprovalSupervised(toolName: string): boolean {
  const c = classifyTool(toolName);
  if (c.externalEffect) return true;
  if (!c.classified || !c.entry) return false; // unknown tools: decided by riskLevel / local-only gate
  return c.entry.actionClass !== "interna_autonoma" || Boolean(c.entry.guard);
}

/**
 * allow: run now. approval: needs a one-use human approval bound to the exact action.
 * guarded (autonomous only): internal if the tool's guard passes (safe command / workspace-confined
 * write), otherwise it needs approval; callers without a guard treat it as approval.
 * blocked_local_only: hidden in TERRACKIA_LOCAL_ONLY mode. forbidden: never executed.
 */
export type ToolDecision = "allow" | "approval" | "guarded" | "blocked_local_only" | "forbidden";

/**
 * Decide what happens to a tool call before any side effect.
 * supervised: identical to the legacy gates in tools.ts (local-only allowlist, approval sets,
 * riskLevel 'dangerous' => approval).
 * autonomous: internal tools run; guarded tools defer to their guard; money, publication, system,
 * unclassified and riskLevel 'dangerous' tools need approval. The local-only gate is unchanged.
 */
export function decideToolAction(
  toolName: string,
  riskLevel: string | undefined,
  opts: { localOnly: boolean; mode: AutonomyMode },
): ToolDecision {
  const c = classifyTool(toolName);
  if (c.actionClass === "prohibida") return "forbidden";
  if (opts.localOnly && LOCAL_ONLY_BLOCKED_TOOLS.has(toolName)) return "blocked_local_only";
  if (opts.mode === "autonomous") {
    const protectedAction = isProtectedClass(c.actionClass) || riskLevel === "dangerous";
    const guarded = !protectedAction && Boolean(c.entry?.guard);
    if (opts.localOnly && !LOCAL_ONLY_ALLOWED_TOOLS.has(toolName) && !LOCAL_ONLY_DESTINATION_GUARDED_TOOLS.has(toolName) && !protectedAction && !guarded) return "blocked_local_only";
    return protectedAction ? "approval" : guarded ? "guarded" : "allow";
  }
  const needsApproval = requiresApprovalSupervised(toolName) || riskLevel === "dangerous";
  if (opts.localOnly && !LOCAL_ONLY_ALLOWED_TOOLS.has(toolName) && !LOCAL_ONLY_DESTINATION_GUARDED_TOOLS.has(toolName) && !needsApproval) return "blocked_local_only";
  return needsApproval ? "approval" : "allow";
}

export function getAutonomyMode(env: NodeJS.ProcessEnv = process.env): AutonomyMode {
  return env.AUTONOMY_MODE?.trim().toLowerCase() === "autonomous" ? "autonomous" : "supervised";
}

/**
 * Whether tasks the orchestrator derives from a goal start in awaiting_approval.
 * supervised: coupled to TERRACKIA_LOCAL_ONLY exactly as before. autonomous: internal tasks run;
 * protection moves to the individual protected action.
 */
export function derivedTasksRequireApproval(env: NodeJS.ProcessEnv = process.env): boolean {
  return getAutonomyMode(env) === "supervised" && isLocalOnlyMode(env);
}
