import { createClientFromRequest } from "npm:@base44/sdk@0.8.52";
import { executeAgent } from "../../shared/agentEngine.ts";

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "No autorizado" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Acceso restringido a administradores" }, { status: 403 });

    const body = await req.json();
    const { agent_id } = body;
    if (!agent_id) return Response.json({ error: "agent_id requerido" }, { status: 400 });

    const agent = await base44.entities.Agent.get(agent_id);
    if (!agent) return Response.json({ error: "Agente no encontrado" }, { status: 404 });
    if (agent.agent_type !== "business_discovery")
      return Response.json({ error: "El agente no es de tipo business_discovery" }, { status: 400 });

    const result = await executeAgent(base44, agent, "manual");
    return Response.json(result);
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}