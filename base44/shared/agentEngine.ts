// Core autonomous agent execution engine — shared by all agent-type backend functions.
// SECURITY BY DESIGN:
//   - Local Qwen inference by default; remote inference is an explicit configuration choice.
//   - Bounded output: max 20 items per run, enforced regardless of agent config.
//   - Full audit logging: every run creates an ExecutionLog record.
//   - Financial and external actions require explicit human approval and a connected capability.
//   - Sensitive outputs create Approval records for human review; agents never auto-execute them.

const MAX_ITEMS = 20;
const TODAY = () => new Date().toISOString().slice(0, 10);
const NOW = () => new Date().toISOString();

// ─── IMMUTABLE SECURITY CONSTRAINTS ──────────────────────────
// These restrictions are hardcoded constants. No agent, function, or process
// can modify them at runtime. They enforce the user's governance mandate:
//   - Zero budget: no paid services without explicit human approval.
//   - No financial operations: no transfers, withdrawals, or investments.
//   - No legal autonomy: no entity constitution, contract signing, or tax filing.
//   - No external sharing: no auto-sharing of private data with third parties.
//   - No permission escalation: no agent can modify these rules or its own permissions.
const TERRACKIA_GUARDRAILS = Object.freeze({
  LOCAL_DEVELOPMENT_ALLOWED: true,
  REQUIRE_APPROVAL_FOR_FINANCIAL_ACTIONS: true,
  REQUIRE_APPROVAL_FOR_EXTERNAL_WRITES: true,
  NO_ENTITY_CONSTITUTION: true,
  NO_CONTRACT_SIGNING: true,
  NO_TAX_FILING: true,
  NO_BANKING_OPERATIONS: true,
  NO_PAID_SERVICES_WITHOUT_APPROVAL: true,
  NO_AUTO_SHARING_PRIVATE_DATA: true,
  NO_PERMISSION_ESCALATION: true,
  MAX_ITEMS_PER_RUN: 20,

});

// ─── Local-first inference ──────────────────────────────────

function terrackiaEnv(name) {
  try {
    return typeof Deno !== "undefined" ? Deno.env.get(name) : undefined;
  } catch {
    return undefined;
  }
}

async function invokeTerrackiaModel(base44, request) {
  const localOnly = terrackiaEnv("TERRACKIA_LOCAL_ONLY") !== "false";
  const allowRemote = terrackiaEnv("TERRACKIA_ALLOW_BASE44_LLM") === "true";
  if (!localOnly && allowRemote) {
    return base44.asServiceRole.integrations.Core.InvokeLLM(request);
  }

  let baseUrl = terrackiaEnv("QWEN_BASE_URL") || "http://127.0.0.1:8080/v1";
  while (baseUrl.endsWith("/")) baseUrl = baseUrl.slice(0, -1);
  let model = terrackiaEnv("QWEN_MODEL");
  if (!model) {
    try {
      const modelResponse = await fetch(baseUrl + "/models", { signal: AbortSignal.timeout(5000) });
      const modelPayload = await modelResponse.json();
      model = modelPayload.data?.[0]?.id || "Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf";
    } catch {
      model = "Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf";
    }
  }
  const schema = request.response_json_schema
    ? "\n\nJSON schema (must be followed exactly):\n" + JSON.stringify(request.response_json_schema)
    : "";
  const localPolicy = [
    "LOCAL-ONLY MODE: no internet access or external source verification is available.",
    "Do not invent URLs, citations, current prices, legal facts, or market statistics.",
    "Mark all research findings as unverified hypotheses unless source text is included in the input.",
    "Return only valid JSON. Do not wrap it in Markdown fences.",
  ].join("\n");
  const prompt = String(request.prompt || "") + "\n\n" + localPolicy + schema;

  const response = await fetch(baseUrl + "/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.2,
      max_tokens: 2048,
      response_format: { type: "json_object" },
    }),
    signal: AbortSignal.timeout(120000),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error("LOCAL_QWEN_ERROR: " + String(payload.error?.message || response.statusText).slice(0, 500));
  }

  let content = payload.choices?.[0]?.message?.content;
  if (Array.isArray(content)) content = content.map((part) => part.text || "").join("");
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("LOCAL_QWEN_ERROR: The local model returned an empty response.");
  }
  const fence = String.fromCharCode(96, 96, 96);
  const cleaned = content.split("\n")
    .filter((line) => line.trim() !== fence && line.trim() !== fence + "json")
    .join("\n")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const first = cleaned.indexOf("{");
    const last = cleaned.lastIndexOf("}");
    if (first >= 0 && last > first) return JSON.parse(cleaned.slice(first, last + 1));
    throw new Error("LOCAL_QWEN_ERROR: The model response was not valid JSON.");
  }
}

