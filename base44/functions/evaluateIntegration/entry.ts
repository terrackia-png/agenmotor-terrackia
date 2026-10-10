import { createClientFromRequest } from "npm:@base44/sdk@0.8.52";

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "No autorizado" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Acceso restringido a administradores" }, { status: 403 });

    const body = await req.json();
    const { service_name, purpose, service_type, permissions_requested } = body;
    if (!service_name || !purpose)
      return Response.json({ error: "service_name y purpose son requeridos" }, { status: 400 });

    const prompt = [
      `Eres un evaluador de privacidad y seguridad para integraciones externas en Terrackia.`,
      `Terrackia es una fábrica de agentes de uso PRIVADO. La confidencialidad es prioridad.`,
      `Evalúa la integración del servicio "${service_name}" con el propósito: ${purpose}.`,
      service_type ? `Tipo de servicio: ${service_type}` : "",
      permissions_requested ? `Permisos solicitados: ${permissions_requested}` : "",
      `Fecha: ${new Date().toISOString().slice(0, 10)}`,
      "",
      `Analiza obligatoriamente:`,
      `1. Riesgos de privacidad: qué datos se comparten, con quién, para qué fin, y si pueden derivar a terceros.`,
      `2. Datos compartidos: lista concreta de datos que saldrían de Terrackia hacia el proveedor.`,
      `3. Costos: costo mensual estimado en USD, costos ocultos, costos por uso.`,
      `4. Nivel de riesgo: low / medium / high / critical.`,
      `5. Recomendación: approve / reject / conditional (con condiciones explícitas).`,
      "",
      `No prometas confidencialidad absoluta frente a proveedores de infraestructura.`,
      `No inventes información. Si no conoces el servicio, investiga y basa la evaluación en datos verificables.`,
      `Devuelve JSON con: privacy_assessment, data_shared, cost_assessment, monthly_cost, risk_level, recommendation.`,
    ].filter(Boolean).join("\n");

    const result = await base44.asServiceRole.integrations.Core.InvokeLLM({
      prompt,
      add_context_from_internet: true,
      response_json_schema: {
        type: "object",
        properties: {
          privacy_assessment: { type: "string" },
          data_shared: { type: "string" },
          cost_assessment: { type: "string" },
          monthly_cost: { type: "number" },
          risk_level: { type: "string", enum: ["low", "medium", "high", "critical"] },
          recommendation: { type: "string", enum: ["approve", "reject", "conditional"] },
        },
        required: ["privacy_assessment", "risk_level", "recommendation"],
      },
    });

    const review = await base44.entities.IntegrationReview.create({
      service_name: String(service_name).slice(0, 200),
      service_type: ["api", "saas", "marketplace", "agent_platform", "infrastructure", "other"].includes(service_type) ? service_type : "api",
      purpose: String(purpose).slice(0, 1000),
      privacy_assessment: String(result?.privacy_assessment || "").slice(0, 2000),
      data_shared: String(result?.data_shared || "").slice(0, 2000),
      permissions_requested: String(permissions_requested || "").slice(0, 1000),
      cost_assessment: String(result?.cost_assessment || "").slice(0, 2000),
      monthly_cost: Number(result?.monthly_cost) || 0,
      risk_level: ["low", "medium", "high", "critical"].includes(result?.risk_level) ? result.risk_level : "medium",
      status: "under_review",
      notes: result?.recommendation ? `Recomendación del evaluador: ${result.recommendation}` : "",
    });

    // If the service has a monthly cost > 0, create a budget approval
    if ((Number(result?.monthly_cost) || 0) > 0) {
      await base44.entities.Approval.create({
        entity_type: "integration",
        entity_id: review.id,
        entity_name: String(service_name).slice(0, 200),
        request_type: "Servicio pago — requiere aprobación de presupuesto",
        description: `Costo mensual estimado: $${Number(result?.monthly_cost) || 0} USD. ${String(result?.cost_assessment || "").slice(0, 500)}`,
        risk_level: "high",
        status: "pending",
        requested_by: "evaluateIntegration",
      });
    }

    return Response.json({
      review_id: review.id,
      recommendation: result?.recommendation,
      risk_level: result?.risk_level,
      monthly_cost: Number(result?.monthly_cost) || 0,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}