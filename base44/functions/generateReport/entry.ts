import { createClientFromRequest } from "npm:@base44/sdk@0.8.52";

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "No autorizado" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Acceso restringido a administradores" }, { status: 403 });

    const body = await req.json();
    const { agent_id, period } = body;
    if (!agent_id) return Response.json({ error: "agent_id requerido" }, { status: 400 });

    const agent = await base44.entities.Agent.get(agent_id);
    if (!agent) return Response.json({ error: "Agente no encontrado" }, { status: 404 });

    const { items: findings } = await base44.entities.Finding.filter(
      { agent_id },
      { sort: "-created_date", limit: 50, fields: ["title", "summary", "source_url", "severity"] }
    );

    if (findings.length === 0) {
      return Response.json({ error: "No hay hallazgos para generar un reporte" }, { status: 400 });
    }

    const findingsText = findings
      .map((f, i) =>
        `${i + 1}. [${f.severity}] ${f.title}\n   ${f.summary}${f.source_url ? `\n   Fuente: ${f.source_url}` : ""}`
      )
      .join("\n\n");

    const prompt = [
      `Eres un analista experto. Genera un reporte ejecutivo de monitoreo basado en los siguientes hallazgos`,
      `del agente "${agent.name}" (tema: ${agent.topic}).`,
      period ? `Período: ${period}` : "",
      "",
      "HALLAZGOS:",
      findingsText,
      "",
      "Genera un reporte estructurado en Markdown con:",
      "1. Un título claro",
      "2. Resumen ejecutivo (2-3 párrafos)",
      "3. Hallazgos clave organizados por severidad",
      "4. Tendencias observadas",
      "5. Recomendaciones accionables",
      "",
      "Devuelve solo el contenido del reporte en Markdown.",
    ].filter(Boolean).join("\n");

    const reportContent = await base44.asServiceRole.integrations.Core.InvokeLLM({ prompt });

    const report = await base44.entities.Report.create({
      title: `Reporte de monitoreo — ${agent.name}`,
      agent_id,
      agent_name: agent.name,
      period: period || "Acumulado",
      content: reportContent,
      status: "draft",
    });

    return Response.json({ success: true, report });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}