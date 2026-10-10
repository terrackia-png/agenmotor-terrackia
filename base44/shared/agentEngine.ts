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
                validation_status: { type: "string", enum: ["verified", "hypothesis", "unverified"] },
                evidence: { type: "string" },
                requires_approval: { type: "boolean" },
              },
              required: ["title", "summary", "severity", "validation_status"],
            },
          },
        },
        required: ["findings"],
      },
    });

    const now = new Date().toISOString();
    const rawFindings = Array.isArray(result?.findings) ? result.findings : [];
    const findings = rawFindings.slice(0, maxFindings).map((f) => {
      const requiresApproval = f.requires_approval === true;
      const validStatus = ["verified", "hypothesis", "unverified"].includes(f.validation_status)
        ? f.validation_status
        : "unverified";
      return {
        agent_id: agent.id,
        agent_name: agent.name,
        title: String(f.title || "Hallazgo sin título").slice(0, 300),
        summary: String(f.summary || "").slice(0, 2000),
        source_url: String(f.source_url || "").slice(0, 500),
        severity: ["info", "warning", "critical"].includes(f.severity) ? f.severity : "info",
        validation_status: validStatus,
        evidence: String(f.evidence || "").slice(0, 2000),
        consulted_at: now,
        requires_approval: requiresApproval,
        approval_status: requiresApproval ? "pending" : null,
      };
    });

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
  const today = new Date().toISOString().slice(0, 10);
  const lines = [
    `Eres un agente autónomo de investigación y monitoreo llamado "${agent.name}".`,
    agent.description ? `Descripción: ${agent.description}` : "",
    `Misión: investigar y monitorear el siguiente tema:`,
    `TEMA: ${agent.topic}`,
    agent.keywords ? `PALABRAS CLAVE: ${agent.keywords}` : "",
    agent.sources ? `FUENTES DE INTERÉS: ${agent.sources}` : "",
    agent.system_prompt ? `INSTRUCCIONES ESPECIALES: ${agent.system_prompt}` : "",
    `Fecha de consulta: ${today}`,
    "",
    `REGLAS DE SEGURIDAD (obligatorias):`,
    `- Eres un agente de SOLO LECTURA. No puedes realizar pagos, retiros, transferencias, contratar servicios, endeudarte ni modificar permisos o reglas de seguridad.`,
    `- No puedes tomar decisiones financieras, legales ni tributarias. Si un hallazgo implica una decisión de ese tipo, márcalo con requires_approval=true para revisión humana.`,
    `- No inventes información, URLs, fechas ni datos. Si no encuentras una fuente verificable, marca validation_status="hypothesis" y deja source_url vacío.`,
    "",
    `Busca en la web información reciente y relevante sobre este tema. Identifica hallazgos clave,`,
    `desarrollos, alertas o cambios notables. Para cada hallazgo proporciona:`,
    `- title: un titular conciso`,
    `- summary: análisis de 2-3 oraciones sobre qué se encontró y por qué importa`,
    `- source_url: la URL oficial donde se encontró la información (verificada; vacío si no hay)`,
    `- severity: "info" para actualizaciones rutinarias, "warning" para cambios notables, "critical" para alertas urgentes`,
    `- validation_status: "verified" si proviene de una fuente oficial con URL; "hypothesis" si es inferencia o proyección sin fuente directa; "unverified" si la fuente no es oficial`,
    `- evidence: cita textual o dato concreto extraído de la fuente que respalda el hallazgo (vacío si no hay)`,
    `- requires_approval: true si el hallazgo sugiere una decisión financiera, legal, tributaria o una acción externa sensible que requiere aprobación humana; false en caso contrario`,
    "",
    `Devuelve hasta ${maxFindings} hallazgos priorizados por importancia. Distingue claramente los datos verificados de las hipótesis.`,
    `Si no encuentras nada relevante, devuelve una lista vacía.`,
  ];
  return lines.filter(Boolean).join("\n");
}