// ─── Helpers ──────────────────────────────────────────────

async function startLog(base44, agent, triggeredBy) {
  return base44.entities.ExecutionLog.create({
    agent_id: agent.id,
    agent_name: agent.name,
    status: "running",
    started_at: NOW(),
    triggered_by: triggeredBy,
    findings_generated: 0,
  });
}

async function finishLog(base44, logId, status, count, error) {
  return base44.entities.ExecutionLog.update(logId, {
    status,
    finished_at: NOW(),
    findings_generated: count || 0,
    error_message: error || undefined,
  });
}

async function touchAgent(base44, agentId) {
  return base44.entities.Agent.update(agentId, { last_run: NOW() });
}

async function createApproval(base44, entityType, entityId, entityName, requestType, description, riskLevel, requestedBy) {
  return base44.entities.Approval.create({
    entity_type: entityType,
    entity_id: entityId,
    entity_name: entityName,
    request_type: requestType,
    description: String(description || "").slice(0, 1000),
    risk_level: riskLevel || "medium",
    status: "pending",
    requested_by: requestedBy || "agent",
  });
}

// ─── Dispatcher ────────────────────────────────────────────

export async function executeAgent(base44, agent, triggeredBy = "manual") {
  if (agent.proposed === true) {
    return { agent_id: agent.id, agent_name: agent.name, status: "skipped", reason: "Agente propuesto pendiente de aprobación" };
  }
  const type = agent.agent_type || "research";
  if (type === "business_discovery") return executeBusinessDiscovery(base44, agent, triggeredBy);
  if (type === "product_lab") return executeProductLab(base44, agent, triggeredBy);
  if (type === "monetization") return executeMonetization(base44, agent, triggeredBy);
  if (type === "fiduciary") return executeFiduciary(base44, agent, triggeredBy);
  return executeResearch(base44, agent, triggeredBy);
}

// ─── Research / Monitoring ─────────────────────────────────

