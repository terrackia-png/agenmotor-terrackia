import { createClientFromRequest } from "npm:@base44/sdk@0.8.52";

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "No autorizado" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Acceso restringido a administradores" }, { status: 403 });

    const body = await req.json().catch(() => ({}));
    const { period } = body || {};

    // Fetch confirmed revenue and financial records (income/expense)
    const [revenueRes, recordsRes] = await Promise.all([
      base44.entities.Revenue.filter(
        { type: "confirmed" },
        { sort: "-created_date", limit: 50, fields: ["amount", "currency", "description", "product_name", "platform", "period"] }
      ),
      base44.entities.FinancialRecord.filter(
        { type: { $in: ["income", "expense"] } },
        { sort: "-date", limit: 50, fields: ["type", "amount", "currency", "description", "date", "category", "platform"] }
      ),
    ]);

    const revenues = revenueRes.items || [];
    const records = recordsRes.items || [];

    const prompt = [
      `Eres un conciliador financiero autónomo dentro de Terrackia.`,
      `Analiza los siguientes registros financieros y prepara una conciliación.`,
      period ? `Período: ${period}` : "",
      "",
      `INGRESOS CONFIRMADOS (${revenues.length} registros):`,
      JSON.stringify(revenues.map((r) => ({ amount: r.amount, currency: r.currency, desc: r.description, product: r.product_name, platform: r.platform }))),
      "",
      `REGISTROS FINANCIEROS (${records.length} registros):`,
      JSON.stringify(records.map((r) => ({ type: r.type, amount: r.amount, currency: r.currency, desc: r.description, date: r.date, category: r.category }))),
      "",
      `REGLAS DE SEGURIDAD (INMUTABLES):`,
      `- No puedes transferir, retirar, invertir ni disponer del dinero.`,
      `- Solo concilias ingresos, registras gastos, calculas resultados y preparas informes.`,
      `- Toda operación bancaria debe ser ejecutada por el administrador mediante los canales autorizados del banco.`,
      "",
      `Calcula: total_ingresos, total_gastos, resultado_neto, discrepancias (diferencias entre registros), recomendaciones.`,
      `Devuelve JSON con: total_income, total_expense, net_result, currency, discrepancies, recommendations.`,
    ].filter(Boolean).join("\n");

    const result = await base44.asServiceRole.integrations.Core.InvokeLLM({
      prompt,
      response_json_schema: {
        type: "object",
        properties: {
          total_income: { type: "number" },
          total_expense: { type: "number" },
          net_result: { type: "number" },
          currency: { type: "string" },
          discrepancies: { type: "string" },
          recommendations: { type: "string" },
        },
        required: ["total_income", "total_expense", "net_result"],
      },
    });

    const totalIncome = Number(result?.total_income) || 0;
    const totalExpense = Number(result?.total_expense) || 0;
    const netResult = Number(result?.net_result) || 0;
    const currency = String(result?.currency || "USD").slice(0, 10);

    const recon = await base44.entities.FinancialRecord.create({
      type: "reconciliation",
      amount: netResult,
      currency,
      date: new Date().toISOString().slice(0, 10),
      description: `Conciliación ${period || "del período"}`,
      category: "reconciliation",
      reconciliation_status: "reconciled",
      notes: `Ingresos: ${totalIncome} ${currency} | Gastos: ${totalExpense} ${currency} | Discrepancias: ${String(result?.discrepancies || "Ninguna").slice(0, 500)} | Recomendaciones: ${String(result?.recommendations || "Ninguna").slice(0, 500)}`,
      bank_operation_required: false,
      bank_operation_status: "not_required",
    });

    return Response.json({
      reconciliation_id: recon.id,
      summary: {
        total_income: totalIncome,
        total_expense: totalExpense,
        net_result: netResult,
        currency,
        discrepancies: result?.discrepancies || "",
        recommendations: result?.recommendations || "",
        records_analyzed: revenues.length + records.length,
      },
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}