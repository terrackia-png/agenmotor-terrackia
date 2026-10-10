import { createClientFromRequest } from "npm:@base44/sdk@0.8.52";
import { executeAgent } from "../../shared/agentEngine.ts";

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "No autorizado" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Acceso restringido a administradores" }, { status: 403 });

    const { items: agents } = await base44.entities.Agent.filter(
      { status: "active", proposed: { $ne: true } },
      { limit: 50, fields: ["id", "name", "topic", "keywords", "sources", "system_prompt", "max_findings_per_run", "description", "agent_type", "tools", "limits"] }
    );

    const results = [];
    // Sequential execution respects rate limits and keeps a clear audit trail.
    for (const agent of agents) {
      const result = await executeAgent(base44, agent, "batch");
      results.push(result);
    }

    return Response.json({ total: agents.length, results });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}