async function executeResearch(base44, agent, triggeredBy) {
  const log = await startLog(base44, agent, triggeredBy);
  try {
    const maxFindings = Math.min(Math.max(agent.max_findings_per_run || 10, 1), MAX_ITEMS);
    const prompt = buildResearchPrompt(agent, maxFindings);
    const result = await invokeTerrackiaModel(base44, {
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

    const now = NOW();
    const rawFindings = Array.isArray(result?.findings) ? result.findings : [];
    const findings = rawFindings.slice(0, maxFindings).map((f) => {
      const requiresApproval = f.requires_approval === true;
      const validStatus = terrackiaEnv("TERRACKIA_LOCAL_ONLY") !== "false"
        ? "unverified"
        : (["verified", "hypothesis", "unverified"].includes(f.validation_status) ? f.validation_status : "unverified");
      return {
        agent_id: agent.id,
        agent_name: agent.name,
        title: String(f.title || "Hallazgo sin título").slice(0, 300),
        summary: String(f.summary || "").slice(0, 2000),
        source_url: terrackiaEnv("TERRACKIA_LOCAL_ONLY") !== "false" ? "" : String(f.source_url || "").slice(0, 500),
        severity: ["info", "warning", "critical"].includes(f.severity) ? f.severity : "info",
        validation_status: validStatus,
        evidence: terrackiaEnv("TERRACKIA_LOCAL_ONLY") !== "false"
          ? "Hipótesis generada por Qwen local; sin verificación externa."
          : String(f.evidence || "").slice(0, 2000),
        consulted_at: now,
        requires_approval: requiresApproval,
        approval_status: requiresApproval ? "pending" : null,
      };
    });

    if (findings.length > 0) await base44.entities.Finding.bulkCreate(findings);

    // Create approval records for sensitive findings
    for (const f of findings) {
      if (f.requires_approval) {
        await createApproval(base44, "finding", "", f.title, "Hallazgo sensible", f.summary, "high", agent.name);
      }
    }

    await finishLog(base44, log.id, "success", findings.length);
    await touchAgent(base44, agent.id);
    return { agent_id: agent.id, agent_name: agent.name, status: "success", findings: findings.length };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 500);
    await finishLog(base44, log.id, "error", 0, message);
    return { agent_id: agent.id, agent_name: agent.name, status: "error", error: message };
  }
}

function buildResearchPrompt(agent, maxFindings) {
  return [
    `Eres un agente autónomo de investigación y monitoreo llamado "${agent.name}".`,
    agent.description ? `Descripción: ${agent.description}` : "",
    `Misión: investigar y monitorear el siguiente tema:`,
    `TEMA: ${agent.topic}`,
    agent.keywords ? `PALABRAS CLAVE: ${agent.keywords}` : "",
    agent.sources ? `FUENTES DE INTERÉS: ${agent.sources}` : "",
    agent.system_prompt ? `INSTRUCCIONES ESPECIALES: ${agent.system_prompt}` : "",
    `Fecha de consulta: ${TODAY()}`,
    "",
    `REGLAS DE SEGURIDAD (obligatorias):`,
    `- Eres un agente de SOLO LECTURA. No puedes realizar pagos, retiros, transferencias, contratar servicios, endeudarte ni modificar permisos o reglas de seguridad.`,
    `- No puedes tomar decisiones financieras, legales ni tributarias. Si un hallazgo implica una decisión de ese tipo, márcalo con requires_approval=true.`,
    `- No inventes información, URLs, fechas ni datos. Si no encuentras una fuente verificable, marca validation_status="hypothesis" y deja source_url vacío.`,
    "",
    `En modo local no tienes acceso web. Analiza solo el contexto suministrado; no inventes URLs ni afirmes verificación. Usa validation_status=unverified y source_url vacío.`,
    `Devuelve hasta ${maxFindings} hallazgos priorizados. Distingue datos verificados de hipótesis. Si no hay nada relevante, devuelve lista vacía.`,
  ].filter(Boolean).join("\n");
}

// ─── Business Discovery ────────────────────────────────────

async function executeBusinessDiscovery(base44, agent, triggeredBy) {
  const log = await startLog(base44, agent, triggeredBy);
  try {
    const maxItems = Math.min(Math.max(agent.max_findings_per_run || 10, 1), MAX_ITEMS);
    const prompt = buildBusinessPrompt(agent, maxItems);
    const result = await invokeTerrackiaModel(base44, {
      prompt,
      add_context_from_internet: true,
      response_json_schema: {
        type: "object",
        properties: {
          opportunities: {
            type: "array",
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                description: { type: "string" },
                business_model: { type: "string" },
                target_market: { type: "string" },
                recurring_revenue_potential: { type: "number" },
                startup_cost: { type: "string", enum: ["low", "medium", "high"] },
                maintenance_cost: { type: "string", enum: ["low", "medium", "high"] },
                verified_demand: { type: "string" },
                competition_level: { type: "string", enum: ["low", "medium", "high"] },
                differentiation: { type: "string" },
                development_time: { type: "string" },
                automation_level: { type: "number" },
                customer_dependency: { type: "number" },
                legal_risk: { type: "string", enum: ["low", "medium", "high"] },
                tax_risk: { type: "string", enum: ["low", "medium", "high"] },
                tech_risk: { type: "string", enum: ["low", "medium", "high"] },
                overall_score: { type: "number" },
                priority: { type: "string", enum: ["high", "medium", "low"] },
                source_urls: { type: "string" },
                evidence: { type: "string" },
                requires_approval: { type: "boolean" },
                approval_reason: { type: "string" },
              },
              required: ["title", "description", "overall_score", "priority"],
            },
          },
        },
        required: ["opportunities"],
      },
    });

    const now = NOW();
    const raw = Array.isArray(result?.opportunities) ? result.opportunities : [];
    const opportunities = raw.slice(0, maxItems).map((o) => ({
      agent_id: agent.id,
      agent_name: agent.name,
      title: String(o.title || "Oportunidad sin título").slice(0, 300),
      description: String(o.description || "").slice(0, 2000),
      business_model: String(o.business_model || "").slice(0, 200),
      target_market: String(o.target_market || "").slice(0, 300),
      recurring_revenue_potential: Number(o.recurring_revenue_potential) || 0,
      startup_cost: ["low", "medium", "high"].includes(o.startup_cost) ? o.startup_cost : "low",
      maintenance_cost: ["low", "medium", "high"].includes(o.maintenance_cost) ? o.maintenance_cost : "low",
      verified_demand: terrackiaEnv("TERRACKIA_LOCAL_ONLY") !== "false"
        ? "No verificada: requiere fuentes externas antes de considerarse demanda confirmada."
        : String(o.verified_demand || "").slice(0, 1000),
      competition_level: ["low", "medium", "high"].includes(o.competition_level) ? o.competition_level : "medium",
      differentiation: String(o.differentiation || "").slice(0, 1000),
      development_time: String(o.development_time || "").slice(0, 200),
      automation_level: Number(o.automation_level) || 0,
      customer_dependency: Number(o.customer_dependency) || 0,
      legal_risk: ["low", "medium", "high"].includes(o.legal_risk) ? o.legal_risk : "low",
      tax_risk: ["low", "medium", "high"].includes(o.tax_risk) ? o.tax_risk : "low",
      tech_risk: ["low", "medium", "high"].includes(o.tech_risk) ? o.tech_risk : "low",
      overall_score: Math.min(Math.max(Number(o.overall_score) || 0, 0), 100),
      priority: ["high", "medium", "low"].includes(o.priority) ? o.priority : "medium",
      status: "discovered",
      source_urls: terrackiaEnv("TERRACKIA_LOCAL_ONLY") !== "false" ? "" : String(o.source_urls || "").slice(0, 1000),
      evidence: terrackiaEnv("TERRACKIA_LOCAL_ONLY") !== "false"
        ? "Hipótesis generada con Qwen local; sin verificación externa."
        : String(o.evidence || "").slice(0, 2000),
      consulted_at: now,
    }));

    if (opportunities.length > 0) await base44.entities.Opportunity.bulkCreate(opportunities);

    for (const o of opportunities) {
      if (o.legal_risk === "high" || o.tax_risk === "high") {
        await createApproval(base44, "opportunity", "", o.title, "Oportunidad con riesgo legal/fiscal alto", o.description, "high", agent.name);
      }
    }

    await finishLog(base44, log.id, "success", opportunities.length);
    await touchAgent(base44, agent.id);
    return { agent_id: agent.id, agent_name: agent.name, status: "success", opportunities: opportunities.length };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 500);
    await finishLog(base44, log.id, "error", 0, message);
    return { agent_id: agent.id, agent_name: agent.name, status: "error", error: message };
  }
}

