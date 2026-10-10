import { createClientFromRequest } from "npm:@base44/sdk@0.8.52";

const entityMap = {
  agent: { entity: "Agent", updates: {
    approved: { proposed: false, status: "active" },
    rejected: { proposed: false, status: "paused" },
  }},
  opportunity: { entity: "Opportunity", updates: {
    approved: { status: "approved" },
    rejected: { status: "rejected" },
  }},
  product: { entity: "Product", updates: {
    approved: { status: "approved", approval_status: "approved" },
    rejected: { status: "rejected", approval_status: "rejected" },
  }},
  monetization: { entity: "Revenue", updates: {
    approved: { approval_status: "approved" },
    rejected: { approval_status: "rejected" },
  }},
  finding: { entity: "Finding", updates: {
    approved: { approval_status: "approved" },
    rejected: { approval_status: "rejected" },
  }},
};

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: "No autorizado" }, { status: 401 });
    if (user.role !== "admin") return Response.json({ error: "Acceso restringido a administradores" }, { status: 403 });

    const body = await req.json();
    const { approval_id, decision, notes } = body;
    if (!approval_id) return Response.json({ error: "approval_id requerido" }, { status: 400 });
    if (!["approved", "rejected"].includes(decision)) return Response.json({ error: "decision debe ser approved o rejected" }, { status: 400 });

    const approval = await base44.entities.Approval.get(approval_id);
    if (!approval) return Response.json({ error: "Aprobación no encontrada" }, { status: 404 });

    // Update the referenced entity
    const mapping = entityMap[approval.entity_type];
    if (mapping && approval.entity_id) {
      const updates = mapping.updates[decision];
      if (updates) {
        await base44.entities[mapping.entity].update(approval.entity_id, updates);
      }
    }

    // Update the approval record
    await base44.entities.Approval.update(approval_id, {
      status: decision,
      resolved_at: new Date().toISOString(),
      resolution_notes: String(notes || "").slice(0, 500),
    });

    return Response.json({ success: true, decision, entity_type: approval.entity_type });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}