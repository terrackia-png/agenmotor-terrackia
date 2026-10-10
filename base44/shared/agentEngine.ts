// Core autonomous agent execution engine — shared by runAgent and runAllAgents.
// SECURITY BY DESIGN:
//   - Read-only external research (web search via InvokeLLM). No writes to external systems.
//   - Bounded output: max 20 findings per run, enforced regardless of agent config.
//   - Full audit logging: every run creates an ExecutionLog record.
//   - No payment, withdrawal, or financial capability — none is wired, none can be invoked.

export async function executeAgent(base44, agent, triggeredBy = "manual") {
  const log = await base44.entities.ExecutionLog.create({
    agent_id: agent.id,
    agent_name: agent.name,
    status: "running",
    started_at: new Date().toISOString(),
    triggered_by: triggeredBy,
    findings_generated: 0,
  });

  try {
    // Hard ceiling: never more than 20 findings per run, regardless of config.
    const maxFindings = Math.min(Math.max(agent.max_findings_per_run || 10, 1), 20);

    const prompt = buildResearchPrompt(agent, maxFindings);

    const result = await base44.asServiceRole.integrations.Core.InvokeLLM({
      prompt,
      add_context_from_internet: true,
      response_json_schema: {
        type: "object",
        properties: {
          findings: {
            type: "array",
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                summary: { type: "string" },
                source_url: { type: "string" },
                severity: { type: "string", enum: ["info", "warning", "critical"] },
              },
              required: ["title", "summary", "severity"],
            },
          },
        },
        required: ["findings"],
      },
    });

    const rawFindings = Array.isArray(result?.findings) ? result.findings : [];
    const findings = rawFindings.slice(0, maxFindings).map((f) => ({
      agent_id: agent.id,
      agent_name: agent.name,
      title: String(f.title || "Hallazgo sin título").slice(0, 300),
      summary: String(f.summary || "").slice(0, 2000),
      source_url: String(f.source_url || "").slice(0, 500),
      severity: ["info", "warning", "critical"].includes(f.severity) ? f.severity : "info",
    }));

    if (findings.length > 0) {
      await base44.entities.Finding.bulkCreate(findings);
    }

    await base44.entities.ExecutionLog.update(log.id, {
      status: "success",
      finished_at: new Date().toISOString(),
      findings_generated: findings.length,
    });

    await base44.entities.Agent.update(agent.id, {
      last_run: new Date().toISOString(),
    });

    return { agent_id: agent.id, agent_name: agent.name, status: "success", findings: findings.length };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 500);
    await base44.entities.ExecutionLog.update(log.id, {
      status: "error",
      finished_at: new Date().toISOString(),
      error_message: message,
    });
    return { agent_id: agent.id, agent_name: agent.name, status: "error", error: message };
  }
}

function buildResearchPrompt(agent, maxFindings) {
  const lines = [
    `Eres un agente autónomo de investigación y monitoreo llamado "${agent.name}".`,
    agent.description ? `Descripción: ${agent.description}` : "",
    `Misión: investigar y monitorear el siguiente tema:`,
    `TEMA: ${agent.topic}`,
    agent.keywords ? `PALABRAS CLAVE: ${agent.keywords}` : "",
    agent.sources ? `FUENTES DE INTERÉS: ${agent.sources}` : "",
    agent.system_prompt ? `INSTRUCCIONES ESPECIALES: ${agent.system_prompt}` : "",
    "",
    `Busca en la web información reciente y relevante sobre este tema. Identifica hallazgos clave,`,
    `desarrollos, alertas o cambios notables. Para cada hallazgo proporciona:`,
    `- title: un titular conciso`,
    `- summary: análisis de 2-3 oraciones sobre qué se encontró y por qué importa`,
    `- source_url: la URL donde se encontró la información (si está disponible)`,
    `- severity: "info" para actualizaciones rutinarias, "warning" para cambios notables, "critical" para alertas urgentes`,
    "",
    `Devuelve hasta ${maxFindings} hallazgos priorizados por importancia. Enfócate en inteligencia accionable.`,
    `No inventes información. Si no encuentras nada relevante, devuelve una lista vacía.`,
  ];
  return lines.filter(Boolean).join("\n");
}