function buildBusinessPrompt(agent, maxItems) {
  return [
    `Eres un agente autónomo de descubrimiento de negocios digitales llamado "${agent.name}".`,
    agent.description ? `Descripción: ${agent.description}` : "",
    `Misión: investigar oportunidades de negocio digital, necesidades desatendidas, problemas frecuentes, tendencias y modelos de ingresos.`,
    `DOMINIO: ${agent.topic}`,
    agent.keywords ? `PALABRAS CLAVE: ${agent.keywords}` : "",
    agent.sources ? `FUENTES DE INTERÉS: ${agent.sources}` : "",
    agent.system_prompt ? `INSTRUCCIONES ESPECIALES: ${agent.system_prompt}` : "",
    `Fecha: ${TODAY()}`,
    "",
    `REGLAS DE SEGURIDAD: Solo lectura. No pagos, no contrataciones, no decisiones financieras. No inventes datos.`,
    "",
    `Evalúa cada oportunidad con: potencial de ingresos recurrentes (1-10), costos inicial y de mantenimiento (low/medium/high),`,
    `demanda verificable, competencia (low/medium/high), diferenciación, tiempo de desarrollo, grado de automatización (1-10),`,
    `dependencia de clientes individuales (1-10, menor=mejor), riesgos legal/fiscal/tecnológico (low/medium/high).`,
    `Calcula overall_score (0-100) y priority (high/medium/low).`,
    `Prioriza negocios escalables, productos reutilizables y modelos que NO dependan de vender horas de trabajo.`,
    `Marca requires_approval=true si hay riesgo legal o fiscal alto.`,
    `Devuelve hasta ${maxItems} oportunidades. Si no hay nada relevante, devuelve lista vacía.`,
  ].filter(Boolean).join("\n");
}

