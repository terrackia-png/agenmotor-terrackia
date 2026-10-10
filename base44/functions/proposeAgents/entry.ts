import { createClientFromRequest } from "npm:@base44/sdk@0.8.52";

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "No autorizado" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Acceso restringido a administradores" }, { status: 403 });

    // Review existing agents and recent findings to propose new agents that fill gaps
    const { items: agents } = await base44.entities.Agent.filter(
      {},
      { limit: 50, fields: ["name", "topic", "agent_type", "description"] }
    );
    const { items: findings } = await base44.entities.Finding.filter(
      {},
      { sort: "-created_date", limit: 10, fields: ["title", "summary", "agent_name"] }
    );

    const agentsText = agents.map((a) => `- ${a.name} (${a.agent_type || "research"}): ${a.topic}`).join("\n");
    const findingsText = findings.map((f) => `- ${f.title}`).join("\n");

    const prompt = [
      "Eres un meta-agente de Terrackia, una fábrica de agentes autónomos. Tu tarea es proponer NUEVOS agentes",
      "que complementen los existentes y cubran áreas no atendidas.",
      "",
      "AGENTES EXISTENTES:",
      agentsText || "(ninguno)",
      "",
      "HALLAZGOS RECIENTES:",
      findingsText || "(ninguno)",
      "",
      "REGLAS DE SEGURIDAD: Los agentes propuestos NUNCA pueden tener permisos financieros, de pago, ni de escritura externa.",
      "Solo pueden investigar, proponer y crear registros internos. No pueden modificar reglas de seguridad ni elevar permisos.",
      "",
      "Propón hasta 5 nuevos agentes. Para cada uno: name, description, agent_type (research/business_discovery/product_lab/monetization/monitoring),",
      "topic, keywords, sources, system_prompt, tools (herramientas autorizadas), limits (límites de actuación).",
      "Cada agente debe tener un propósito claro y no duplicar los existentes.",
    ].join("\n");

    const result = await base44.asServiceRole.integrations.Core.InvokeLLM({
      prompt,
      add_context_from_internet: true,
      response_json_schema: {
        type: "object",
        properties: {
          proposals: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                description: { type: "string" },
                agent_type: { type: "string", enum: ["research", "business_discovery", "product_lab", "monetization", "monitoring"] },
                topic: { type: "string" },
                keywords: { type: "string" },
                sources: { type: "string" },
                system_prompt: { type: "string" },
                tools: { type: "string" },
                limits: { type: "string" },
                rationale: { type: "string" },
              },
              required: ["name", "agent_type", "topic"],
            },
          },
        },
        required: ["proposals"],
      },
    });

    const proposals = Array.isArray(result?.proposals) ? result.proposals : [];
    let created = 0;

    for (const p of proposals.slice(0, 5)) {
      const agentType = ["research", "business_discovery", "product_lab", "monetization", "monitoring"].includes(p.agent_type)
        ? p.agent_type : "research";
      const agent = await base44.entities.Agent.create({
        name: String(p.name || "Agente propuesto").slice(0, 200),
        description: String(p.description || "").slice(0, 1000),
        agent_type: agentType,
        topic: String(p.topic || "").slice(0, 500),
        keywords: String(p.keywords || "").slice(0, 500),
        sources: String(p.sources || "").slice(0, 500),
        system_prompt: String(p.system_prompt || "").slice(0, 2000),
        tools: String(p.tools || "Investigación web de solo lectura").slice(0, 500),
        limits: String(p.limits || "Solo lectura. Sin pagos ni decisiones financieras.").slice(0, 500),
        schedule: "daily",
        status: "paused",
        proposed: true,
        max_findings_per_run: 10,
      });

      await base44.entities.Approval.create({
        entity_type: "agent",
        entity_id: agent.id,
        entity_name: agent.name,
        request_type: "Incorporar nuevo agente",
        description: String(p.rationale || p.description || "").slice(0, 1000),
        risk_level: "medium",
        status: "pending",
        requested_by: "proposeAgents",
      });
      created++;
    }

    return Response.json({ proposed: created });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}