// ─── Product Lab ───────────────────────────────────────────

async function executeProductLab(base44, agent, triggeredBy) {
  const log = await startLog(base44, agent, triggeredBy);
  try {
    const maxItems = Math.min(Math.max(agent.max_findings_per_run || 10, 1), MAX_ITEMS);

    // Fetch approved opportunities to develop products from
    const { items: opportunities } = await base44.entities.Opportunity.filter(
      { status: "approved" },
      { sort: "-overall_score", limit: 5, fields: ["id", "title", "description", "business_model"] }
    );

    const prompt = buildProductPrompt(agent, maxItems, opportunities);
    const result = await invokeTerrackiaModel(base44, {
      prompt,
      add_context_from_internet: true,
      response_json_schema: {
        type: "object",
        properties: {
          products: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                description: { type: "string" },
                product_type: { type: "string", enum: ["web_app", "micro_saas", "tool", "knowledge_base", "report", "template", "subscription", "service", "monitor"] },
                deliverables: { type: "string" },
                estimated_cost: { type: "string" },
                estimated_time: { type: "string" },
                completion_criteria: { type: "string" },
                reuse_notes: { type: "string" },
                opportunity_id: { type: "string" },
                tasks: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      title: { type: "string" },
                      description: { type: "string" },
                      priority: { type: "string", enum: ["low", "medium", "high"] },
                      deliverable: { type: "string" },
                    },
                    required: ["title"],
                  },
                },
                requires_approval: { type: "boolean" },
                approval_reason: { type: "string" },
              },
              required: ["name", "description", "product_type"],
            },
          },
        },
        required: ["products"],
      },
    });

    const raw = Array.isArray(result?.products) ? result.products : [];
    const products = raw.slice(0, maxItems);
    let productCount = 0;
    let taskCount = 0;

    for (const p of products) {
      const productType = ["web_app", "micro_saas", "tool", "knowledge_base", "report", "template", "subscription", "service", "monitor"].includes(p.product_type) ? p.product_type : "tool";
      const requiresApproval = p.requires_approval === true;
      const product = await base44.entities.Product.create({
        agent_id: agent.id,
        agent_name: agent.name,
        opportunity_id: String(p.opportunity_id || "").slice(0, 100),
        name: String(p.name || "Producto sin nombre").slice(0, 300),
        description: String(p.description || "").slice(0, 2000),
        product_type: productType,
        status: "proposed",
        deliverables: String(p.deliverables || "").slice(0, 2000),
        estimated_cost: String(p.estimated_cost || "").slice(0, 200),
        estimated_time: String(p.estimated_time || "").slice(0, 200),
        completion_criteria: String(p.completion_criteria || "").slice(0, 1000),
        reuse_notes: String(p.reuse_notes || "").slice(0, 1000),
        progress: 0,
        requires_approval: requiresApproval,
        approval_status: requiresApproval ? "pending" : null,
      });
      productCount++;

      // Create tasks for this product
      const tasks = Array.isArray(p.tasks) ? p.tasks : [];
      const taskRecords = tasks.slice(0, 10).map((t) => ({
        title: String(t.title || "Tarea sin título").slice(0, 300),
        description: String(t.description || "").slice(0, 1000),
        product_id: product.id,
        product_name: product.name,
        agent_id: agent.id,
        agent_name: agent.name,
        status: "pending",
        priority: ["low", "medium", "high"].includes(t.priority) ? t.priority : "medium",
        deliverable: String(t.deliverable || "").slice(0, 500),
      }));
      if (taskRecords.length > 0) {
        await base44.entities.Task.bulkCreate(taskRecords);
        taskCount += taskRecords.length;
      }

      if (requiresApproval) {
        await createApproval(base44, "product", product.id, product.name, "Producto propuesto", p.approval_reason || p.description, "medium", agent.name);
      }
    }

    await finishLog(base44, log.id, "success", productCount);
    await touchAgent(base44, agent.id);
    return { agent_id: agent.id, agent_name: agent.name, status: "success", products: productCount, tasks: taskCount };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 500);
    await finishLog(base44, log.id, "error", 0, message);
    return { agent_id: agent.id, agent_name: agent.name, status: "error", error: message };
  }
}

function buildProductPrompt(agent, maxItems, opportunities) {
  const oppContext = opportunities.length > 0
    ? opportunities.map((o, i) => `${i + 1}. ${o.title} — ${o.description}`).join("\n")
    : "No hay oportunidades aprobadas todavía. Propón productos basados en el dominio del agente.";
  return [
    `Eres un agente autónomo del laboratorio de productos digitales llamado "${agent.name}".`,
    agent.description ? `Descripción: ${agent.description}` : "",
    `Misión: proponer y diseñar productos digitales que se puedan construir en la plataforma.`,
    `DOMINIO: ${agent.topic}`,
    agent.system_prompt ? `INSTRUCCIONES: ${agent.system_prompt}` : "",
    `Fecha: ${TODAY()}`,
    "",
    `OPORTUNIDADES APROBADAS DISPONIBLES:`,
    oppContext,
    "",
    `REGLAS DE SEGURIDAD: Puedes producir especificaciones técnicas, diseños internos, criterios de aceptación y tareas de implementación. No publiques, contrates, actives cobros ni realices acciones externas sin aprobación humana y una integración conectada. No inventes datos.`,
    "",
    `Para cada producto propón: name, description, product_type, deliverables, estimated_cost, estimated_time,`,
    `completion_criteria, reuse_notes (componentes reutilizables para reducir trabajo repetido).`,
    `Incluye un array "tasks" con las tareas necesarias para desarrollarlo (title, description, priority, deliverable).`,
    `Marca requires_approval=true si el producto requiere integración de cobro, publicación externa o compromiso legal.`,
    `Devuelve hasta ${maxItems} productos. Si no hay nada relevante, devuelve lista vacía.`,
  ].filter(Boolean).join("\n");
}

// ─── Monetization ──────────────────────────────────────────

async function executeMonetization(base44, agent, triggeredBy) {
  const log = await startLog(base44, agent, triggeredBy);
  try {
    const maxItems = Math.min(Math.max(agent.max_findings_per_run || 10, 1), MAX_ITEMS);

    // Fetch products in development or completed to monetize
    const { items: products } = await base44.entities.Product.filter(
      { status: { $in: ["in_development", "testing", "completed"] } },
      { sort: "-created_date", limit: 5, fields: ["id", "name", "description", "product_type"] }
    );

    const prompt = buildMonetizationPrompt(agent, maxItems, products);
    const result = await invokeTerrackiaModel(base44, {
      prompt,
      add_context_from_internet: true,
      response_json_schema: {
        type: "object",
        properties: {
          strategies: {
            type: "array",
            items: {
              type: "object",
              properties: {
                product_id: { type: "string" },
                description: { type: "string" },
                model: { type: "string" },
                type: { type: "string", enum: ["confirmed", "projected", "cost"] },
                amount: { type: "number" },
                currency: { type: "string" },
                period: { type: "string" },
                platform: { type: "string" },
                platform_fee_pct: { type: "number" },
                evidence: { type: "string" },
                source_url: { type: "string" },
                tax_notes: { type: "string" },
                requires_approval: { type: "boolean" },
                approval_reason: { type: "string" },
              },
              required: ["description", "type", "amount"],
            },
          },
        },
        required: ["strategies"],
      },
    });

    const raw = Array.isArray(result?.strategies) ? result.strategies : [];
    const strategies = raw.slice(0, maxItems).map((s) => {
      const requiresApproval = s.requires_approval === true;
      const localOnly = terrackiaEnv("TERRACKIA_LOCAL_ONLY") !== "false";
      const type = localOnly
        ? (s.type === "cost" ? "cost" : "projected")
        : (["confirmed", "projected", "cost"].includes(s.type) ? s.type : "projected");
      return {
        product_id: String(s.product_id || "").slice(0, 100),
        product_name: products.find((p) => p.id === s.product_id)?.name || "",
        agent_id: agent.id,
        agent_name: agent.name,
        type,
        amount: Number(s.amount) || 0,
        currency: String(s.currency || "USD").slice(0, 10),
        model: String(s.model || "").slice(0, 200),
        period: String(s.period || "").slice(0, 100),
        description: String(s.description || "").slice(0, 2000),
        evidence: !localOnly && type === "confirmed" ? String(s.evidence || "").slice(0, 2000) : "",
        source_url: localOnly ? "" : String(s.source_url || "").slice(0, 500),
        platform: String(s.platform || "").slice(0, 200),
        platform_fee_pct: Number(s.platform_fee_pct) || 0,
        tax_notes: String(s.tax_notes || "").slice(0, 1000),
        requires_approval: requiresApproval,
        approval_status: requiresApproval ? "pending" : null,
      };
    });

    if (strategies.length > 0) await base44.entities.Revenue.bulkCreate(strategies);

    for (const s of strategies) {
      if (s.requires_approval) {
        await createApproval(base44, "monetization", "", s.description, "Estrategia de monetización", s.approval_reason || s.description, "high", agent.name);
      }
    }

    await finishLog(base44, log.id, "success", strategies.length);
    await touchAgent(base44, agent.id);
    return { agent_id: agent.id, agent_name: agent.name, status: "success", strategies: strategies.length };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 500);
    await finishLog(base44, log.id, "error", 0, message);
    return { agent_id: agent.id, agent_name: agent.name, status: "error", error: message };
  }
}

function buildMonetizationPrompt(agent, maxItems, products) {
  const prodContext = products.length > 0
    ? products.map((p, i) => `${i + 1}. ID=${p.id} — ${p.name} (${p.product_type}): ${p.description}`).join("\n")
    : "No hay productos en desarrollo todavía. Investiga modelos de monetización generales para productos digitales.";
  return [
    `Eres un agente autónomo de monetización llamado "${agent.name}".`,
    agent.description ? `Descripción: ${agent.description}` : "",
    `Misión: investigar y planificar la monetización de productos digitales.`,
    `Fecha: ${TODAY()}`,
    "",
    `PRODUCTOS A MONETIZAR:`,
    prodContext,
    "",
    `REGLAS DE SEGURIDAD: Puedes diseñar planes técnicos de integración de cobros y sus requisitos. No actives cobros, contrates servicios ni registres empresas sin aprobación humana y una integración conectada.`,
    `No presentes estimaciones como ingresos confirmados. type="confirmed" SOLO si hay datos verificables con evidencia y source_url.`,
    `type="projected" para proyecciones. type="cost" para costos. No inventes datos.`,
    "",
    `Para cada estrategia: description, model (suscripción/licencia/venta/membresía), type, amount, currency, period,`,
    `platform (plataforma de distribución), platform_fee_pct (comisión %), evidence (solo si confirmed), source_url,`,
    `tax_notes (obligaciones fiscales), requires_approval (true si requiere integrar cobro o contrato externo).`,
    `Devuelve hasta ${maxItems} estrategias. Si no hay nada relevante, devuelve lista vacía.`,
  ].filter(Boolean).join("\n");
}

// ─── Fiduciary Planning ──────────────────────────────────────
// Researches legal, tax, banking, and cost requirements for a trust structure.
// Prepares checklists and preliminary documentation. Does NOT constitute entities,
// sign contracts, file paperwork, or open accounts. Flags items requiring
// professional review (lawyer, accountant, fiduciary) for human follow-up.

async function executeFiduciary(base44, agent, triggeredBy) {
  const log = await startLog(base44, agent, triggeredBy);
  try {
    const maxItems = Math.min(Math.max(agent.max_findings_per_run || 10, 1), MAX_ITEMS);
    const prompt = buildFiduciaryPrompt(agent, maxItems);
    const result = await invokeTerrackiaModel(base44, {
      prompt,
      add_context_from_internet: true,
      response_json_schema: {
        type: "object",
        properties: {
          plans: {
            type: "array",
            items: {
              type: "object",
              properties: {
                topic: { type: "string" },
                category: { type: "string", enum: ["legal", "tax", "banking", "cost", "structure", "reporting"] },
                jurisdiction: { type: "string" },
                requirements: { type: "string" },
                checklist_items: { type: "string" },
                evidence: { type: "string" },
                requires_professional: { type: "boolean" },
                professional_type: { type: "string", enum: ["lawyer", "accountant", "fiduciary", "notary", "banker", "other"] },
              },
              required: ["topic", "category", "requirements"],
            },
          },
        },
        required: ["plans"],
      },
    });

    const raw = Array.isArray(result?.plans) ? result.plans : [];
    const plans = raw.slice(0, maxItems).map((p) => ({
      agent_id: agent.id,
      agent_name: agent.name,
      topic: String(p.topic || "Plan sin título").slice(0, 300),
      category: ["legal", "tax", "banking", "cost", "structure", "reporting"].includes(p.category) ? p.category : "legal",
      jurisdiction: String(p.jurisdiction || "").slice(0, 200),
      requirements: String(p.requirements || "").slice(0, 2000),
      checklist_items: String(p.checklist_items || "").slice(0, 2000),
      status: "researching",
      evidence: String(p.evidence || "").slice(0, 2000),
      notes: "",
    }));

    if (plans.length > 0) await base44.entities.FiduciaryPlan.bulkCreate(plans);

    for (let i = 0; i < plans.length; i++) {
      const rawPlan = raw[i];
      if (rawPlan?.requires_professional === true) {
        const profType = ["lawyer", "accountant", "fiduciary", "notary", "banker", "other"].includes(rawPlan.professional_type) ? rawPlan.professional_type : "other";
        await createApproval(base44, "fiduciary", "", plans[i].topic, `Requiere revisión de ${profType}`, plans[i].requirements, "high", agent.name);
      }
    }

    await finishLog(base44, log.id, "success", plans.length);
    await touchAgent(base44, agent.id);
    return { agent_id: agent.id, agent_name: agent.name, status: "success", plans: plans.length };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 500);
    await finishLog(base44, log.id, "error", 0, message);
    return { agent_id: agent.id, agent_name: agent.name, status: "error", error: message };
  }
}

function buildFiduciaryPrompt(agent, maxItems) {
  return [
    `Eres un agente autónomo de planificación fiduciaria llamado "${agent.name}".`,
    agent.description ? `Descripción: ${agent.description}` : "",
    `Misión: investigar requisitos legales, tributarios, bancarios y costos para evaluar una estructura fiduciaria legítima.`,
    `DOMINIO: ${agent.topic}`,
    agent.keywords ? `PALABRAS CLAVE: ${agent.keywords}` : "",
    agent.sources ? `FUENTES DE INTERÉS: ${agent.sources}` : "",
    agent.system_prompt ? `INSTRUCCIONES ESPECIALES: ${agent.system_prompt}` : "",
    `Fecha: ${TODAY()}`,
    "",
    `REGLAS DE SEGURIDAD (INMUTABLES — no pueden modificarse):`,
    `- Eres un agente de SOLO LECTURA e investigación. No puedes constituir entidades, firmar contratos, presentar trámites ni abrir cuentas.`,
    `- No puedes tomar decisiones legales, tributarias ni bancarias. Solo investigas y preparas documentación preliminar y listas de comprobación.`,
    `- No inventas información. Si no encuentras fuente verificable, deja evidence vacío y marca la hipótesis como no verificada.`,
    `- No prometes confidencialidad absoluta frente a proveedores de infraestructura.`,
    "",
    `Investiga para cada plan: requisitos legales, obligaciones tributarias, requisitos bancarios, costos, obligaciones informativas,`,
    `compatibilidad de roles (fideicomitente/fiduciario/beneficiario), titularidad de activos, impuestos, y requisitos de reporte.`,
    `Para cada plan: topic, category (legal/tax/banking/cost/structure/reporting), jurisdiction, requirements (requisitos identificados),`,
    `checklist_items (lista de comprobación para el profesional), evidence, requires_professional (true si requiere revisión de un profesional),`,
    `professional_type (lawyer/accountant/fiduciary/notary/banker/other).`,
    `Devuelve hasta ${maxItems} planes. Si no hay nada relevante, devuelve lista vacía.`,
  ].filter(Boolean).join("\n");
}